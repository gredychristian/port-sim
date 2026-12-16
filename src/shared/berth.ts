// Berthing at a quay (GDD 3.4.7): which side of the quay is the front,
// how deep the water is along it, and the largest ship that may berth.
//
// Rule: a ship needs a stretch of quay front at least its length plus
// the safety length (rules.json berth.safetyLengthM), with water at least
// its draft plus the margin (berth.depthMarginM) all along that stretch.
// Depth comes from the map's depth grid, read a little out from the front
// (berth.depthSampleOffsetM), every SAMPLE_STEP_M along the quay.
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
  return average(rightSide) > average(leftSide)
    ? { edge: [c0!, c1!], depthsM: rightSide }
    : { edge: [c3!, c2!], depthsM: leftSide };
}

function sampleSide(from: Vec2, to: Vec2, out: Vec2, map: MapPreset, rules: BerthRules): number[] {
  const len = Math.hypot(to.x - from.x, to.z - from.z);
  const n = Math.max(1, Math.ceil(len / SAMPLE_STEP_M - 1e-9));
  const depths: number[] = [];
  for (let i = 0; i < n; i++) {
    const mid = Math.min((i + 0.5) * SAMPLE_STEP_M, (i * SAMPLE_STEP_M + len) / 2);
    const t = len === 0 ? 0 : mid / len;
    const p = {
      x: from.x + (to.x - from.x) * t + out.x * rules.depthSampleOffsetM,
      z: from.z + (to.z - from.z) * t + out.z * rules.depthSampleOffsetM,
    };
    // The coastline (OSM) is sharper than the depth grid (GEBCO): trust the coastline.
    depths.push(isOnLand(map, p) ? 0 : mapDepthAtM(map, p));
  }
  return depths;
}

function average(values: number[]): number {
  return values.reduce((a, b) => a + b, 0) / Math.max(values.length, 1);
}

/**
 * Longest stretch of the front, in meters, where the water is at least
 * minDepthM deep all along. lengthM is the whole front length.
 */
export function longestDeepStretchM(depthsM: number[], lengthM: number, minDepthM: number): number {
  let best = 0;
  let run = 0;
  depthsM.forEach((d, i) => {
    const piece = Math.min(SAMPLE_STEP_M, lengthM - i * SAMPLE_STEP_M);
    run = d >= minDepthM ? run + piece : 0;
    best = Math.max(best, run);
  });
  return best;
}

/** True when a ship of this class may berth at a quay front this long and deep. */
export function canBerth(
  ship: ShipClass,
  depthsM: number[],
  lengthM: number,
  rules: BerthRules,
): boolean {
  const need = ship.lengthM + rules.safetyLengthM;
  return longestDeepStretchM(depthsM, lengthM, ship.draftM + rules.depthMarginM) >= need;
}

/** The largest ship class (by length) that may berth, or null when none fits. */
export function largestShip(
  classes: readonly ShipClass[],
  depthsM: number[],
  lengthM: number,
  rules: BerthRules,
): ShipClass | null {
  const bySize = [...classes].sort((a, b) => b.lengthM - a.lengthM || b.draftM - a.draftM);
  return bySize.find((c) => canBerth(c, depthsM, lengthM, rules)) ?? null;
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
    largest: largestShip(classes, front.depthsM, shape.lengthM, rules),
  };
}
