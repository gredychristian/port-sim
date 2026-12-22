// Drawing roads and placing gates in the design mode (GDD 4.3).
// No React, no DOM, so it is easy to test.
//
// Straight road: click end A, then end B; the next road starts at B,
// until a right click. Curved road: click end A, then the bend point
// (where the two straight lines from the ends would meet), then end B
// (shared/road.ts). Each end snaps (GDD 4.3.4), first to the end of
// another road or a gate within reach, then onto a road under the cursor
// (anywhere along it: the road graph joins them there, a T-junction or a
// crossroads), then onto the outline of a container yard (yard block) or
// quay, then onto a road near the cursor, a trestle, or a city road of
// the map. A free
// end is rounded to whole meters, and the direction of A-B snaps like a
// rectangle's first side (drawRect.ts). A snapped end is used exactly as
// it is, so the two roads really meet. End B on an outline, a trestle, or
// a city road keeps the snapped direction from A (15 degree steps or the
// typed angle; free = any direction): it goes where that straight line
// meets the thing (rayToSnap). An end on a yard or quay outline
// is then pulled back along the road just enough that the road's corners
// stay outside (fitRoadEnds): a road may touch a yard or quay, which joins
// them (shared/roadGraph.ts), but not overlap it.
//
// Gate: one click places it, turned by the gate angle (R turns it by
// 15 degrees). Near the end of a road it snaps onto it: it continues the
// road, its near end on the road's end. It snaps while the cursor is over
// where the snapped gate would stand (or near the road end), because the
// player lines up the gate's edge with the road, not its middle.
import { closestOnSegment } from '../shared/geometry';
import {
  STRAIGHT_BEND_M,
  closestOnPath,
  distanceFromLine,
  endDirections,
  roadPath,
} from '../shared/road';
import { centerLine } from '../shared/roadGraph';
import type {
  GateRules,
  GateShape,
  MapRoad,
  RoadShape,
  StructureShape,
  Vec2,
} from '../shared/types';
import { MIN_SIDE_M, angleOf, normalizeAngle, snapPoint } from './drawRect';

/** Snap reach on screen, in CSS pixels (turned into meters with the zoom). */
export const SNAP_PX = 14;
/** Snap reach never shrinks below this many meters (zoomed in far). */
export const MIN_SNAP_M = 2;

/** An end a road or gate can snap to, and the direction pointing away from its road. */
export interface RoadEnd {
  at: Vec2;
  outward: number; // radians: from the road out past this end
}

/**
 * What a point snapped to: a road or gate end, a yard or quay outline, or
 * a trestle or city road. `lines` are the center line pieces (trestle,
 * city road) or the edges (outline) of the thing it snapped to.
 */
export type RoadSnap = {
  at: Vec2;
  kind: 'end' | 'road' | 'outline' | 'trestle' | 'city';
  lines?: readonly [Vec2, Vec2][];
};

/** A straight piece a road end may snap onto anywhere along it: a trestle. */
export interface SnapLine {
  a: Vec2;
  b: Vec2;
  widthM: number;
}

/** A road's center line (a polyline when curved), which a road end may snap onto anywhere. */
export interface SnapPath {
  path: readonly Vec2[];
  widthM: number;
}

/** More things a road end snaps to: roads, outlines of yard blocks and quays, and trestles. */
export interface MoreSnapTargets {
  roads?: readonly SnapPath[];
  outlines?: readonly (readonly Vec2[])[];
  trestles?: readonly SnapLine[];
}

/** A road end this close to an outline (meters) counts as on it. */
const ON_OUTLINE_M = 0.01;
/** Room left between a road and the yard or quay it touches (meters, below the join tolerance). */
const OUTLINE_GAP_M = 0.1;
/**
 * A road meeting an outline flatter than this (cosine of the angle to its
 * normal, about 75 degrees) is not pulled back: that would move its end far.
 */
