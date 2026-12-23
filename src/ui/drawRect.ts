// Drawing a rotated rectangle with three clicks (no React, no DOM, so it
// is easy to test):
//   1. click the start of one long side (A),
//   2. click its end (B): this sets the length and the direction,
//   3. move the cursor to either side and click: this sets the width.
// Side A-B always becomes the right side of the rectangle (seen along its
// rotation): when the cursor is to the right of A -> B, the rotation is
// turned half a circle. For a yard block that is where its drive lane goes
// (shared/yard.ts). For a quay the berthing front is found from the water
// depth anyway (shared/berth.ts), so either side works.
//
// Snapping (GDD 4.3.6): the points and both sides are always whole meters.
// The direction of A-B snaps to 15 degree steps, is locked to an angle
// the player types in, or is free (AngleSnap). 15 degree steps may also
// prefer one more direction (a road going straight on from a road end).
// A container yard is sized in boxes instead (GDD 4.3.3): its length in
// whole slots (snapYardLength), its width in whole rows plus the truck
// lane, held to rules.json yard.minRows..maxRows (snapYardWidth).
import type { RectShape, Vec2, YardRules } from '../shared/types';
import { yardLengthM, yardWidthM } from '../shared/yard';
import { YARD_ROW_WIDTH_M, YARD_SLOT_LENGTH_M } from '../shared/geometry';

export const SNAP_M = 1;
export const SNAP_ANGLE = Math.PI / 12; // 15 degrees
/** Shorter sides than this are not drawn. */
export const MIN_SIDE_M = 1;

/**
 * How the direction of side A-B snaps: 15 degree steps (also to `prefer`,
 * radians, when the cursor is within half a step of it), one fixed angle
 * (radians), or free (no angle snap).
 */
export type AngleSnap =
  { kind: 'step'; prefer?: number } | { kind: 'fixed'; angle: number } | { kind: 'free' };

const TWO_PI = 2 * Math.PI;

function roundM(v: number): number {
  return Math.round(v / SNAP_M) * SNAP_M;
}

/** A clicked ground point, snapped to whole meters. */
export function snapPoint(p: Vec2): Vec2 {
  return { x: roundM(p.x), z: roundM(p.z) };
}

/** Direction of a -> b as a game angle (0 = east, counter-clockwise seen from above). */
export function angleOf(a: Vec2, b: Vec2): number {
  return Math.atan2(a.z - b.z, b.x - a.x); // north is -z
}

/** An angle in [0, 2 pi). */
export function normalizeAngle(angle: number): number {
  const a = angle % TWO_PI;
  return a < 0 ? a + TWO_PI : a + 0; // + 0 turns -0 into 0
}

/** Smallest turn between two angles, radians (0..pi). */
function angleGap(a: number, b: number): number {
  const d = normalizeAngle(a - b);
  return Math.min(d, TWO_PI - d);
}

/**
 * The snapped direction from a toward the cursor p (radians): a multiple
 * of 15 degrees or the preferred angle, the fixed angle turned toward the
 * side of a the cursor is on, or the cursor's own direction when free.
 */
export function snapDirection(a: Vec2, p: Vec2, snap: AngleSnap): number {
  const raw = angleOf(a, p);
  if (snap.kind === 'free') return raw;
  if (snap.kind === 'fixed') {
    const ahead = (p.x - a.x) * Math.cos(snap.angle) - (p.z - a.z) * Math.sin(snap.angle);
    return ahead < 0 ? snap.angle + Math.PI : snap.angle;
  }
  if (snap.prefer !== undefined && angleGap(raw, snap.prefer) < SNAP_ANGLE / 2) return snap.prefer;
  return Math.round(raw / SNAP_ANGLE) * SNAP_ANGLE;
}

/**
 * The end point B for a cursor at p: the length is whole meters; the
 * direction is snapped (snapDirection). Free: the cursor point itself,
 * in whole meters.
 */
