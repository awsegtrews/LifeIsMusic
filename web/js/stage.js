import { LyricStage } from './lyrics/stage.js';
import { $ } from './util.js';

// The one big canvas. Pages paint their background on it, the player shows lyrics.
export const stage = new LyricStage($('canvas'));
