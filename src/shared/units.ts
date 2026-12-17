// Unit conversion. The only place for conversions (docs/architecture.md section 7).
// Code works in SI units (meters, seconds, m/s). Convert only when reading
// JSON data (e.g. speedKn) or when showing a number to the player.
import type { ContainerSize } from './types';

/** 1 knot = 1 nautical mile (1852 m) per hour. */
const MS_PER_KNOT = 1852 / 3600;

/** 1 km/h = 1000 m per 3600 s. */
const MS_PER_KMH = 1000 / 3600;

export function knotsToMs(knots: number): number {
  return knots * MS_PER_KNOT;
}

export function msToKnots(ms: number): number {
  return ms / MS_PER_KNOT;
}

export function kmhToMs(kmh: number): number {
  return kmh * MS_PER_KMH;
}

export function msToKmh(ms: number): number {
  return ms / MS_PER_KMH;
}

/** A whole number with dots between thousands (50000000 -> "50.000.000"). */
export function formatNumber(value: number): string {
  const sign = value < 0 ? '-' : '';
  const digits = String(Math.abs(Math.round(value)));
  return sign + digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** Money in rupiah, in full (50000000 -> "Rp 50.000.000", -1500000 -> "-Rp 1.500.000"). */
export function formatMoney(amount: number): string {
  const rounded = Math.round(amount);
  return `${rounded < 0 ? '-' : ''}Rp ${formatNumber(Math.abs(rounded))}`;
}

const MONEY_STEPS: readonly { value: number; suffix: string }[] = [
  { value: 1e12, suffix: 'T' }, // triliun
  { value: 1e9, suffix: 'M' }, // miliar
  { value: 1e6, suffix: 'jt' }, // juta
];

/**
 * Money in rupiah, short, for the top bar: "Rp 1,25 T", "Rp 920 M",
 * "Rp 1,5 jt". Below a million it is written in full ("Rp 950.000").
 * At most 3 digits, rounded down, so the shown amount is never more than
 * the player has.
 */
export function formatMoneyShort(amount: number): string {
  const rounded = Math.round(amount);
  const abs = Math.abs(rounded);
  const step = MONEY_STEPS.find((s) => abs >= s.value);
  if (!step) return formatMoney(rounded);
  const v = abs / step.value;
  const decimals = v < 10 ? 2 : v < 100 ? 1 : 0;
  const f = 10 ** decimals;
  const shown = String(Math.floor(v * f + 1e-9) / f).replace('.', ',');
  return `${rounded < 0 ? '-' : ''}Rp ${shown} ${step.suffix}`;
}

/** TEU (twenty-foot equivalent unit): a 20 ft container is 1 TEU, a 40 ft is 2. */
export function teu(size: ContainerSize): 1 | 2 {
  return size === 20 ? 1 : 2;
}
