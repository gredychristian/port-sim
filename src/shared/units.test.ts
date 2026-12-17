import { describe, expect, it } from 'vitest';
import {
  formatMoney,
  formatMoneyShort,
  formatNumber,
  kmhToMs,
  knotsToMs,
  msToKmh,
  msToKnots,
  teu,
} from './units';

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

describe('formatNumber', () => {
  it('puts dots between thousands', () => {
    expect(formatNumber(0)).toBe('0');
    expect(formatNumber(999)).toBe('999');
    expect(formatNumber(1000)).toBe('1.000');
    expect(formatNumber(50_000_000)).toBe('50.000.000');
    expect(formatNumber(-1_500_000)).toBe('-1.500.000');
  });
});

describe('formatMoney', () => {
  it('writes rupiah in full with dots between thousands', () => {
    expect(formatMoney(0)).toBe('Rp 0');
    expect(formatMoney(50_000_000)).toBe('Rp 50.000.000');
    expect(formatMoney(-1_500_000)).toBe('-Rp 1.500.000');
  });
});

describe('formatMoneyShort', () => {
  it('writes small amounts in full', () => {
    expect(formatMoneyShort(0)).toBe('Rp 0');
    expect(formatMoneyShort(950_000)).toBe('Rp 950.000');
  });

  it('shortens to jt, M, and T with at most 3 digits, rounded down', () => {
    expect(formatMoneyShort(1_500_000)).toBe('Rp 1,5 jt');
    expect(formatMoneyShort(80_000_000_000)).toBe('Rp 80 M');
    expect(formatMoneyShort(920_000_000_000)).toBe('Rp 920 M');
    expect(formatMoneyShort(1_000_000_000_000)).toBe('Rp 1 T');
    expect(formatMoneyShort(1_259_999_000_000)).toBe('Rp 1,25 T');
    expect(formatMoneyShort(12_345_678)).toBe('Rp 12,3 jt');
  });

  it('puts the minus sign before Rp', () => {
    expect(formatMoneyShort(-2_500_000_000)).toBe('-Rp 2,5 M');
  });
});
