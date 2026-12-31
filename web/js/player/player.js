// The queue and the current song. The sound itself is played by Swift: files and archive recordings
// by AVPlayer, everything else by the official embedded players of YouTube and SoundCloud.
import { native } from '../bridge.js';
import { emit } from '../events.js';
import { t } from '../i18n.js';
import { offsetAt } from '../timing/offset.js';
import { stage } from '../stage.js';
import { saveState, state } from '../state.js';
import { bestSource, compact, coverCanvas, coverUrl, forgetCovers } from '../tracks.js';
import { clamp, sleep } from '../util.js';
import { checkWords, ear, noteTime, resetEar } from './listen.js';
import { beatCurve, prepare } from './prepare.js';
import { findVideo, pickVideo, rememberVideo } from './video.js';

const RECENT_LIMIT = 60;

export const player = {
  queue: [],
  position: -1,
  track: null,
  song: { title: '', artist: '', album: '', duration: 0 }, // the same object the stage has

  token: 0, // changes with every started song, so late answers for older ones are ignored
  nativeToken: 0, // the song Swift is playing right now
  paused: true,
  running: false, // sound is really going, not only loading
  loaded: false,
  ended: false,
  hasVideo: false,

  clock: 0, // position in the recording, smooth between reports of Swift
  reportedTime: 0,
  reportedAt: 0,
  playPresses: 0, // how often the user pressed play or pause

  lyricStatus: '',
  lyricShift: 0, // set by hand
  earOffset: 0, // found by listening
  refitted: false, // lyrics were found for the length of the video
  prepared: {},

  get length() {
    return this.song.duration;
  },
};

const isEmbedded = (track) => track?.source === 'catalog' || track?.source === 'soundcloud';

export function setLyricStatus(status) {
  player.lyricStatus = status;
  emit('lyric-status');
}

export const stageLines = () => stage.lines;
export const setStage = (lines, beats) => stage.setLines(lines, beats);

// ---- clock

function reportedNow() {
  const { running, reportedTime, reportedAt } = player;
  return running ? reportedTime + (Date.now() - reportedAt) / 1000 : reportedTime;
}

// Called for every frame. Returns the time in the lyrics.
export function advanceClock(seconds) {
  const target = reportedNow();
  if (player.running) {
    player.clock += seconds;
    const error = target - player.clock;
    player.clock = Math.abs(error) > 0.12 ? target : player.clock + error * 0.1;
  } else player.clock = target;

  if (ear.segments.length) {
    const offset = offsetAt(ear.segments, player.clock);
    const error = offset - player.earOffset;
    const jump = Math.abs(error) > 1.5 || Math.abs(error) < 0.004;
    player.earOffset = jump ? offset : player.earOffset + error * Math.min(1, seconds * 2.5);
  }
  return (player.clock + player.earOffset) * ear.tempo + player.lyricShift;
}

export function shiftLyrics(seconds) {
  player.lyricShift = Math.round((player.lyricShift + seconds) * 10) / 10;
  state.lyricShift[player.track.id] = player.lyricShift;
  saveState();
}

// ---- lyrics of the current song

function showPrepared(prepared) {
  player.prepared = prepared;
  setStage(prepared.lines, beatCurve(prepared, player.length));
  ear.tempo = prepared.tempo || 1;
  setLyricStatus(prepared.status);
  emit('lyrics');
  checkWords(player.track, prepared);
}

async function loadLyrics(track, token) {
  setLyricStatus('searching');
  const prepared = await prepare(track, (draft) => {
    if (token !== player.token || player.refitted) return;
    setStage(draft, []);
    setLyricStatus('database');
  });
  if (token !== player.token) return;
  if (!player.refitted) showPrepared(prepared);

  // The next song starts without waiting.
  const next = player.queue[player.position + 1];
  if (!next || next.id === track.id) return;
  await sleep(4000);
  if (token !== player.token) return;
  const upcoming = bestSource(next);
  prepare(upcoming).catch(() => {});
  if (upcoming.source === 'catalog') findVideo(upcoming).catch(() => {});
}

// The video is longer or shorter than the song, so maybe there are lyrics for exactly this length.
async function refitLyrics(track, length, token) {
  const video = state.videos[track.id];
  const version = { ...track, length, originalLength: track.length, id: `${track.id}-${video || 'sc'}` };
  const prepared = await prepare(version);
  if (token !== player.token || state.videos[track.id] !== video) return;

  if (prepared.lines.length) {
    player.refitted = true;
    showPrepared(prepared);
  } else if (track.source === 'soundcloud') {
    player.refitted = true;
    setStage([], []);
  } else {
    if (stage.lines.length) {
      setLyricStatus('mismatch');
      checkWords(track, player.prepared);
    }
    if (!state.checkWords) {
      const difference = Math.round(length - track.length);
      const key = difference > 0 ? 'player.videoLonger' : 'player.videoShorter';
      emit('message', { text: t(key, { seconds: Math.abs(difference) }), duration: 7000 });
    }
  }
}

// Turning "check words" on in the settings starts it for the song that is playing.
export function recheckWords() {
  if (player.track) checkWords(player.track, player.prepared);
}

// ---- starting songs

function reset(track, time, play) {
  Object.assign(player, {
    track,
    nativeToken: 0,
    paused: !play,
    running: false,
    loaded: false,
    ended: false,
    hasVideo: false,
    refitted: false,
    reportedTime: time,
    clock: time,
    lyricStatus: '',
    lyricShift: state.lyricShift[track.id] || 0,
    earOffset: 0,
    prepared: {},
  });
  resetEar();
}

function remember(track) {
  state.recent = [compact(track), ...state.recent.filter((other) => other.id !== track.id)].slice(0, RECENT_LIMIT);
  state.plays[track.id] = (state.plays[track.id] || 0) + 1;
  saveState();
}

