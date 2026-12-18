// Seeded noise for made-up terrain (GDD 4.1): the same seed always gives
// the same numbers, on every computer. No Math.random().

/** A whole-number hash of a seed and a grid point, as a number in [0, 1). */
function hash(seed: number, ix: number, iz: number): number {
  let h =
    Math.imul(seed | 0, 0x27d4eb2d) ^ Math.imul(ix | 0, 0x85ebca6b) ^ Math.imul(iz | 0, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

const smooth = (t: number) => t * t * (3 - 2 * t);

/** Value noise in [-1, 1], one random value per whole-number grid point, smooth between them. */
export function valueNoise(seed: number, x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const tx = smooth(x - ix);
  const tz = smooth(z - iz);
  const a = hash(seed, ix, iz);
  const b = hash(seed, ix + 1, iz);
  const c = hash(seed, ix, iz + 1);
  const d = hash(seed, ix + 1, iz + 1);
  const top = a + (b - a) * tx;
  const bottom = c + (d - c) * tx;
  return (top + (bottom - top) * tz) * 2 - 1;
}

/**
 * Fractal noise in [-1, 1]: octaves of value noise, each with twice the
 * detail and half the strength of the one before.
 */
export function fractalNoise(seed: number, x: number, z: number, octaves = 4): number {
  let sum = 0;
  let amp = 1;
  let total = 0;
  let freq = 1;
  for (let o = 0; o < octaves; o++) {
    sum += valueNoise(seed + o * 1013, x * freq, z * freq) * amp;
    total += amp;
    amp /= 2;
    freq *= 2;
  }
  return sum / total;
}
