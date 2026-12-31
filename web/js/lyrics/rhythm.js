// Strength of the drums over time, 60 values per second from 0 to 99.
import { clamp, lerp } from '../util.js';

const RATE = 60;
const KERNEL = [0.06, 0.12, 0.2, 0.24, 0.2, 0.12, 0.06];

export class Rhythm {
  constructor(beats = []) {
    this.beats = beats.map((_, i) =>
      KERNEL.reduce((sum, weight, k) => sum + weight * beats[clamp(i + k - 3, 0, beats.length - 1)], 0)
    );
  }

  at(time) {
    const position = time * RATE;
    const index = Math.floor(position);
    return lerp(this.beats[index] || 0, this.beats[index + 1] || 0, position - index) / 99;
  }

  // Only the strong hits, reaching the letters of a word one after another.
  hit(time, letter) {
    return Math.max(0, this.at(time - letter * 0.022) - 0.45) / 0.55;
  }
}