export function snapEnd(a: Vec2, p: Vec2, snap: AngleSnap): Vec2 {
  if (snap.kind === 'free') return snapPoint(p);
  const angle = snapDirection(a, p, snap);
  const dir = { x: Math.cos(angle), z: -Math.sin(angle) };
  // Distance of the cursor along that direction (for 15 degree steps, its distance from a).
  const len =
    snap.kind === 'fixed'
      ? roundM(Math.abs((p.x - a.x) * dir.x + (p.z - a.z) * dir.z))
      : roundM(Math.hypot(p.x - a.x, p.z - a.z));
  return { x: a.x + dir.x * len, z: a.z + dir.z * len };
}

/**
 * The rectangle with side A-B as its right side and its width set by the
 * cursor: the cursor's distance from line A-B, whole meters. null while a
 * side is shorter than MIN_SIDE_M.
 */
export function rectFromPoints(a: Vec2, b: Vec2, cursor: Vec2): RectShape | null {
  const lengthM = roundM(Math.hypot(b.x - a.x, b.z - a.z));
  if (lengthM < MIN_SIDE_M) return null;
  const side = sideOf(a, b, cursor);
  return rectFromSide(a, b, lengthM, Math.sign(side) * roundM(Math.abs(side)));
}

/** Left of the direction a -> b (unit vector, direction + 90 degrees). */
export function leftOf(a: Vec2, b: Vec2): Vec2 {
  const direction = angleOf(a, b);
  return { x: -Math.sin(direction), z: -Math.cos(direction) };
}

/** Distance of p from line A-B, meters: > 0 on its left, < 0 on its right. */
export function sideOf(a: Vec2, b: Vec2, p: Vec2): number {
  const left = leftOf(a, b);
  return (p.x - a.x) * left.x + (p.z - a.z) * left.z;
}

/**
 * The rectangle with side A-B (lengthM long) as its right side and the
 * width `side` meters to the left of A-B (< 0: to the right), taken as it
 * is (no rounding: a width snapped to a line stays on it). null while a
 * side is shorter than MIN_SIDE_M.
 */
export function rectFromSide(a: Vec2, b: Vec2, lengthM: number, side: number): RectShape | null {
  if (lengthM < MIN_SIDE_M) return null;
  const direction = angleOf(a, b);
  const left = leftOf(a, b);
  const widthM = Math.abs(side);
  if (widthM < MIN_SIDE_M) return null;
  const sign = side < 0 ? -1 : 1;
  return {
    center: {
      x: (a.x + b.x) / 2 + left.x * sign * (widthM / 2),
      z: (a.z + b.z) / 2 + left.z * sign * (widthM / 2),
    },
    // Cursor on the right: turn around, so A-B is still the right side.
    rotation: normalizeAngle(side < 0 ? direction + Math.PI : direction),
    lengthM,
    widthM,
  };
}

/** The slots of a container yard about `rawM` long: whole slots, at least 1. */
export function yardSlotsFor(rawM: number): number {
  return Math.max(1, Math.round(rawM / YARD_SLOT_LENGTH_M));
}

/** The rows of a container yard about `rawM` wide: whole rows, held to minRows..maxRows. */
export function yardRowsFor(
  rawM: number,
  rules: Pick<YardRules, 'minRows' | 'maxRows' | 'nearEdgeM' | 'farEdgeM'>,
): number {
  const rows = Math.round((rawM - rules.nearEdgeM - rules.farEdgeM) / YARD_ROW_WIDTH_M);
  return Math.max(rules.minRows, Math.min(rules.maxRows, rows));
}

/**
 * A container yard's length for a wanted length: whole slots (yardSlotsFor)
 * and the empty buffer at both ends (GDD 4.3.3).
 */
export function snapYardLength(rawM: number, rules: Pick<YardRules, 'endBufferM'>): number {
  return yardLengthM(yardSlotsFor(rawM - 2 * rules.endBufferM), rules);
}

/** A container yard's width for a wanted width: whole rows and the truck lane (yardRowsFor). */
export function snapYardWidth(
  rawM: number,
  rules: Pick<YardRules, 'minRows' | 'maxRows' | 'nearEdgeM' | 'farEdgeM'>,
): number {
  return yardWidthM(yardRowsFor(rawM, rules), rules);
}
