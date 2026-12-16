import { describe, expect, it } from 'vitest';
import { Rng } from './rng';

const take = (rng: Rng, n: number) => Array.from({ length: n }, () => rng.next());

describe('Rng', () => {
  it('gives the same sequence for the same seed', () => {
    expect(take(new Rng(12345), 100)).toEqual(take(new Rng(12345), 100));
  });

  it('gives a different sequence for a different seed', () => {
    expect(take(new Rng(1), 10)).not.toEqual(take(new Rng(2), 10));
  });

  it('continues the same sequence after restoring the saved state', () => {
    const a = new Rng(42);
    take(a, 37);
    const b = new Rng(a.getState());
    expect(take(b, 50)).toEqual(take(a, 50));
  });

  it('stays in [0, 1) and int() stays in [min, max)', () => {
    const rng = new Rng(7);
    for (let i = 0; i < 10_000; i++) {
      const x = rng.next();
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
      const n = rng.int(3, 9);
      expect(Number.isInteger(n)).toBe(true);
      expect(n).toBeGreaterThanOrEqual(3);
      expect(n).toBeLessThan(9);
    }
  });
});