const MIN_FIT_COS = 0.26;

/** Snap reach in meters at this zoom (meters per CSS pixel). */
export function snapRadiusM(metersPerPixel: number): number {
  return Math.max(MIN_SNAP_M, SNAP_PX * metersPerPixel);
}

/** The ends of the roads and gates among these shapes. A curved road leaves along its curve. */
export function roadEndsOf(shapes: readonly StructureShape[]): RoadEnd[] {
  const ends: RoadEnd[] = [];
  for (const s of shapes) {
    if (s.type !== 'road' && s.type !== 'gate') continue;
    const [a, b] = centerLine(s);
    const [outA, outB] = endDirections(s);
    ends.push({ at: a, outward: normalizeAngle(outA) });
    ends.push({ at: b, outward: normalizeAngle(outB) });
  }
  return ends;
}

/** Center lines of the roads among these shapes, for snapping onto a road anywhere along it. */
export function roadPathsOf(shapes: readonly StructureShape[]): SnapPath[] {
  return shapes.flatMap((s) =>
    s.type === 'road' ? [{ path: roadPath(s), widthM: s.widthM }] : [],
  );
}

/** The nearest point on a road's center line within radiusM of its edge, or null. */
function nearestOnRoad(
  p: Vec2,
  roads: readonly SnapPath[],
  radiusM: number,
): { at: Vec2; over: number; road: SnapPath } | null {
  let best: { at: Vec2; over: number; road: SnapPath } | null = null;
  for (const road of roads) {
    const c = closestOnPath(p, road.path);
    const over = c.dist - road.widthM / 2; // < 0: over the road
    if (over <= radiusM && (!best || over < best.over)) best = { at: c.point, over, road };
  }
  return best;
}

function roadSnap(found: { at: Vec2; road: SnapPath }): RoadSnap {
  const pts = found.road.path;
  const lines = pts.slice(1).map((q, i): [Vec2, Vec2] => [pts[i]!, q]);
  return { at: found.at, kind: 'road', lines };
}

/** The nearest road end within radiusM of p, or null. */
export function nearestEnd(p: Vec2, ends: readonly RoadEnd[], radiusM: number): RoadEnd | null {
  let best: RoadEnd | null = null;
  let bestDist = radiusM;
  for (const end of ends) {
    const d = Math.hypot(end.at.x - p.x, end.at.z - p.z);
    if (d <= bestDist) {
      bestDist = d;
      best = end;
    }
  }
  return best;
}

/** The point of a polygon's outline nearest to p, its distance, and that edge's unit normal. */
function nearestOnOutline(
  p: Vec2,
  poly: readonly Vec2[],
): { point: Vec2; dist: number; normal: Vec2 } | null {
  let best: { point: Vec2; dist: number; normal: Vec2 } | null = null;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    if (len === 0) continue;
    const c = closestOnSegment(p, a, b);
    if (!best || c.dist < best.dist) {
      best = {
        point: c.point,
        dist: c.dist,
        normal: { x: -(b.z - a.z) / len, z: (b.x - a.x) / len },
      };
    }
  }
  return best;
}

/**
 * Where p snaps to: the nearest road or gate end within radiusM, else the
 * nearest point on a yard or quay outline within radiusM, else the nearest
 * point on a trestle or city road within radiusM of its edge. null = no snap.
 */
