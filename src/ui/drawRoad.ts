// Drawing straight roads and placing gates in the design mode (GDD 4.3).
// No React, no DOM, so it is easy to test.
//
// Road: click end A, then end B; the next road starts at B, until a right
// click. Each end snaps (GDD 4.3.4), first to the end of another road or
// a gate within reach, then onto a city road of the map. A free end is
// rounded to whole meters, and the direction of A-B snaps like a
// rectangle's first side (drawRect.ts). A snapped end is used exactly as
// it is, so the two roads really meet.
//
// Gate: one click places it, turned by the gate angle (R turns it by
// 15 degrees). Near the end of a road it snaps onto it: it continues the
// road, its near end on the road's end.
import { closestOnSegment } from '../shared/geometry';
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

/** What a point snapped to. */
export type RoadSnap = { at: Vec2; kind: 'end' | 'city' };

/** Snap reach in meters at this zoom (meters per CSS pixel). */
export function snapRadiusM(metersPerPixel: number): number {
  return Math.max(MIN_SNAP_M, SNAP_PX * metersPerPixel);
}

/** The ends of the roads and gates among these shapes. */
export function roadEndsOf(shapes: readonly StructureShape[]): RoadEnd[] {
  const ends: RoadEnd[] = [];
  for (const s of shapes) {
    if (s.type !== 'road' && s.type !== 'gate') continue;
    const [a, b] = centerLine(s);
    ends.push({ at: a, outward: normalizeAngle(s.rotation + Math.PI) });
    ends.push({ at: b, outward: normalizeAngle(s.rotation) });
  }
  return ends;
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

/**
 * Where p snaps to: the nearest road or gate end within radiusM, else the
 * nearest point on a city road within radiusM of its edge. null = no snap.
 */
export function snapRoadPoint(
  p: Vec2,
  ends: readonly RoadEnd[],
  cityRoads: readonly MapRoad[],
  radiusM: number,
): RoadSnap | null {
  const end = nearestEnd(p, ends, radiusM);
  if (end) return { at: { ...end.at }, kind: 'end' };
  let best: Vec2 | null = null;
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
      }
    }
  }
  return best ? { at: best, kind: 'city' } : null;
}

/** A straight road from a to b. null while it is shorter than MIN_SIDE_M. */
export function roadFromPoints(
  a: Vec2,
  b: Vec2,
  widthM: number,
  oneWay: boolean,
): RoadShape | null {
  const lengthM = Math.hypot(b.x - a.x, b.z - a.z);
  if (lengthM < MIN_SIDE_M) return null;
  return {
    type: 'road',
    center: { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 },
    rotation: normalizeAngle(angleOf(a, b)),
    lengthM,
    widthM,
    oneWay,
  };
}

/**
 * A gate for the cursor at p: on a road end within radiusM it continues
 * that road; otherwise centered on p (whole meters), turned by angle.
 */
export function gateAt(
  p: Vec2,
  angle: number,
  size: GateRules,
  ends: readonly RoadEnd[],
  radiusM: number,
): GateShape {
  const end = nearestEnd(p, ends, radiusM);
  if (end) {
    const half = size.lengthM / 2;
    return {
      type: 'gate',
      center: {
        x: end.at.x + Math.cos(end.outward) * half,
        z: end.at.z - Math.sin(end.outward) * half,
      },
      rotation: end.outward,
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
