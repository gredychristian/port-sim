// Berthing at a quay (GDD 3.4.7): which side of the quay is the front,
// how deep the water is along it, and the largest ship that may berth.
//
// Rule: a ship needs a stretch of quay front at least its length plus
// the safety length (rules.json berth.safetyLengthM), with water all
// along that stretch. Water and depth are read a little out from the
// front (berth.depthSampleOffsetM), every SAMPLE_STEP_M along the quay.
// In the MVP any water will do (berth.checkDepth false). With checkDepth
// (after the MVP) the water must also be at least the ship's draft plus
// the margin (berth.depthMarginM) deep; depth comes from the map's grid.
import { angleToDir, rectCorners } from './geometry';
import { isOnLand, mapDepthAtM } from './map';
import type { BerthRules, MapPreset, QuayShape, ShipClass, Vec2 } from './types';

/** Depth is read every this many meters along the quay front. */
export const SAMPLE_STEP_M = 5;

/** The berthing side of a quay and the water along it. */
export interface QuayFront {
  /** Ends of the front edge, in order along the quay's length. */
  edge: [Vec2, Vec2];
  /** Depth in meters at the middle of each SAMPLE_STEP_M piece of the front (the last may be shorter). */
  depthsM: number[];
  /** Whether each piece is over water (not land); water may still read 0 m deep. */
  water: boolean[];
}

/**
 * The front of a quay: of its two long sides (those along lengthM), the
 * one over deeper water on average. A tie goes to the left side.
 */
export function quayFront(shape: QuayShape, map: MapPreset, rules: BerthRules): QuayFront {
  // The same shape object is asked for again and again (check, panel,
  // drawing), and the answer needs many land and depth lookups: keep it.
  // Shapes are never changed in place, so the object is a safe key.
  const cached = frontCache.get(shape);
  if (cached && cached.map === map && cached.rules === rules) return cached.front;
  const front = findFront(shape, map, rules);
  frontCache.set(shape, { map, rules, front });
  return front;
}

const frontCache = new WeakMap<
  QuayShape,
  { map: MapPreset; rules: BerthRules; front: QuayFront }
>();

function findFront(shape: QuayShape, map: MapPreset, rules: BerthRules): QuayFront {
  const [c0, c1, c2, c3] = rectCorners(shape.center, shape.rotation, shape.lengthM, shape.widthM);
  // rectCorners order: c0 -> c1 is the right side (along the length),
  // c3 -> c2 the left side. Out from the right side is "right", from the
  // left side is "left".
  const left = angleToDir(shape.rotation + Math.PI / 2);
  const right = { x: -left.x, z: -left.z };
  const rightSide = sampleSide(c0!, c1!, right, map, rules);
  const leftSide = sampleSide(c3!, c2!, left, map, rules);
  // Deeper on average; the same depth (shallow water reads 0 m): more water.
  const score = (s: Side) => average(s.depthsM) * 1e6 + average(s.water.map(Number));
  return score(rightSide) > score(leftSide)
    ? { edge: [c0!, c1!], ...rightSide }
    : { edge: [c3!, c2!], ...leftSide };
}

interface Side {
  depthsM: number[];
  water: boolean[];
}

function sampleSide(from: Vec2, to: Vec2, out: Vec2, map: MapPreset, rules: BerthRules): Side {
  const len = Math.hypot(to.x - from.x, to.z - from.z);
  const n = Math.max(1, Math.ceil(len / SAMPLE_STEP_M - 1e-9));
  const depths: number[] = [];
  const water: boolean[] = [];
  for (let i = 0; i < n; i++) {
    const mid = Math.min((i + 0.5) * SAMPLE_STEP_M, (i * SAMPLE_STEP_M + len) / 2);
    const t = len === 0 ? 0 : mid / len;
    const p = {
      x: from.x + (to.x - from.x) * t + out.x * rules.depthSampleOffsetM,
      z: from.z + (to.z - from.z) * t + out.z * rules.depthSampleOffsetM,
    };
    // The coastline (OSM) is sharper than the depth grid (GEBCO): trust the coastline.
    const land = isOnLand(map, p);
    depths.push(land ? 0 : mapDepthAtM(map, p));
    water.push(!land);
  }
  return { depthsM: depths, water };
}

function average(values: number[]): number {
  return values.reduce((a, b) => a + b, 0) / Math.max(values.length, 1);
}

/**
 * Which pieces of a quay front a ship of this class may lie along (GDD
 * 3.4.7): over water, and, with berth.checkDepth, deep enough for it.
 */
export function berthPieces(front: QuayFront, ship: ShipClass, rules: BerthRules): boolean[] {
  const minDepthM = ship.draftM + rules.depthMarginM;
  return front.water.map((w, i) => w && (!rules.checkDepth || front.depthsM[i]! >= minDepthM));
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
  return longestStretchM(berthPieces(front, ship, rules), lengthM) >= need;
}

/** The largest ship class (by length) that may berth, or null when none fits. */
export function largestShip(
  classes: readonly ShipClass[],
  front: QuayFront,
  lengthM: number,
  rules: BerthRules,
): ShipClass | null {
  const bySize = [...classes].sort((a, b) => b.lengthM - a.lengthM || b.draftM - a.draftM);
  return bySize.find((c) => canBerth(c, front, lengthM, rules)) ?? null;
}

/** What the design mode shows for a quay. */
export interface QuayInfo {
  front: QuayFront;
  minDepthM: number;
  maxDepthM: number;
  largest: ShipClass | null;
}

export function quayInfo(
  shape: QuayShape,
  map: MapPreset,
  rules: BerthRules,
  classes: readonly ShipClass[],
): QuayInfo {
  const front = quayFront(shape, map, rules);
  return {
    front,
    minDepthM: Math.min(...front.depthsM),
    maxDepthM: Math.max(...front.depthsM),
    largest: largestShip(classes, front, shape.lengthM, rules),
  };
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
