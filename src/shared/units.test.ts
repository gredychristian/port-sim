import { describe, expect, it } from 'vitest';
import { kmhToMs, knotsToMs, msToKmh, msToKnots, teu } from './units';

describe('units', () => {
  it('converts knots to m/s and back', () => {
    expect(knotsToMs(1)).toBeCloseTo(0.514444, 6);
    expect(knotsToMs(15)).toBeCloseTo(7.716667, 6);
    expect(msToKnots(knotsToMs(14))).toBeCloseTo(14, 10);
  });

  it('converts km/h to m/s and back', () => {
    expect(kmhToMs(36)).toBeCloseTo(10, 10);
    expect(msToKmh(8)).toBeCloseTo(28.8, 10);
    expect(msToKmh(kmhToMs(25))).toBeCloseTo(25, 10);
  });

  it('counts TEU by container size', () => {
    expect(teu(20)).toBe(1);
    expect(teu(40)).toBe(2);
  });
});
