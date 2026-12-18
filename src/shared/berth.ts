// Berthing at a quay (GDD 3.4.7): which side of the quay is the front,
// where there is water along it, and the largest ship that may berth.
//
// Rule: a ship needs a stretch of quay front at least its length plus
// the safety length (rules.json berth.safetyLengthM), with water all
// along that stretch. Water is looked for a little out from the front
// (berth.waterSampleOffsetM), every SAMPLE_STEP_M along the quay, on the
// map's terrain. Sea depth is not used (GDD 4.1): any water will do.
import { angleToDir, rectCorners } from './geometry';
import { isOnLand } from './map';
import type { BerthRules, GameMap, QuayShape, ShipClass, Vec2 } from './types';

/** Water is looked for every this many meters along the quay front. */
export const SAMPLE_STEP_M = 5;

/** The berthing side of a quay and the water along it. */
export interface QuayFront {
  /** Ends of the front edge, in order along the quay's length. */
  edge: [Vec2, Vec2];
  /** Whether each SAMPLE_STEP_M piece of the front (the last may be shorter) is over water. */
  water: boolean[];
}

/**
 * The front of a quay: of its two long sides (those along lengthM), the
 * one with more water in front of it. A tie goes to the left side.
 */
export function quayFront(shape: QuayShape, map: GameMap, rules: BerthRules): QuayFront {
  // The same shape object is asked for again and again (check, panel,
  // drawing), and the answer needs many land lookups: keep it. Shapes are
  // never changed in place, so the object is a safe key; a changed terrain
  // comes in a new map object (sim/build.ts), which the cache checks.
  const cached = frontCache.get(shape);
  if (cached && cached.map === map && cached.rules === rules) return cached.front;
  const front = findFront(shape, map, rules);
  frontCache.set(shape, { map, rules, front });
  return front;
}

const frontCache = new WeakMap<QuayShape, { map: GameMap; rules: BerthRules; front: QuayFront }>();

function findFront(shape: QuayShape, map: GameMap, rules: BerthRules): QuayFront {
  const [c0, c1, c2, c3] = rectCorners(shape.center, shape.rotation, shape.lengthM, shape.widthM);
  // rectCorners order: c0 -> c1 is the right side (along the length),
  // c3 -> c2 the left side. Out from the right side is "right", from the
  // left side is "left".
  const left = angleToDir(shape.rotation + Math.PI / 2);
  const right = { x: -left.x, z: -left.z };
  const rightSide = sampleSide(c0!, c1!, right, map, rules);
  const leftSide = sampleSide(c3!, c2!, left, map, rules);
  const score = (water: boolean[]) => water.filter(Boolean).length;
  return score(rightSide) > score(leftSide)
    ? { edge: [c0!, c1!], water: rightSide }
    : { edge: [c3!, c2!], water: leftSide };
}

function sampleSide(from: Vec2, to: Vec2, out: Vec2, map: GameMap, rules: BerthRules): boolean[] {
  const len = Math.hypot(to.x - from.x, to.z - from.z);
  const n = Math.max(1, Math.ceil(len / SAMPLE_STEP_M - 1e-9));
  const water: boolean[] = [];
  for (let i = 0; i < n; i++) {
    const mid = Math.min((i + 0.5) * SAMPLE_STEP_M, (i * SAMPLE_STEP_M + len) / 2);
    const t = len === 0 ? 0 : mid / len;
    const p = {
      x: from.x + (to.x - from.x) * t + out.x * rules.waterSampleOffsetM,
      z: from.z + (to.z - from.z) * t + out.z * rules.waterSampleOffsetM,
    };
    water.push(!isOnLand(map, p));
  }
  return water;
}

/** Which pieces of a quay front a ship may lie along (GDD 3.4.7): those over water. */
export function berthPieces(front: QuayFront): boolean[] {
  return front.water;
}

/**
 * Longest stretch of the front, in meters, made of usable pieces only
 * (berthPieces). lengthM is the whole front length.
 */
export function longestStretchM(usable: boolean[], lengthM: number): number {
  let best = 0;
  let run = 0;
  usable.forEach((ok, i) => {
    const piece = Math.min(SAMPLE_STEP_M, lengthM - i * SAMPLE_STEP_M);
    run = ok ? run + piece : 0;
    best = Math.max(best, run);
  });
  return best;
}

/** True when a ship of this class may berth at a quay front this long. */
export function canBerth(
  ship: ShipClass,
  front: QuayFront,
  lengthM: number,
  rules: BerthRules,
): boolean {
  const need = ship.lengthM + rules.safetyLengthM;
  return longestStretchM(berthPieces(front), lengthM) >= need;
}

/** The largest ship class (by length) that may berth, or null when none fits. */
export function largestShip(
  classes: readonly ShipClass[],
  front: QuayFront,
  lengthM: number,
  rules: BerthRules,
): ShipClass | null {
  const bySize = [...classes].sort((a, b) => b.lengthM - a.lengthM || b.beamM - a.beamM);
  return bySize.find((c) => canBerth(c, front, lengthM, rules)) ?? null;
}

/** What the design mode shows for a quay. */
export interface QuayInfo {
  front: QuayFront;
  largest: ShipClass | null;
}

export function quayInfo(
  shape: QuayShape,
  map: GameMap,
  rules: BerthRules,
  classes: readonly ShipClass[],
): QuayInfo {
  const front = quayFront(shape, map, rules);
  return { front, largest: largestShip(classes, front, shape.lengthM, rules) };
}

/**
 * Where along a quay front a ship can berth now (GDD 3.4.5, 3.4.7): the
 * lowest start, in meters from the front's start, of a stretch needM long
 * that lies on the quay, is made of usable pieces only (berthPieces), and
 * overlaps none of the taken stretches (ships already there or on their
 * way, each [start, end] in meters). null = no room.
 *
 * Starts tried: every SAMPLE_STEP_M, and right after each taken stretch,
 * so ships can lie close (their own safety length keeps them apart).
 */
export function berthStartM(
  usable: boolean[],
  lengthM: number,
  needM: number,
  taken: readonly [number, number][],
): number | null {
  const EPS = 1e-6;
  const starts: number[] = [];
  for (let s = 0; s + needM <= lengthM + EPS; s += SAMPLE_STEP_M) starts.push(s);
  for (const [, end] of taken) starts.push(end);
  starts.sort((a, b) => a - b);
  for (const s of starts) {
    const e = s + needM;
    if (s < -EPS || e > lengthM + EPS) continue;
    if (taken.some(([a, b]) => a < e - EPS && s < b - EPS)) continue;
    const first = Math.floor(s / SAMPLE_STEP_M + EPS);
    const last = Math.ceil(e / SAMPLE_STEP_M - EPS) - 1;
    let ok = true;
    for (let i = first; i <= last && ok; i++) ok = usable[i] ?? false;
    if (ok) return s;
  }
  return null;
}
