// Polygon and overlap checks, used by sim (validation) and the main thread
// (build preview, picking in the design mode).
import type { ContainerSize, Vec2, YardBlock } from './types';

/** Side of the square play area in meters (docs/architecture.md section 7). */
export const MAP_SIZE_M = 15000;

/**
 * Play area in world coordinates. (0, 0) is the south-west corner,
 * x goes east (0..15000), z goes south, so the area is z -15000..0.
 */
export const MAP_BOUNDS = { minX: 0, maxX: MAP_SIZE_M, minZ: -MAP_SIZE_M, maxZ: 0 } as const;

// ISO container outside sizes in meters (a fixed standard, not a game rule).
export const CONTAINER_LENGTH_M: Record<ContainerSize, number> = { 20: 6.058, 40: 12.192 };
export const CONTAINER_WIDTH_M = 2.438;
export const CONTAINER_HEIGHT_M = 2.59;
export const HIGH_CUBE_HEIGHT_M = 2.9;

/** A container's own height: high cube (only ever a 40 ft one, GDD 3.1) or standard. */
export function containerHeightM(c: { highCube: boolean }): number {
  return c.highCube ? HIGH_CUBE_HEIGHT_M : CONTAINER_HEIGHT_M;
}

/**
 * Height of a stack of containers (meters above its ground), each at its
 * own height, so a high cube lifts the ones above it (yard stacks, sim and
 * render alike).
 */
export function stackHeightM(list: readonly { highCube: boolean }[]): number {
  let h = 0;
  for (const c of list) h += containerHeightM(c);
  return h;
}

/**
 * Unit vector for an angle. 0 = east (+x), counter-clockwise seen from
 * above, so 90 degrees = north (-z).
 */
export function angleToDir(angle: number): Vec2 {
  return { x: Math.cos(angle), z: -Math.sin(angle) };
}

// ---- Polygons (build checks in the sim, build preview on the main thread) ----

/**
 * Corners of a rectangle, in order around it. lengthM runs in the
 * direction of rotation, widthM 90 degrees to the left of that.
 */
export function rectCorners(
  center: Vec2,
  rotation: number,
  lengthM: number,
  widthM: number,
): Vec2[] {
  const a = angleToDir(rotation);
  const b = angleToDir(rotation + Math.PI / 2);
  const hl = lengthM / 2;
  const hw = widthM / 2;
  const at = (sa: number, sb: number): Vec2 => ({
    x: center.x + a.x * hl * sa + b.x * hw * sb,
    z: center.z + a.z * hl * sa + b.z * hw * sb,
  });
  return [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)];
}

/** True when every point is inside the play area (MAP_BOUNDS), edges included. */
export function isInsideMap(points: readonly Vec2[]): boolean {
  return points.every(
    (p) =>
      p.x >= MAP_BOUNDS.minX &&
      p.x <= MAP_BOUNDS.maxX &&
      p.z >= MAP_BOUNDS.minZ &&
      p.z <= MAP_BOUNDS.maxZ,
  );
}

/** Point in polygon (even-odd rule). The polygon may go around either way. */
export function pointInPolygon(p: Vec2, poly: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.z > p.z !== b.z > p.z && p.x < ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

/** Overlap smaller than this (meters) does not count: objects may touch. */
const TOUCH_EPS_M = 1e-6;

/**
 * True when two convex polygons overlap with a real area. Polygons that
 * only touch along an edge or at a corner do not overlap.
 * Separating axis test: if some edge direction has a gap between the two
 * shadows (projections), they do not overlap.
 */
export function convexPolygonsOverlap(a: readonly Vec2[], b: readonly Vec2[]): boolean {
  return convexGap(a, b) < -TOUCH_EPS_M;
}

/**
 * True when two convex polygons overlap or come within tolM meters of each
 * other (for "is this joined to that", where an exact touch is hard to draw).
 */
export function convexPolygonsTouch(a: readonly Vec2[], b: readonly Vec2[], tolM: number): boolean {
  return convexGap(a, b) <= tolM;
}

/**
 * Widest gap between the two shadows (projections) over every edge
 * direction: > 0 = apart by at least that much, < 0 = overlapping.
 * Separating axis test for convex polygons.
 */
function convexGap(a: readonly Vec2[], b: readonly Vec2[]): number {
  let gap = -Infinity;
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i]!;
      const q = poly[(i + 1) % poly.length]!;
      // Normal of edge p -> q, scaled to length 1 so the gap is in meters.
      const len = Math.hypot(q.x - p.x, q.z - p.z);
      if (len === 0) continue;
      const nx = -(q.z - p.z) / len;
      const nz = (q.x - p.x) / len;
      const sa = project(a, nx, nz);
      const sb = project(b, nx, nz);
      gap = Math.max(gap, sb.min - sa.max, sa.min - sb.max);
    }
  }
  return gap;
}

