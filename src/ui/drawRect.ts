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
// The direction of A-B snaps to 15 degree steps, or is locked to an angle
// the player types in (AngleSnap).
import type { RectShape, Vec2 } from '../shared/types';

export const SNAP_M = 1;
export const SNAP_ANGLE = Math.PI / 12; // 15 degrees
/** Shorter sides than this are not drawn. */
export const MIN_SIDE_M = 1;

/** How the direction of side A-B snaps: 15 degree steps, or one fixed angle (radians). */
export type AngleSnap = { kind: 'step' } | { kind: 'fixed'; angle: number };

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

/**
 * The end point B for a cursor at p: the length is whole meters; the
 * direction is a multiple of 15 degrees, or the fixed angle (either way
 * along it, whichever side of A the cursor is on).
 */
export function snapEnd(a: Vec2, p: Vec2, snap: AngleSnap): Vec2 {
  let angle: number;
  let len: number;
  if (snap.kind === 'fixed') {
    angle = snap.angle;
    // Signed distance of the cursor along the fixed direction.
    len = roundM((p.x - a.x) * Math.cos(angle) - (p.z - a.z) * Math.sin(angle));
  } else {
    angle = Math.round(angleOf(a, p) / SNAP_ANGLE) * SNAP_ANGLE;
    len = roundM(Math.hypot(p.x - a.x, p.z - a.z));
  }
  return { x: a.x + Math.cos(angle) * len, z: a.z - Math.sin(angle) * len };
}

/**
 * The rectangle with side A-B as its right side and its width set by the
 * cursor: the cursor's distance from line A-B, whole meters. null while a
 * side is shorter than MIN_SIDE_M.
 */
export function rectFromPoints(a: Vec2, b: Vec2, cursor: Vec2): RectShape | null {
  const lengthM = roundM(Math.hypot(b.x - a.x, b.z - a.z));
  if (lengthM < MIN_SIDE_M) return null;
  const direction = angleOf(a, b);
  // Left of the direction a -> b (direction + 90 degrees).
  const left = { x: -Math.sin(direction), z: -Math.cos(direction) };
  const side = (cursor.x - a.x) * left.x + (cursor.z - a.z) * left.z;
  const widthM = roundM(Math.abs(side));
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
