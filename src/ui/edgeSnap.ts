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

/** Lines closer to parallel than this (sine of the angle, about 10 degrees) do not make a corner. */
const CORNER_MIN_SIN = 0.17;

/** A side's line near a point: where the point lies on it, and the guide along it. */
interface LineHit {
  seg: SnapSegment;
  dir: Vec2; // unit, a to b
  gap: number; // distance of the point from the line
}

function lineHits(p: Vec2, segments: readonly SnapSegment[], radiusM: number): LineHit[] {
  const out: LineHit[] = [];
  for (const seg of segments) {
    const dx = seg.b.x - seg.a.x;
    const dz = seg.b.z - seg.a.z;
    const len = Math.hypot(dx, dz);
    if (len < 1e-6) continue;
    const dir = { x: dx / len, z: dz / len };
    const t = (p.x - seg.a.x) * dir.x + (p.z - seg.a.z) * dir.z;
    if (t < -MAX_GAP_ALONG_M || t > len + MAX_GAP_ALONG_M) continue;
    const gap = Math.abs((p.x - seg.a.x) * -dir.z + (p.z - seg.a.z) * dir.x);
    if (gap <= radiusM) out.push({ seg, dir, gap });
  }
  return out.sort((x, y) => x.gap - y.gap);
}

/** Point p moved onto the line of hit (at right angles). */
function onLine(p: Vec2, hit: LineHit): Vec2 {
  const t = (p.x - hit.seg.a.x) * hit.dir.x + (p.z - hit.seg.a.z) * hit.dir.z;
  return { x: hit.seg.a.x + hit.dir.x * t, z: hit.seg.a.z + hit.dir.z * t };
}

/** Where two lines cross; null when (nearly) parallel. */
function crossing(h1: LineHit, h2: LineHit): Vec2 | null {
  const den = h1.dir.x * h2.dir.z - h1.dir.z * h2.dir.x;
  if (Math.abs(den) < CORNER_MIN_SIN) return null;
  const wx = h2.seg.a.x - h1.seg.a.x;
  const wz = h2.seg.a.z - h1.seg.a.z;
  const t = (wx * h2.dir.z - wz * h2.dir.x) / den;
  return { x: h1.seg.a.x + h1.dir.x * t, z: h1.seg.a.z + h1.dir.z * t };
}

/** The dashed guide along hit's line, from the far end of its side to `at`. */
function guideTo(hit: LineHit, at: Vec2): [Vec2, Vec2] {
  const { a, b } = hit.seg;
  const da = Math.hypot(at.x - a.x, at.z - a.z);
  const db = Math.hypot(at.x - b.x, at.z - b.z);
  return [da >= db ? a : b, at];
}

/**
 * A free point (the first corner of a rectangle, before any side exists)
 * lined up with what is there: moved onto the line of the nearest side
 * within radiusM, or onto the corner where two such lines cross (lined up
 * both ways). Not snapped: p as given, no guides.
 */
export function snapPointToEdges(
  p: Vec2,
  segments: readonly SnapSegment[],
  radiusM: number,
): { at: Vec2; guides: [Vec2, Vec2][] } {
  const hits = lineHits(p, segments, radiusM);
  const first = hits[0];
  if (!first) return { at: p, guides: [] };
  for (const second of hits.slice(1)) {
    const corner = crossing(first, second);
    if (corner && Math.hypot(corner.x - p.x, corner.z - p.z) <= radiusM * Math.SQRT2) {
      return { at: corner, guides: [guideTo(first, corner), guideTo(second, corner)] };
    }
  }
  const at = onLine(p, first);
  return { at, guides: [guideTo(first, at)] };
}
