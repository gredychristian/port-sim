// Road center lines, straight or curved (GDD 4.3.4), and polylines in
// general. Pure functions, used by the plan checks, the road graph, the
// vehicles of the sim, the drawing tools of the UI, and the render.
//
// A curved road is a quadratic Bezier curve from end A to end B, pulled
// toward its bend point (RoadShape.bend, the corner point the player
// clicked between A and B). Its rectangle fields stay those of the chord
// A-B (center, rotation, lengthM), so its ends are still found the same
// way (centerLine). Everything else (outline, pieces for the overlap
// check, length) comes from its path: the curve cut into short straight
// pieces, always the same for the same shape.
import { angleToDir, closestOnSegment, rectCorners, segmentCrossing } from './geometry';
import type { RectShape, RoadShape, StructureShape, Vec2 } from './types';

/** A curve is cut into pieces that turn at most this much each (radians, 5 degrees). */
const CURVE_STEP_RAD = (5 * Math.PI) / 180;
/** Fewest and most pieces of a curved road. */
const MIN_CURVE_PIECES = 4;
const MAX_CURVE_PIECES = 36;
/** A bend point closer than this (meters) to the line A-B makes a straight road. */
export const STRAIGHT_BEND_M = 0.5;

/** Ends A and B of a rectangle's center line along its length (direction of rotation). */
export function rectEnds(shape: RectShape): [Vec2, Vec2] {
  const d = angleToDir(shape.rotation);
  const h = shape.lengthM / 2;
  return [
    { x: shape.center.x - d.x * h, z: shape.center.z - d.z * h },
    { x: shape.center.x + d.x * h, z: shape.center.z + d.z * h },
  ];
}

/** Point t (0..1) of the quadratic Bezier curve a -> c -> b. */
function bezier(a: Vec2, c: Vec2, b: Vec2, t: number): Vec2 {
  const u = 1 - t;
  return {
    x: u * u * a.x + 2 * u * t * c.x + t * t * b.x,
    z: u * u * a.z + 2 * u * t * c.z + t * t * b.z,
  };
}

/** Angle between the directions a -> c and c -> b (radians, 0 = straight on). */
function turnOf(a: Vec2, c: Vec2, b: Vec2): number {
  const d1 = Math.atan2(c.z - a.z, c.x - a.x);
  const d2 = Math.atan2(b.z - c.z, b.x - c.x);
  let d = Math.abs(d2 - d1);
  if (d > Math.PI) d = 2 * Math.PI - d;
  return d;
}

/** True for a road with a bend point: a curved road. */
export function isCurved(shape: StructureShape): shape is RoadShape & { bend: Vec2 } {
  return shape.type === 'road' && shape.bend !== undefined;
}

/**
 * The center line of a road (or the long axis of any rectangle) as a
 * polyline from end A to end B: two points when straight, the curve cut
 * into short pieces when curved.
 */
export function roadPath(shape: RectShape & { bend?: Vec2 }): Vec2[] {
  const [a, b] = rectEnds(shape);
  const c = shape.bend;
  if (!c) return [a, b];
  const n = Math.min(
    MAX_CURVE_PIECES,
    Math.max(MIN_CURVE_PIECES, Math.ceil(turnOf(a, c, b) / CURVE_STEP_RAD)),
  );
  const pts: Vec2[] = [a];
  for (let i = 1; i < n; i++) pts.push(bezier(a, c, b, i / n));
  pts.push(b);
  return pts;
}

/** Distance along a polyline at each of its points: cum[0] = 0, last = its length. */
export function cumulative(path: readonly Vec2[]): number[] {
  const cum = [0];
  for (let i = 1; i < path.length; i++) {
    const p = path[i - 1]!;
    const q = path[i]!;
    cum.push(cum[i - 1]! + Math.hypot(q.x - p.x, q.z - p.z));
  }
  return cum;
}

/** Length of a polyline, meters. */
export function pathLength(path: readonly Vec2[]): number {
  return cumulative(path)[path.length - 1] ?? 0;
}

/** Length of a road along its center line (the curve for a curved road), meters. */
export function roadLengthM(shape: RectShape & { bend?: Vec2 }): number {
  return shape.bend ? pathLength(roadPath(shape)) : shape.lengthM;
}

/**
 * The point s meters along a polyline (clamped to its ends) and the unit
 * direction of the piece it is on. cum = cumulative(path).
 */
export function pointAlong(
  path: readonly Vec2[],
  cum: readonly number[],
  s: number,
): { point: Vec2; dir: Vec2 } {
  const last = path.length - 1;
  let i = 0;
  while (i < last - 1 && cum[i + 1]! < s) i++;
  const p = path[i]!;
  const q = path[i + 1] ?? p;
  const len = cum[i + 1]! - cum[i]!;
  const f = len > 0 ? Math.min(1, Math.max(0, (s - cum[i]!) / len)) : 0;
  const dir = len > 0 ? { x: (q.x - p.x) / len, z: (q.z - p.z) / len } : { x: 1, z: 0 };
  return { point: { x: p.x + (q.x - p.x) * f, z: p.z + (q.z - p.z) * f }, dir };
}

/**
 * The point of a polyline nearest to p: t is the fraction of its length
 * (0 = first point, 1 = last), s the meters along it, dist the distance
 * from p, dir the unit direction of that piece.
 */
