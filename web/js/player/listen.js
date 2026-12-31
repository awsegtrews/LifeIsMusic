// The app listens to its own sound and moves the words when a recording differs from the lyrics:
// a video with an intro, a live version, a slowed upload. Nothing that is heard is stored.
import { native, readStore, writeStore } from '../bridge.js';
import { emit } from '../events.js';
import { languageName, t } from '../i18n.js';
import { state } from '../state.js';
import { timing } from '../timing/client.js';
import { addSegment, isBetterTempo, isOtherTempo, isTrusted, offsetAt } from '../timing/offset.js';
import { bestOffset } from '../timing/sounds.js';
import { sleep } from '../util.js';
import { lyricsText, readingsOf } from './prepare.js';
import { player, setLyricStatus, setStage, stageLines } from './player.js';

// What is known about the current recording. See timing/offset.js for "tempo" and "segments".
export const ear = {
  tempo: 1,
  segments: [],
  problem: '', // '', 'silence' or 'noModel'
};

let lastSession = 0;

// ---- song time

// Reports of the player, to tell which second of the song was playing at a given moment.
const reports = [];
export function noteTime(report) {
  reports.push(report);
  if (reports.length > 160) reports.shift();
}

function songTimeAt(moment) {
  const report = reports.findLast((r) => r.clock <= moment);
  if (!report?.running || moment - report.clock >= 1600) return null;
  return report.time + (moment - report.clock) / 1000;
}

export function resetEar() {
  ear.segments = [];
  ear.problem = '';
  ear.tempo = 1;
  reports.length = 0;
}

// ---- languages

export const speech = { languages: ['en'], installing: '' };
const offered = new Set();

export async function loadSpeechLanguages() {
  speech.languages = await native('speechLanguages').catch(() => speech.languages);
  emit('speech');
}

// Downloads the free speech model of Apple for the language of the song, once.
async function learnLanguage(text) {
  if (!state.learnLanguages || speech.installing) return;
  const language = await native('missingSpeechModel', { text }).catch(() => '');
  if (!language || offered.has(language)) return;
  offered.add(language);
  speech.installing = language;
  const name = languageName(language);
  emit('message', { text: t('speech.learning', { language: name }), duration: 6000 });
  emit('speech');
  await native('installSpeechModel', { language }).catch(() => null);
  speech.installing = '';
  await loadSpeechLanguages();
}

// ---- one listening session

const storeKey = (track) =>
  'song-heard-' + track.id + (track.source === 'catalog' ? '-' + (state.videos[track.id] || '') : '');

class Session {
  constructor(track, prepared) {
    this.id = ++lastSession;
    this.token = player.token;
    this.track = track;
    this.prepared = prepared;
    this.lines = stageLines(); // lyrics with the times of the database
    this.words = this.lines.flatMap((line) => line.raw.map((word, i) => ({ word, time: line.times[i] })));

    this.locked = false; // the place of the words is found
    this.heard = []; // { word, time } from all excerpts
    this.takes = [[], [], []]; // the same, apart for each way of listening
    this.curves = []; // how well the sounds of an excerpt fit, for every offset
    this.exactTimes = null;
    this.previousWords = null;
    this.previousTempo = null;
    this.previousJump = null;
    this.misses = 0;
    this.hits = 0;
  }

  isActive() {
    return this.token === player.token && this.id === lastSession;
  }

  // Whether the lyrics are surely made for a recording of this length and tempo.
  isSameRecording() {
    if (this.prepared.tempo) return !this.prepared.tempoIsGuess;
    return player.refitted || Math.abs(player.length - this.track.length) <= 4;
  }

  offsetNow(time) {
    return offsetAt(ear.segments, time);
  }

  confirm(status = 'heard') {
    if (player.lyricStatus !== 'heard') setLyricStatus(status);
  }

