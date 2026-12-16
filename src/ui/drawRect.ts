// Drawing a rotated rectangle with three clicks (no React, no DOM, so it
// is easy to test):
//   1. click the start of one long side (A),
//   2. click its end (B): this sets the length and the direction,
//   3. move the cursor to either side and click: this sets the width.
// For a quay, A-B is usually drawn along the water; the berthing front is
// found from the water depth anyway (shared/berth.ts), so either side works.
//
// Snapping (GDD 4.3.6, can be turned off): points and sizes to whole
// meters, the direction to 15 degree steps.
import type { RectShape, Vec2 } from '../shared/types';

export const SNAP_M = 1;
export const SNAP_ANGLE = Math.PI / 12; // 15 degrees
/** Shorter sides than this are not drawn. */
export const MIN_SIDE_M = 1;

/** A clicked ground point, snapped to whole meters when snap is on. */
export function snapPoint(p: Vec2, snap: boolean): Vec2 {
  if (!snap) return { x: p.x, z: p.z };
  return { x: Math.round(p.x / SNAP_M) * SNAP_M, z: Math.round(p.z / SNAP_M) * SNAP_M };
}

/** Direction of a -> b as a game angle (0 = east, counter-clockwise seen from above). */
export function angleOf(a: Vec2, b: Vec2): number {
  return Math.atan2(a.z - b.z, b.x - a.x); // north is -z
}

/**
 * The end point B for a cursor at p: with snap on, the length is whole
 * meters and the direction a multiple of 15 degrees.
 */
export function snapEnd(a: Vec2, p: Vec2, snap: boolean): Vec2 {
  if (!snap) return { x: p.x, z: p.z };
  const len = Math.round(Math.hypot(p.x - a.x, p.z - a.z) / SNAP_M) * SNAP_M;
  const angle = Math.round(angleOf(a, p) / SNAP_ANGLE) * SNAP_ANGLE;
  return { x: a.x + Math.cos(angle) * len, z: a.z - Math.sin(angle) * len };
}

/**
 * The rectangle with side A-B and its width set by the cursor: the cursor's
 * distance from line A-B, on the cursor's side. null while a side is
 * shorter than MIN_SIDE_M.
 */
export function rectFromPoints(a: Vec2, b: Vec2, cursor: Vec2, snap: boolean): RectShape | null {
  const lengthM = Math.hypot(b.x - a.x, b.z - a.z);
  if (lengthM < MIN_SIDE_M) return null;
  const rotation = angleOf(a, b);
  // Left of the direction a -> b (rotation + 90 degrees).
  const left = { x: -Math.sin(rotation), z: -Math.cos(rotation) };
  const side = (cursor.x - a.x) * left.x + (cursor.z - a.z) * left.z;
  let widthM = Math.abs(side);
  if (snap) widthM = Math.round(widthM / SNAP_M) * SNAP_M;
  if (widthM < MIN_SIDE_M) return null;
  const sign = side < 0 ? -1 : 1;
  return {
    center: {
      x: (a.x + b.x) / 2 + left.x * sign * (widthM / 2),
      z: (a.z + b.z) / 2 + left.z * sign * (widthM / 2),
    },
    rotation,
    lengthM: snap ? Math.round(lengthM / SNAP_M) * SNAP_M : lengthM,
    widthM,
  };
}