export function closestOnPath(
  p: Vec2,
  path: readonly Vec2[],
): { t: number; s: number; point: Vec2; dist: number; dir: Vec2 } {
  const cum = cumulative(path);
  const total = cum[cum.length - 1]!;
  let best = { t: 0, s: 0, point: path[0]!, dist: Infinity, dir: { x: 1, z: 0 } };
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i]!;
    const b = path[i + 1]!;
    const c = closestOnSegment(p, a, b);
    if (c.dist < best.dist) {
      const len = cum[i + 1]! - cum[i]!;
      const s = cum[i]! + c.t * len;
      best = {
        t: total > 0 ? s / total : 0,
        s,
        point: c.point,
        dist: c.dist,
        dir: len > 0 ? { x: (b.x - a.x) / len, z: (b.z - a.z) / len } : best.dir,
      };
    }
  }
  return best;
}

/**
 * Where two polylines cross (see segmentCrossing: touching ends do not
 * count), as fractions of each one's length.
 */
export function pathCrossings(
  pa: readonly Vec2[],
  pb: readonly Vec2[],
): { ta: number; tb: number }[] {
  const ca = cumulative(pa);
  const cb = cumulative(pb);
  const la = ca[ca.length - 1]!;
  const lb = cb[cb.length - 1]!;
  const out: { ta: number; tb: number }[] = [];
  for (let i = 0; i + 1 < pa.length; i++) {
    for (let j = 0; j + 1 < pb.length; j++) {
      const c = segmentCrossing(pa[i]!, pa[i + 1]!, pb[j]!, pb[j + 1]!);
      if (!c) continue;
      const sa = ca[i]! + c.ta * (ca[i + 1]! - ca[i]!);
      const sb = cb[j]! + c.tb * (cb[j + 1]! - cb[j]!);
      out.push({ ta: la > 0 ? sa / la : 0, tb: lb > 0 ? sb / lb : 0 });
    }
  }
  return out;
}

/**
 * The convex pieces a polyline of this width covers: one rectangle per
 * straight piece. Used for overlap checks (shared/plan.ts) and for what a
 * road touches (shared/roadGraph.ts).
 */
export function pathPieces(path: readonly Vec2[], widthM: number): Vec2[][] {
  const out: Vec2[][] = [];
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i]!;
    const b = path[i + 1]!;
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    if (len === 0) continue;
    const rotation = Math.atan2(a.z - b.z, b.x - a.x);
    out.push(rectCorners({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 }, rotation, len, widthM));
  }
  return out;
}

/**
 * The outline of a polyline of this width, as one simple polygon: the
 * left edge from start to end, then the right edge back, with mitered
 * corners. Assumes the curve is gentle enough (radius above half the
 * width), which the plan checks make sure of.
 */
export function pathOutline(path: readonly Vec2[], widthM: number): Vec2[] {
  const h = widthM / 2;
  const left: Vec2[] = [];
  const right: Vec2[] = [];
  const dirOf = (i: number): Vec2 => {
    const a = path[i]!;
    const b = path[i + 1]!;
    const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    return { x: (b.x - a.x) / len, z: (b.z - a.z) / len };
  };
  const last = path.length - 1;
  for (let i = 0; i <= last; i++) {
    const d0 = dirOf(Math.max(0, i - 1));
    const d1 = dirOf(Math.min(last - 1, i));
    // Average direction, and the miter length so the edges stay h away.
    let tx = d0.x + d1.x;
    let tz = d0.z + d1.z;
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl;
    tz /= tl;
    const cos = Math.max(0.2, tx * d1.x + tz * d1.z);
    // Left of a direction (x, z) seen from above (north = -z) is (z, -x).
    const n = { x: (tz * h) / cos, z: (-tx * h) / cos };
    const p = path[i]!;
    left.push({ x: p.x + n.x, z: p.z + n.z });
    right.push({ x: p.x - n.x, z: p.z - n.z });
  }
  return [...right, ...left.reverse()];
}

/**
 * Smallest radius of a curved road's center line, meters (Infinity when
 * straight). Checked along the curve: the sharpest point of a quadratic
 * Bezier curve may lie between the pieces of its path.
 */
export function minCurveRadiusM(shape: RectShape & { bend?: Vec2 }): number {
  const c = shape.bend;
  if (!c) return Infinity;
  const [a, b] = rectEnds(shape);
  // P'(t) = 2((1 - t)(c - a) + t(b - c)), P'' = 2(b - 2c + a).
  const ddx = 2 * (b.x - 2 * c.x + a.x);
  const ddz = 2 * (b.z - 2 * c.z + a.z);
  let min = Infinity;
  const STEPS = 64;
  for (let i = 0; i <= STEPS; i++) {
    const t = i / STEPS;
    const dx = 2 * ((1 - t) * (c.x - a.x) + t * (b.x - c.x));
    const dz = 2 * ((1 - t) * (c.z - a.z) + t * (b.z - c.z));
    const speed = Math.hypot(dx, dz);
    const crossV = Math.abs(dx * ddz - dz * ddx);
    if (speed === 0) return 0;
    if (crossV === 0) continue;
    min = Math.min(min, (speed * speed * speed) / crossV);
  }
  return min;
}

/** Distance of point p from the line through a and b (not just the segment), meters. */
export function distanceFromLine(p: Vec2, a: Vec2, b: Vec2): number {
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  if (len === 0) return Math.hypot(p.x - a.x, p.z - a.z);
  return Math.abs((p.x - a.x) * (b.z - a.z) - (p.z - a.z) * (b.x - a.x)) / len;
}

/**
 * The outward directions (radians) at the ends of a road, gate, or other
 * rectangle: from the road out past end A, and out past end B. A curved
 * road leaves its ends along its tangent there (toward or away from the bend).
 */
export function endDirections(shape: RectShape & { bend?: Vec2 }): [number, number] {
  const [a, b] = rectEnds(shape);
  const c = shape.bend;
  if (!c) return [shape.rotation + Math.PI, shape.rotation];
  const angle = (from: Vec2, to: Vec2) => Math.atan2(from.z - to.z, to.x - from.x);
  return [angle(c, a), angle(c, b)];
}