  async run() {
    const { track, prepared } = this;
    ear.segments = [];
    ear.problem = '';
    ear.tempo = prepared.tempo || 1;
    native('stopListening');
    if (!['catalog', 'soundcloud'].includes(track.source) || !this.lines.length) return;

    const known = await readStore(storeKey(track));
    if (!this.isActive()) return;
    this.expected = (prepared.offset || 0) / ear.tempo;
    if (known) {
      this.recall(known);
      if (known.coverage > 0.75) return;
    } else if (prepared.offset != null) {
      ear.segments = [{ time: 0, offset: this.expected, count: 0 }];
      setLyricStatus('preview');
    }
    this.knownCoverage = known?.coverage || 0;
    player.earOffset = this.offsetNow(player.clock);
    if (!state.checkWords) return;

    const text = lyricsText(this.lines);
    const readings = await readingsOf(this.lines);
    if (!this.isActive()) return;
    await timing('setLyrics', { lines: this.lines, readings, pace: prepared.pace });
    learnLanguage(text);
    this.setSearchRange();
    await this.listen(text);
  }

  recall({ segments, tempo, times, coverage }) {
    ear.segments = segments;
    ear.tempo = tempo || ear.tempo;
    this.locked = true;
    player.earOffset = this.offsetNow(player.clock);
    const fits = times?.length === this.lines.length && times.every((x, i) => x.length === this.lines[i].times.length);
    if (fits) {
      this.exactTimes = times;
      setStage(
        this.lines.map((line, i) => ({
          ...line,
          start: times[i][0],
          times: times[i],
          end: Math.max(line.end, times[i].at(-1) + 0.2),
        }))
      );
    }
    if (player.lyricStatus) this.confirm();
  }

  // A longer recording usually has something added at the end (same offset) or at the beginning.
  setSearchRange() {
    const { expected } = this;
    const extra = player.length - this.track.length;
    this.wide = !this.isSameRecording();
    const reach = (seconds) => (this.wide ? Math.min(90, Math.max(0, seconds)) : 0);
    this.from = expected - 4 - reach(extra);
    this.to = expected + 4 + reach(-extra);
    this.guesses = [expected, expected - extra / ear.tempo, 0];
    // When the length is right, the tempo is right as well.
    this.mayChangeTempo = !!this.prepared.tempo || !this.isSameRecording();
  }

  async listen(text) {
    let listening = false;
    let failures = 0;
    let anySound = false;

    while (this.isActive()) {
      await sleep(listening ? (this.locked ? 9000 : 7500) : this.hits ? 250 : 1200);
      if (!this.isActive()) return;
      if (!state.checkWords) {
        native('stopListening');
        return;
      }
      if (!player.running) {
        if (listening) {
          listening = false;
          native('stopListening');
        }
        await sleep(700);
        continue;
      }

      if (!listening) {
        const answer = await this.startListening(text);
        if (!this.isActive()) return;
        if (answer === 'noModel') {
          ear.problem = answer;
          return;
        }
        if (answer === 'ok') listening = true;
        else if (++failures > 6) return;
        continue;
      }

      const excerpt = await this.takeExcerpt();
      if (!this.isActive()) return;
      if (!excerpt) continue;
      if (excerpt.silent) {
        listening = false;
        if (++failures > 4) {
          if (!anySound) ear.problem = 'silence';
          native('stopListening');
          return;
        }
        continue;
      }
      failures = 0;
      anySound = true;
      // macOS stops giving the sound of SoundCloud after ten seconds, so we connect again every time.
      if (this.track.source === 'soundcloud' || excerpt.ended) listening = false;
      this.hits = Math.max(this.hits, 1);

      if (await this.analyse(excerpt)) {
        native('stopListening');
        return;
      }
    }
  }

  async startListening(text) {
    const asked = performance.now();
    const presses = player.playPresses;
    const answer = await native('startListening', { text }).catch(() => 'failed');
    if (!this.isActive()) {
      if (this.id === lastSession) native('stopListening');
      return answer;
    }
    // Music may stop while macOS asks for permission. Go on, unless the user pressed pause.
    if (answer === 'ok' && performance.now() - asked > 1500) {
      await sleep(1200);
      if (this.isActive() && !player.running && player.playPresses === presses) native('play');
    }
    return answer;
  }

  async takeExcerpt() {
    // Slowed voices are sped up to a normal tempo before recognition, and the other way round.
    let speed = 1;
    if (Math.abs(ear.tempo - 1) > 0.03) speed = 1 / ear.tempo;
    else if (!this.locked && this.misses > 2) speed = [1, 1.18, 0.84][this.misses % 3];
    const ownOnly = this.locked && this.hits > 2;
    const answer = await native('takeHeard', { speed, ownOnly }).catch(() => null);
    return answer && JSON.parse(answer);
  }

