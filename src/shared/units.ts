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

/**
 * Money for the player to read, with dots between thousands
 * (50000000 -> "50.000.000"). The game currency is chosen in Task 20,
 * so there is no currency sign yet.
 */
export function formatMoney(amount: number): string {
  const sign = amount < 0 ? '-' : '';
  const digits = String(Math.abs(Math.round(amount)));
  return sign + digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** TEU (twenty-foot equivalent unit): a 20 ft container is 1 TEU, a 40 ft is 2. */
export function teu(size: ContainerSize): 1 | 2 {
  return size === 20 ? 1 : 2;
}