export function snapRoadPoint(
  p: Vec2,
  ends: readonly RoadEnd[],
  cityRoads: readonly MapRoad[],
  radiusM: number,
  more: MoreSnapTargets = {},
): RoadSnap | null {
  const end = nearestEnd(p, ends, radiusM);
  if (end) return { at: { ...end.at }, kind: 'end' };

  // A road the cursor is over comes before the outline of a yard or quay it touches.
  const onRoad = nearestOnRoad(p, more.roads ?? [], radiusM);
  if (onRoad && onRoad.over <= 0) return roadSnap(onRoad);

  let onOutline: { at: Vec2; poly: readonly Vec2[] } | null = null;
  let outlineDist = radiusM;
  for (const poly of more.outlines ?? []) {
    const c = nearestOnOutline(p, poly);
    if (c && c.dist <= outlineDist) {
      outlineDist = c.dist;
      onOutline = { at: c.point, poly };
    }
  }
  if (onOutline) {
    const poly = onOutline.poly;
    const lines = poly.map((q, i): [Vec2, Vec2] => [q, poly[(i + 1) % poly.length]!]);
    return { at: onOutline.at, kind: 'outline', lines };
  }
  if (onRoad) return roadSnap(onRoad);

  let onTrestle: { at: Vec2; line: [Vec2, Vec2] } | null = null;
  let trestleOver = Infinity;
  for (const t of more.trestles ?? []) {
    const c = closestOnSegment(p, t.a, t.b);
    const over = c.dist - t.widthM / 2;
    if (over <= radiusM && over < trestleOver) {
      trestleOver = over;
      onTrestle = { at: c.point, line: [t.a, t.b] };
    }
  }
  if (onTrestle) return { at: onTrestle.at, kind: 'trestle', lines: [onTrestle.line] };

  let best: Vec2 | null = null;
  let bestRoad: MapRoad | null = null;
  let bestOver = Infinity; // distance past the city road's edge
  for (const road of cityRoads) {
    const reach = radiusM + road.width / 2;
    for (let k = 0; k + 1 < road.points.length; k++) {
      const [ax, az] = road.points[k]!;
      const [bx, bz] = road.points[k + 1]!;
      // Quick skip: p is nowhere near this segment.
      if (p.x < Math.min(ax, bx) - reach || p.x > Math.max(ax, bx) + reach) continue;
      if (p.z < Math.min(az, bz) - reach || p.z > Math.max(az, bz) + reach) continue;
      const c = closestOnSegment(p, { x: ax, z: az }, { x: bx, z: bz });
      const over = c.dist - road.width / 2;
      if (c.dist <= reach && over < bestOver) {
        bestOver = over;
        best = c.point;
        bestRoad = road;
      }
    }
  }
  if (!best || !bestRoad) return null;
  const pts = bestRoad.points.map(([x, z]) => ({ x, z }));
  const lines = pts.slice(1).map((q, i): [Vec2, Vec2] => [pts[i]!, q]);
  return { at: best, kind: 'city', lines };
}

/**
 * Where the straight line from a in direction `angle` (radians) first
 * meets one of the snap's lines, or null when it misses them all. Used
 * for end B, so a road keeps its snapped direction up to a yard, quay,
 * trestle, or city road.
 */
export function rayToSnap(a: Vec2, angle: number, snap: RoadSnap): Vec2 | null {
  const d = { x: Math.cos(angle), z: -Math.sin(angle) };
  let bestT = Infinity;
  for (const [p, q] of snap.lines ?? []) {
    const e = { x: q.x - p.x, z: q.z - p.z };
    const den = d.x * e.z - d.z * e.x;
    if (Math.abs(den) < 1e-9) continue; // parallel
    const w = { x: p.x - a.x, z: p.z - a.z };
    const t = (w.x * e.z - w.z * e.x) / den; // along the ray
    const u = (w.x * d.z - w.z * d.x) / den; // along the line piece
    if (t > MIN_SIDE_M && u >= 0 && u <= 1 && t < bestT) bestT = t;
  }
  return bestT < Infinity ? { x: a.x + d.x * bestT, z: a.z + d.z * bestT } : null;
}

/**
 * Pulls a road end that lies on a yard or quay outline back along the
 * road, just far enough that the road's flat end no longer reaches into
 * that shape: the near corner stops OUTLINE_GAP_M short of the outline.
 * The road then touches the shape (joined) without overlapping it. Ends
 * not on an outline, and roads meeting it very flat, stay as they are.
 */
