// Seeded random numbers (mulberry32). Never use Math.random() in sim/.
//
// The whole generator state is one 32-bit integer. Save it (getState) and
// restore it (new Rng(state)) and the game continues with exactly the same
// "random" numbers, so a loaded game plays out the same and bugs can be
// reproduced.

export class Rng {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0; // force an unsigned 32-bit integer
  }

  /** Next number in [0, 1). */
  next(): number {
    // mulberry32: small, fast, and good enough for a game.
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Whole number in [min, max). */
  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min));
  }

  /** Current state, for the save file. new Rng(state) continues from here. */
  getState(): number {
    return this.state;
  }
}