  // Returns true when enough of the song was heard.
  async analyse(excerpt) {
    const toSongTime = (words) =>
      words
        .map(({ word, reading, from, to }) => {
          const time = songTimeAt(excerpt.start + from * 1000);
          return time == null ? null : { word, reading, from: time, to: time + to - from };
        })
        .filter(Boolean);
    const own = excerpt.own.map(toSongTime);
    const all = [...own, ...excerpt.foreign.map(toSongTime)];
    const times = all.flat().map((word) => word.from);
    if (!times.length) {
      this.misses++;
      return false;
    }
    const from = Math.min(...times);
    const to = Math.max(...times);

    own.forEach((words, i) => {
      const last = this.takes[i].at(-1);
      for (const word of words) {
        this.heard.push({ word: word.word, time: word.from });
        if (!last || word.from > last.from + 0.15) this.takes[i].push(word);
      }
    });

    const changed = await this.locate(all, from, to);
    if (!this.isActive() || !changed) return false;

    for (const time of times) (this.covered ??= new Set()).add(Math.floor(time / 5));
    if (this.mayChangeTempo && ear.segments.length === 1 && this.heard.length > 24) await this.refineTempo();
    if (!this.isActive()) return false;
    return this.remember();
  }

  // Finds the place of an excerpt by words and by sounds. Returns false if nothing is certain.
  async locate(takes, from, to) {
    const current = this.locked && ear.segments.length ? this.offsetNow(to) : null;
    const recent = this.heard
      .filter((word) => word.time > to - 32 && word.time <= to + 0.1)
      .sort((a, b) => a.time - b.time);
    const { found, otherTempo } = recent.length
      ? await timing('compareWords', {
          words: this.words,
          heard: recent,
          offset: current,
          expected: this.isSameRecording() ? this.expected : null,
          tempo: ear.tempo,
          hint: this.prepared.tempo,
        })
      : {};
    if (!this.isActive()) return false;
    const previousTempo = this.previousTempo;
    this.previousTempo = otherTempo;

    const curve = await timing('compareSounds', {
      takes,
      from: this.from,
      to: this.to,
      duration: player.length / ear.tempo,
      tempo: ear.tempo,
    });
    if (!this.isActive()) return false;
    if (curve.curve) this.curves.push({ ...curve, start: from });

    if (this.mayChangeTempo && isOtherTempo(otherTempo, found, ear.tempo, this.isSameRecording())) {
      const place = (match) => (to + match.offset) * match.tempo;
      const confirmed =
        otherTempo.count >= 18 ||
        (previousTempo &&
          Math.abs(previousTempo.tempo / otherTempo.tempo - 1) < 0.03 &&
          Math.abs(place(previousTempo) - place(otherTempo)) < 2);
      if (!confirmed) {
        this.misses++;
        return false;
      }
      ear.tempo = otherTempo.tempo;
      ear.segments = [{ time: 0, offset: otherTempo.offset, count: 1 }];
      player.earOffset = otherTempo.offset;
      this.curves = [];
      this.previousWords = null;
      this.locked = true;
      this.misses = 0;
      return true;
    }

    const place = this.decide(found, current, from);
    if (!place) {
      if (++this.misses === 5 && !this.locked && this.heard.length > 80) setLyricStatus('mismatch');
      return false;
    }
    this.misses = 0;
    this.hits++;
    ear.segments = addSegment(this.locked ? ear.segments : [], this.locked ? place.from : 0, to, place.offset);
    this.locked = true;
    return true;
  }