export function fitRoadEnds(
  a: Vec2,
  b: Vec2,
  widthM: number,
  outlines: readonly (readonly Vec2[])[],
  bend?: Vec2,
): [Vec2, Vec2] {
  // Each end moves back along the road's direction there: toward the bend on a curve.
  return [fitEnd(a, bend ?? b, widthM, outlines), fitEnd(b, bend ?? a, widthM, outlines)];
}

/** One end of fitRoadEnds: pulled back toward `toward` (the other end, or the bend). */
function fitEnd(
  end: Vec2,
  toward: Vec2,
  widthM: number,
  outlines: readonly (readonly Vec2[])[],
): Vec2 {
  const len = Math.hypot(toward.x - end.x, toward.z - end.z);
  if (len === 0) return end;
  const dir = { x: (toward.x - end.x) / len, z: (toward.z - end.z) / len };
  for (const poly of outlines) {
    const c = nearestOnOutline(end, poly);
    if (!c || c.dist > ON_OUTLINE_M) continue;
    const cos = Math.abs(dir.x * c.normal.x + dir.z * c.normal.z);
    if (cos < MIN_FIT_COS) return end;
    const sin = Math.sqrt(Math.max(0, 1 - cos * cos));
    const back = ((widthM / 2) * sin) / cos + OUTLINE_GAP_M;
    return { x: end.x + dir.x * back, z: end.z + dir.z * back };
  }
  return end;
}

/**
 * A road from a to b: straight, or curved toward the bend point. A bend
 * (almost) on the straight line a-b makes a straight road. null while it
 * is shorter than MIN_SIDE_M.
 */
export function roadFromPoints(
  a: Vec2,
  b: Vec2,
  widthM: number,
  oneWay: boolean,
  bend?: Vec2,
  lanes: 1 | 2 = 1, // 2: four lanes, two each way (two-way roads only)
): RoadShape | null {
  const lengthM = Math.hypot(b.x - a.x, b.z - a.z);
  if (lengthM < MIN_SIDE_M) return null;
  const road: RoadShape = {
    type: 'road',
    center: { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 },
    rotation: normalizeAngle(angleOf(a, b)),
    lengthM,
    widthM,
    oneWay,
  };
  if (bend && distanceFromLine(bend, a, b) >= STRAIGHT_BEND_M) road.bend = { x: bend.x, z: bend.z };
  if (lanes === 2 && !oneWay) road.lanes = 2;
  return road;
}

/**
 * A gate for the cursor at p. Snapped to a road end, it continues that
 * road: its near end on the road end, its center half its length past it.
 * It snaps to the end whose snapped center is nearest to p, when p is
 * within half the gate length + radiusM of that center (so anywhere over
 * the snapped gate, or near the road end). Otherwise the gate is centered
 * on p (whole meters), turned by angle.
 */
export function gateAt(
  p: Vec2,
  angle: number,
  size: GateRules,
  ends: readonly RoadEnd[],
  radiusM: number,
): GateShape {
  const half = size.lengthM / 2;
  let best: Vec2 | null = null;
  let bestRotation = 0;
  let bestDist = half + radiusM;
  for (const end of ends) {
    const center = {
      x: end.at.x + Math.cos(end.outward) * half,
      z: end.at.z - Math.sin(end.outward) * half,
    };
    const d = Math.hypot(center.x - p.x, center.z - p.z);
    if (d <= bestDist) {
      bestDist = d;
      best = center;
      bestRotation = end.outward;
    }
  }
  if (best) {
    return {
      type: 'gate',
      center: best,
      rotation: bestRotation,
      lengthM: size.lengthM,
      widthM: size.widthM,
    };
  }
  return {
    type: 'gate',
    center: snapPoint(p),
    rotation: normalizeAngle(angle),
    lengthM: size.lengthM,
    widthM: size.widthM,
  };
}
