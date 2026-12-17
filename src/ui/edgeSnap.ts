// Lining up a side of a rectangle with the sides of what is already there
// (GDD 4.3.6): while a quay or container yard is drawn or resized, the
// side that moves snaps onto the line of a parallel side nearby (another
// yard, a quay, a road edge, a gate), and the design view shows that line
// as a dashed guide. No React, no DOM, so it is easy to test.
//
// The moving side is described from a fixed point `origin`: it runs in
// direction `dir`, and lies `offset` meters from origin along `normal`
// (a unit vector across dir). Its ends are `span` meters along dir from
// origin. Parallel sides of other shapes are candidates: their own offset
// along normal is where the side would line up with them.
import type { Vec2 } from '../shared/types';

/** A straight side of something already there or planned. */
export interface SnapSegment {
  a: Vec2;
  b: Vec2;
}

/** Sides closer to parallel than this (sine of the angle, about half a degree) line up. */
const PARALLEL_SIN = 0.009;
/** Sides farther than this along dir from the moving side (meters) are not lined up with. */
const MAX_GAP_ALONG_M = 400;

/** The sides of these polygons (closed outlines). */
export function segmentsOf(polys: readonly (readonly Vec2[])[]): SnapSegment[] {
  const out: SnapSegment[] = [];
  for (const poly of polys) {
    for (let i = 0; i < poly.length; i++) {
      out.push({ a: poly[i]!, b: poly[(i + 1) % poly.length]! });
    }
  }
  return out;
}

/** Where the moving side ends up: its offset, and the dashed guide line when it snapped. */
export interface EdgeSnap {
  offset: number;
  guide: [Vec2, Vec2] | null;
}

/**
 * Snaps the moving side to the nearest parallel side within radiusM (of
 * its offset). Not snapped: offset as given, no guide. The guide runs
 * along the line it snapped to, from the far end of that side to the far
 * end of the moving side, so the player sees what lines up.
 */
export function snapEdgeOffset(
  origin: Vec2,
  dir: Vec2,
  normal: Vec2,
  offset: number,
  span: readonly [number, number],
  segments: readonly SnapSegment[],
  radiusM: number,
): EdgeSnap {
  const along = (p: Vec2) => (p.x - origin.x) * dir.x + (p.z - origin.z) * dir.z;
  const across = (p: Vec2) => (p.x - origin.x) * normal.x + (p.z - origin.z) * normal.z;
  let best: { offset: number; lo: number; hi: number; gap: number } | null = null;
  for (const seg of segments) {
    const dx = seg.b.x - seg.a.x;
    const dz = seg.b.z - seg.a.z;
    const len = Math.hypot(dx, dz);
    if (len < 1e-6) continue;
    if (Math.abs((dx * dir.z - dz * dir.x) / len) > PARALLEL_SIN) continue;
    const o = (across(seg.a) + across(seg.b)) / 2;
    const gap = Math.abs(o - offset);
    if (gap > radiusM) continue;
    const ta = along(seg.a);
    const tb = along(seg.b);
    const lo = Math.min(ta, tb);
    const hi = Math.max(ta, tb);
    // Too far along the side's direction: lining up with it would surprise.
    if (lo - span[1] > MAX_GAP_ALONG_M || span[0] - hi > MAX_GAP_ALONG_M) continue;
    if (!best || gap < best.gap) best = { offset: o, lo, hi, gap };
  }
  if (!best) return { offset, guide: null };
  const from = Math.min(best.lo, span[0]);
  const to = Math.max(best.hi, span[1]);
  const at = (t: number): Vec2 => ({
    x: origin.x + dir.x * t + normal.x * best!.offset,
    z: origin.z + dir.z * t + normal.z * best!.offset,
  });
  return { offset: best.offset, guide: [at(from), at(to)] };
}