  // Weighs what words and sounds say. Returns { offset, from } or null.
  decide(found, current, start) {
    const { curves, expected, guesses, locked, wide } = this;
    const previousWords = this.previousWords;
    this.previousWords = found && { ...found, start };
    const near = current ?? expected;
    let offset = null;
    let from = start;

    const relative = (match) => match && { ...match, offset: match.offset - expected };
    const wordsTrusted =
      found &&
      (wide ||
        (Math.abs(found.offset - expected) < 6 && (current == null || Math.abs(found.offset - current) < 1.2))) &&
      (current == null
        ? isTrusted(relative(found), null, relative(previousWords))
        : isTrusted(found, current, previousWords));
    if (wordsTrusted) {
      offset = found.offset;
      if (current != null && Math.abs(found.offset - current) >= 1.5 && previousWords) from = previousWords.start;
    }

    const sounds = locked ? bestOffset(curves.slice(-3), near) : bestOffset(curves.slice(-6), guesses, 0.8);
    if (sounds && !sounds.atEdge) {
      const far = wide && !locked;
      const clear = sounds.score > (far ? 5 : 3.5) && sounds.lead > (far ? 1.8 : 1);
      // Exactly where it was expected a weaker proof is enough.
      const asExpected =
        !locked &&
        (guesses.slice(0, 2).some((guess) => Math.abs(guess - sounds.offset) < 0.45) ||
          (Math.abs(sounds.offset) < 0.45 && sounds.score > 3.2 && sounds.lead > 0.9));
      if (clear || (asExpected && sounds.score > 2.6 && sounds.lead > 0.6)) {
        if (offset != null) {
          if (Math.abs(sounds.offset - offset) < 0.5) offset = (offset + sounds.offset) / 2;
        } else if (current == null || Math.abs(sounds.offset - current) < 1.2) offset = sounds.offset;
      }
    }

    // If another place fits the last excerpts clearly better, the first decision was wrong.
    if (current != null && (offset == null || Math.abs(offset - current) < 1.2)) {
      const other = bestOffset(curves.slice(-5), [near, ...guesses], 0.8);
      const indexOf = (value) => Math.round((value - this.from) / 0.05);
      const lastTwo = curves.slice(-2);
      const better =
        other && !other.atEdge && other.score > 5 && other.lead > 1 &&
        Math.abs(other.offset - current) >= 1.2 &&
        lastTwo.length > 1 &&
        lastTwo.every(
          (c) => c.count && c.curve[indexOf(other.offset)] > (c.curve[indexOf(current)] || 0) * 1.15
        );
      if (better) {
        offset = other.offset;
        from = curves.at(-Math.min(5, curves.length)).start;
      }
    }

    // In the middle of a song a sharp jump needs two equal excerpts in a row.
    const last = curves.at(-1);
    if (offset == null && current != null && last?.count) {
      const jump = bestOffset([last]);
      const previousJump = this.previousJump;
      const sharp =
        jump && !jump.atEdge && jump.score > 5 && jump.lead > 2 && Math.abs(jump.offset - current) >= 1.2;
      this.previousJump = sharp ? { offset: jump.offset, start } : null;
      if (sharp && previousJump && Math.abs(previousJump.offset - jump.offset) < 0.4) {
        offset = jump.offset;
        from = previousJump.start;
      }
    }
    return offset == null ? null : { offset, from };
  }

  async refineTempo() {
    const refined = await timing('refineTempo', {
      words: this.words,
      heard: this.heard,
      tempo: ear.tempo,
      offset: ear.segments[0].offset,
    });
    if (!this.isActive() || !isBetterTempo(refined, ear.tempo, this.isSameRecording())) return;
    ear.tempo = refined.tempo;
    ear.segments = [{ time: 0, offset: refined.offset, count: 3 }];
    this.curves = [];
  }

  // Keeps the result for the next time the song is played.
  async remember() {
    const coverage = Math.min(1.2, (this.covered.size * 5) / (player.length * 0.6));
    if (coverage > 0.55 && coverage - (this.timedAt || 0) > 0.2 && this.heard.length > 90) {
      this.timedAt = coverage;
      const toLyrics = (time) => (time + this.offsetNow(time)) * ear.tempo;
      const takes = this.takes.map((words) =>
        words.map(({ word, from, to }) => ({
          word,
          from: toLyrics(from),
          to: (to + this.offsetNow(from)) * ear.tempo,
        }))
      );
      const times = await timing('finalTimes', { lines: this.lines, takes });
      if (!this.isActive()) return false;
      if (times) this.exactTimes = times;
    }
    if (coverage > 0.12) {
      writeStore(storeKey(this.track), {
        segments: ear.segments,
        tempo: ear.tempo,
        coverage: Math.max(this.knownCoverage, Math.min(1, coverage)),
        times: this.exactTimes || undefined,
      });
    }
    this.confirm();
    return coverage > 1.15;
  }
}

export const checkWords = (track, prepared = {}) =>
  new Session(track, prepared).run().catch((error) => console.error('listening', error));