function project(poly: readonly Vec2[], nx: number, nz: number): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (const p of poly) {
    const d = p.x * nx + p.z * nz;
    if (d < min) min = d;
    if (d > max) max = d;
  }
  return { min, max };
}

/**
 * True when segment a1-a2 and segment b1-b2 cross each other at one point
 * inside both. Segments that only touch at an end, or lie on one line, do
 * not count.
 */
export function segmentsCross(a1: Vec2, a2: Vec2, b1: Vec2, b2: Vec2): boolean {
  const d1 = cross(b1, b2, a1);
  const d2 = cross(b1, b2, a2);
  const d3 = cross(a1, a2, b1);
  const d4 = cross(a1, a2, b2);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/**
 * Where segment a1-a2 crosses segment b1-b2 (see segmentsCross), as the
 * fraction along each: the point is a1 + ta * (a2 - a1). null when they
 * do not cross.
 */
export function segmentCrossing(
  a1: Vec2,
  a2: Vec2,
  b1: Vec2,
  b2: Vec2,
): { ta: number; tb: number } | null {
  if (!segmentsCross(a1, a2, b1, b2)) return null;
  const rx = a2.x - a1.x;
  const rz = a2.z - a1.z;
  const sx = b2.x - b1.x;
  const sz = b2.z - b1.z;
  const denom = rx * sz - rz * sx;
  const qx = b1.x - a1.x;
  const qz = b1.z - a1.z;
  return { ta: (qx * sz - qz * sx) / denom, tb: (qx * rz - qz * rx) / denom };
}

/**
 * The point of segment a-b closest to p: t is the fraction along it
 * (0 = a, 1 = b), dist the distance from p in meters.
 */
export function closestOnSegment(
  p: Vec2,
  a: Vec2,
  b: Vec2,
): { t: number; point: Vec2; dist: number } {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const len2 = dx * dx + dz * dz;
  const raw = len2 === 0 ? 0 : ((p.x - a.x) * dx + (p.z - a.z) * dz) / len2;
  const t = Math.min(1, Math.max(0, raw));
  const point = { x: a.x + dx * t, z: a.z + dz * t };
  return { t, point, dist: Math.hypot(p.x - point.x, p.z - point.z) };
}

/**
 * Shortest distance between segment a1-a2 and segment b1-b2, and the
 * fraction along a1-a2 where it is (ta). 0 when they cross.
 */
export function segmentDistance(
  a1: Vec2,
  a2: Vec2,
  b1: Vec2,
  b2: Vec2,
): { dist: number; ta: number } {
  const crossing = segmentCrossing(a1, a2, b1, b2);
  if (crossing) return { dist: 0, ta: crossing.ta };
  const fromA1 = closestOnSegment(a1, b1, b2);
  const fromA2 = closestOnSegment(a2, b1, b2);
  const fromB1 = closestOnSegment(b1, a1, a2);
  const fromB2 = closestOnSegment(b2, a1, a2);
  let best = { dist: fromA1.dist, ta: 0 };
  if (fromA2.dist < best.dist) best = { dist: fromA2.dist, ta: 1 };
  if (fromB1.dist < best.dist) best = { dist: fromB1.dist, ta: fromB1.t };
  if (fromB2.dist < best.dist) best = { dist: fromB2.dist, ta: fromB2.t };
  return best;
}

/** Which side of line o -> p the point q is on (sign of the 2D cross product). */
function cross(o: Vec2, p: Vec2, q: Vec2): number {
  return (p.x - o.x) * (q.z - o.z) - (p.z - o.z) * (q.x - o.x);
}

// ---- Yard slots (GDD 4.3, docs/architecture.md section 9.3) ----
// A row runs along the block (the long side of the containers). A slot
// lane is one line across the block: the same slot in every row. Each lane
// holds one size only, a 20 ft lane or a 40 ft lane (YardBlock.slotSizes),
// in every row and tier. The slot grid is fixed and the same for every
// lane: slot length = 2 x 20 ft + a 40 cm gap, 40 cm between slots (pitch
// about 12.92 m along), 2.84 m between rows. One slot is two bays starting
// at an even bay (0-1, 2-3, ...). A slot in a 20 ft lane holds two 20 ft
// containers; a slot in a 40 ft lane holds one 40 ft container, centered in
// the slot. Stacks never shift because of a different container length.

/** Gap between neighbouring containers in the yard, in meters. */
export const YARD_GAP_M = 0.4;
/** Bays (20 ft each) in one yard slot. */
export const BAYS_PER_SLOT = 2;
/**
 * Slot pitch along the bays: two 20 ft containers, the gap between them,
 * and half a gap on each end (one gap to the next slot). About 12.92 m.
 */
export const YARD_SLOT_LENGTH_M = 2 * CONTAINER_LENGTH_M[20] + 2 * YARD_GAP_M;
/** Row pitch across the block: one container width plus one gap. About 2.84 m. */
export const YARD_ROW_WIDTH_M = CONTAINER_WIDTH_M + YARD_GAP_M;

/** Index of the slot that holds this bay. */
export function yardSlotOf(bay: number): number {
  return Math.floor(bay / BAYS_PER_SLOT);
}

/** Middle of a slot along the bays, in meters from the block origin. Same for every row. */
export function yardSlotMidAlong(slot: number): number {
  return (slot + 0.5) * YARD_SLOT_LENGTH_M;
}

/**
 * True if a container of this size may stand at this bay and row: the row
 * exists, the bay is valid for the size (isYardBayValid), and the slot lane
 * of that bay holds this size.
 */
export function isYardPlacementValid(
  block: Pick<YardBlock, 'bays' | 'rows' | 'slotSizes'>,
  bay: number,
  row: number,
  size: ContainerSize,
): boolean {
  if (!Number.isInteger(row) || row < 0 || row >= block.rows) return false;
  if (!isYardBayValid(bay, size, block.bays)) return false;
  return block.slotSizes[yardSlotOf(bay)] === size;
}

/**
 * True if a container of this size may start at this bay of a block with
 * `bays` bays: a 40 ft container needs an even bay (a whole slot), and the
 * container must stay inside the block.
 */
export function isYardBayValid(bay: number, size: ContainerSize, bays: number): boolean {
  if (!Number.isInteger(bay) || bay < 0) return false;
  if (size === 40) return bay % BAYS_PER_SLOT === 0 && bay + 1 < bays;
  return bay < bays;
}

/** Outer size of a yard block in meters, from its bay and row counts. */
export function yardBlockSizeM(block: Pick<YardBlock, 'bays' | 'rows'>): {
  lengthM: number;
  widthM: number;
} {
  return {
    lengthM: Math.ceil(block.bays / BAYS_PER_SLOT) * YARD_SLOT_LENGTH_M,
    widthM: block.rows * YARD_ROW_WIDTH_M,
  };
}

/**
 * Where a container sits along the bays, in meters from the block origin.
 * A 40 ft container is centered in its slot. A 20 ft container sits in the
 * first half (even bay) or second half (odd bay) of the slot. Assumes the
 * bay is valid for the size (see isYardBayValid).
 */
export function yardAlongSpan(bay: number, size: ContainerSize): { start: number; end: number } {
  const slotStart = yardSlotOf(bay) * YARD_SLOT_LENGTH_M;
  if (size === 40) {
    const start = yardSlotMidAlong(yardSlotOf(bay)) - CONTAINER_LENGTH_M[40] / 2;
    return { start, end: start + CONTAINER_LENGTH_M[40] };
  }
  const len = CONTAINER_LENGTH_M[20];
  const half = bay % BAYS_PER_SLOT;
  const start = slotStart + YARD_GAP_M / 2 + half * (len + YARD_GAP_M);
  return { start, end: start + len };
}

/** Where a row sits across the block, in meters from the block origin. */
export function yardAcrossSpan(row: number): { start: number; end: number } {
  const start = row * YARD_ROW_WIDTH_M + YARD_GAP_M / 2;
  return { start, end: start + CONTAINER_WIDTH_M };
}

/** Ground position of the middle of a container in a yard block. */
export function yardSlotCenter(
  block: YardBlock,
  bay: number,
  row: number,
  size: ContainerSize,
): Vec2 {
  const along = angleToDir(block.rotation);
  const across = angleToDir(block.rotation + Math.PI / 2);
  const s = yardAlongSpan(bay, size);
  const r = yardAcrossSpan(row);
  const a = (s.start + s.end) / 2;
  const b = (r.start + r.end) / 2;
  return {
    x: block.origin.x + along.x * a + across.x * b,
    z: block.origin.z + along.z * a + across.z * b,
  };
}