function stopWith(message, duration) {
  player.paused = true;
  player.running = false;
  emit('playing');
  if (message) emit('message', { text: message, duration });
}

function startNative(token, command, args) {
  player.nativeToken = token;
  return native(command, args);
}

function showVideo() {
  player.hasVideo = true;
  emit('video');
}

async function playVideo(track, time, token) {
  let video = await findVideo(track);
  if (token !== player.token) return;
  if (!video) {
    video = await pickVideo(track);
    if (token !== player.token) return;
    if (!video) {
      stopWith(t('player.noVideo'));
      return;
    }
    rememberVideo(track, video);
  }
  showVideo();
  await startNative(token, 'loadEmbed', { service: 'youtube', id: video, at: time, play: true });
}

let ready = Promise.resolve();
export const waitBeforePlaying = (promise) => (ready = promise);

export async function start(track, time, play) {
  const token = ++player.token;
  await ready;
  if (token !== player.token) return;
  if (play && player.nativeToken) native('pause');
  reset(track, time, play);

  const cover = await coverCanvas(track, 1000);
  if (token !== player.token) return;
  const { title, artist, album } = track;
  player.song = { title, artist, album, duration: track.length };
  stage.setSong(player.song, cover, { coverHidden: track.source === 'catalog' });
  forgetCovers();
  if (play) remember(track);
  emit('track');

  const picture = coverUrl(track, track.source === 'file' ? 1000 : 500);
  native('nowPlaying', {
    title, artist, album, length: track.length, picture: picture.startsWith('/') ? picture : '',
  }).catch(() => {});
  loadLyrics(track, token).catch((error) => console.error('lyrics', error));

  try {
    if (track.source === 'file') await startNative(token, 'loadFile', { id: track.id, at: time, play });
    else if (track.source === 'archive') await startNative(token, 'loadFile', { url: track.url, at: time, play });
    else if (play && track.source === 'soundcloud') {
      showVideo();
      await startNative(token, 'loadEmbed', { service: 'soundcloud', id: track.id.slice(2), at: time, play: true });
    } else if (play) await playVideo(track, time, token);
  } catch (error) {
    if (token === player.token) stopWith(error.message, 7000);
  }
}

export function playTracks(tracks, index) {
  player.queue = tracks.map(bestSource);
  player.position = index;
  return start(player.queue[index], 0, true);
}

export function step(direction) {
  if (!player.queue.length) return;
  const index = player.position + direction;
  if (direction < 0 && (player.clock > 4 || index < 0)) {
    seek(0);
    return;
  }
  if (index >= player.queue.length) {
    if (player.ended) emit('message', { text: t('player.queueEnded') });
    return;
  }
  player.position = index;
  start(player.queue[index], 0, true);
}

export function togglePlay() {
  const { track } = player;
  if (!track) return;
  if (isEmbedded(track) && !player.loaded) {
    start(track, player.clock, true);
    return;
  }
  player.playPresses++;
  native(player.paused ? 'play' : 'pause');
}

export function seek(time) {
  player.clock = player.reportedTime = clamp(time, 0, Math.max(0, player.length - 0.05));
  player.reportedAt = Date.now();
  if (player.nativeToken === player.token) native('seek', { time: player.clock });
}

export async function chooseOtherVideo() {
  const { track, token } = player;
  if (track?.source !== 'catalog') return;
  native('pause');
  const video = await pickVideo(track);
  if (!video || token !== player.token) return;
  rememberVideo(track, video);
  start(track, 0, true);
}

// ---- events from Swift

// While a new song is starting, the old one may still report its time.
function isAboutOtherSong({ id }) {
  if (player.nativeToken !== player.token) return true;
  const { track } = player;
  return !!id && id !== (track.source === 'soundcloud' ? track.id.slice(2) : state.videos[track.id]);
}

function onTime({ time, clock, running, active, length }) {
  player.loaded = true;
  noteTime({ time, clock, running });
  player.reportedTime = time;
  player.reportedAt = clock;
  player.running = running;
  if (player.paused === active) {
    player.paused = !active;
    emit('playing');
  }
  if (length > 1 && isEmbedded(player.track) && Math.abs(length - player.length) > 1) {
    player.song.duration = length;
    if (Math.abs(length - player.track.length) > 4) refitLyrics(player.track, length, player.token);
  }
}

// Errors of the YouTube player that mean "this video may not be embedded".
const NOT_EMBEDDABLE = [100, 101, 150, 153];

function onFailure({ reason }) {
  const { track } = player;
  if (track.source === 'soundcloud') {
    if (track.match) {
      emit('message', { text: t('player.previewOnly') });
      player.queue[player.position] = bestSource(track.match);
      start(player.queue[player.position], 0, true);
    } else stopWith(t(/SNIP|BLOCK/.test(reason) ? 'player.soundcloudBlocked' : 'player.soundcloudGone'), 7000);
  } else if (track.source === 'catalog') {
    rememberVideo(track, null);
    const blocked = NOT_EMBEDDABLE.includes(reason);
    stopWith(t(blocked ? 'player.notEmbeddable' : 'player.videoFailed', { code: reason }), 8000);
  } else stopWith(t('player.failed', { reason }), 8000);
}

export function onPlayerEvent(event) {
  if (isAboutOtherSong(event)) return;
  switch (event.event) {
    case 'time':
      onTime(event);
      break;
    case 'ready':
      player.loaded = true;
      if (event.length > 1) player.song.duration = event.length;
      break;
    case 'end':
      player.ended = true;
      player.running = false;
      if (player.position < player.queue.length - 1) step(1);
      else stopWith();
      break;
    case 'fail':
      onFailure(event);
      break;
  }
}
