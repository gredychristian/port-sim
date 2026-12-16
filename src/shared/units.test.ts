import { describe, expect, it } from 'vitest';
import { formatMoney, kmhToMs, knotsToMs, msToKmh, msToKnots, teu } from './units';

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

describe('formatMoney', () => {
  it('puts dots between thousands', () => {
    expect(formatMoney(0)).toBe('0');
    expect(formatMoney(999)).toBe('999');
    expect(formatMoney(1000)).toBe('1.000');
    expect(formatMoney(50_000_000)).toBe('50.000.000');
    expect(formatMoney(-1_500_000)).toBe('-1.500.000');
  });
});
