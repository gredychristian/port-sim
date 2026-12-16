// Geometry for building the land polygons from the OSM coastline.
//
// All points here are [x, y] in meters with y pointing NORTH (not z), and
// the map is the square 0..size on both axes. With y north, a ring that
// runs counter-clockwise has a positive area, as in school math.
//
// How OSM draws the coastline: every coastline line has the land on its
// LEFT and the water on its right. An island is a closed ring that runs
// counter-clockwise. A mainland coast is a long line that enters the map
// on one edge and leaves on another.
//
// To turn those lines into land polygons:
// 1. Join coastline pieces that share an end point into longer chains.
// 2. Cut every chain at the map edge. What is left inside is pieces that
//    enter at the edge and leave at the edge, plus whole islands.
// 3. Start at a piece. Where it leaves the map, walk along the map edge
//    counter-clockwise (the inside of the map on the left, like the land)
//    to the next place where a piece enters, follow that piece, and so on,
//    until back at the start. That closes one land polygon.

export type Pt = [number, number];

/** A part of a line that lies inside the map. */
export interface Piece {
  pts: Pt[];
  startOnEdge: boolean; // came in across the map edge
  endOnEdge: boolean; // went out across the map edge
}

/** Signed area. Positive = counter-clockwise (y north). Works with or without a repeated first point. */
export function signedArea(ring: readonly Pt[]): number {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    sum += (xj - xi) * (yj + yi);
  }
  return sum / 2;
}

const keyOf = (p: Pt) => `${p[0].toFixed(3)},${p[1].toFixed(3)}`;
const samePt = (a: Pt, b: Pt) => keyOf(a) === keyOf(b);

/** Joins lines that share end points (end of one = start of the next) into longer chains. */
export function mergeChains(lines: readonly Pt[][]): Pt[][] {
  const chains = lines.filter((l) => l.length >= 2).map((l) => [...l]);
  let changed = true;
  while (changed) {
    changed = false;
    const byStart = new Map<string, number>();
    chains.forEach((c, i) => {
      if (c.length > 0 && !samePt(c[0]!, c[c.length - 1]!)) byStart.set(keyOf(c[0]!), i);
    });
    for (let i = 0; i < chains.length; i++) {
      const c = chains[i]!;
      if (c.length === 0 || samePt(c[0]!, c[c.length - 1]!)) continue;
      const j = byStart.get(keyOf(c[c.length - 1]!));
      if (j === undefined || j === i || chains[j]!.length === 0) continue;
      c.push(...chains[j]!.slice(1));
      chains[j] = [];
      changed = true;
      break; // indexes in byStart are now stale: rebuild
    }
  }
  return chains.filter((c) => c.length > 0);
}

export function isInside(p: Pt, size: number): boolean {
  return p[0] >= 0 && p[0] <= size && p[1] >= 0 && p[1] <= size;
}

/** Puts a point that should be on the map edge exactly on it. */
function snapToEdge(p: Pt, size: number): Pt {
  const x = Math.min(Math.max(p[0], 0), size);
  const y = Math.min(Math.max(p[1], 0), size);
  const d = [y, size - x, size - y, x];
  const edge = d.indexOf(Math.min(...d));
  if (edge === 0) return [x, 0];
  if (edge === 1) return [size, y];
  if (edge === 2) return [x, size];
  return [0, y];
}

/**
 * Liang-Barsky: the part of segment a-b inside the square, as fractions
 * t0..t1 of the way from a to b. null when the segment misses the square.
 */
function clipSegment(a: Pt, b: Pt, size: number): { t0: number; t1: number } | null {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const p = [-dx, dx, -dy, dy];
  const q = [a[0], size - a[0], a[1], size - a[1]];
  let t0 = 0;
  let t1 = 1;
  for (let k = 0; k < 4; k++) {
    const pk = p[k]!;
    const qk = q[k]!;
    if (pk === 0) {
      if (qk < 0) return null; // parallel to this edge and outside it
      continue;
    }
    const r = qk / pk;
    if (pk < 0) {
      if (r > t1) return null;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return null;
      if (r < t1) t1 = r;
    }
  }
  return t1 - t0 > 1e-12 ? { t0, t1 } : null;
}

const lerp = (a: Pt, b: Pt, t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** Cuts a line at the map edge. Returns the parts inside the map. */
export function clipLine(pts: readonly Pt[], size: number): Piece[] {
  const pieces: Piece[] = [];
  let cur: Piece | null = null;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    const r = clipSegment(a, b, size);
    if (!r) {
      if (cur) pieces.push(cur);
      cur = null;
      continue;
    }
    const entered = r.t0 > 0;
    const p0 = entered ? snapToEdge(lerp(a, b, r.t0), size) : a;
    const p1 = r.t1 < 1 ? snapToEdge(lerp(a, b, r.t1), size) : b;
    if (cur && !entered) {
      cur.pts.push(p1);
    } else {
      if (cur) pieces.push(cur);
      cur = { pts: [p0, p1], startOnEdge: entered, endOnEdge: false };
    }
    if (r.t1 < 1) {
      cur.endOnEdge = true;
      pieces.push(cur);
      cur = null;
    }
  }
  if (cur) pieces.push(cur);
  return pieces;
}

/** Position along the map edge, counter-clockwise from the south-west corner (0..4 * size). */
export function edgePos(p: Pt, size: number): number {
  const [x, y] = p;
  const d = [y, size - x, size - y, x];
  const edge = d.indexOf(Math.min(...d));
  if (edge === 0) return x; // south edge, going east
  if (edge === 1) return size + y; // east edge, going north
  if (edge === 2) return 2 * size + (size - x); // north edge, going west
  return 3 * size + (size - y); // west edge, going south
}

export interface LandResult {
  rings: Pt[][]; // land polygons, counter-clockwise, first point not repeated
  warnings: string[];
}

/** Error with the place (in map meters) where the coastline data is broken. */
export class CoastlineGapError extends Error {
  readonly at: Pt;
  constructor(at: Pt) {
    super('Garis pantai terputus di dalam peta.');
    this.at = at;
  }
}

/**
 * Builds the land polygons inside the map from coastline lines
 * (land on the left of each line, see the top of this file).
 */
export function buildLand(lines: readonly Pt[][], size: number): LandResult {
  const warnings: string[] = [];
  const rings: Pt[][] = [];
  const pieces: Piece[] = [];
  let landAroundMap = false;
  const center: Pt = [size / 2, size / 2];

  for (const chain of mergeChains(lines)) {
    const closed = chain.length > 3 && samePt(chain[0]!, chain[chain.length - 1]!);
    if (closed) {
      const ring = chain.slice(0, -1);
      const outsideAt = ring.findIndex((p) => !isInside(p, size));
      if (outsideAt === -1) {
        // A whole ring inside the map: an island, or water enclosed by land.
        if (signedArea(ring) > 0) rings.push(ring);
        else warnings.push('Ada cincin garis pantai berisi air (laguna) di dalam peta: dilewati.');
        continue;
      }
      // Start the ring at a point outside the map, so cutting it gives
      // only pieces that enter and leave across the edge.
      const rotated = [...ring.slice(outsideAt), ...ring.slice(0, outsideAt), ring[outsideAt]!];
      const cut = clipLine(rotated, size);
      if (cut.length === 0 && signedArea(ring) > 0 && pointInRingPt(center, ring)) {
        landAroundMap = true; // a big island that covers the whole map
      }
      pieces.push(...cut);
      continue;
    }
    pieces.push(...clipLine(chain, size));
  }

  for (const piece of pieces) {
    if (!piece.startOnEdge) throw new CoastlineGapError(piece.pts[0]!);
    if (!piece.endOnEdge) throw new CoastlineGapError(piece.pts[piece.pts.length - 1]!);
  }

  if (pieces.length === 0) {
    if (landAroundMap) {
      rings.push([
        [0, 0],
        [size, 0],
        [size, size],
        [0, size],
      ]);
    } else if (rings.length === 0) {
      warnings.push('Tidak ada garis pantai di dalam peta: seluruh peta dianggap laut.');
    }
    return { rings, warnings };
  }

  // Walk around: piece, map edge, next piece, ... (step 3 at the top).
  const perimeter = 4 * size;
  const corners = [0, size, 2 * size, 3 * size];
  const cornerPt = (t: number): Pt =>
    t === 0 ? [0, 0] : t === size ? [size, 0] : t === 2 * size ? [size, size] : [0, size];
  const entry = pieces.map((p) => edgePos(p.pts[0]!, size));
  const used = new Array<boolean>(pieces.length).fill(false);

  for (let start = 0; start < pieces.length; start++) {
    if (used[start]) continue;
    const ring: Pt[] = [];
    let cur = start;
    for (;;) {
      used[cur] = true;
      const piece = pieces[cur]!;
      ring.push(...piece.pts);
      const exitT = edgePos(piece.pts[piece.pts.length - 1]!, size);
      // The next entry counter-clockwise along the edge.
      let next = -1;
      let best = Infinity;
      for (let j = 0; j < pieces.length; j++) {
        const d = (entry[j]! - exitT + perimeter) % perimeter;
        if (d < best) {
          best = d;
          next = j;
        }
      }
      // Map corners passed on the way.
      const passed = corners
        .map((c) => ({ c, d: (c - exitT + perimeter) % perimeter }))
        .filter(({ d }) => d > 0 && d < best)
        .sort((a, b) => a.d - b.d);
      for (const { c } of passed) ring.push(cornerPt(c));
      if (next === start) break;
      if (used[next]) {
        throw new Error('Garis pantai saling bersilangan: data OSM perlu diperiksa.');
      }
      cur = next;
    }
    rings.push(removeRepeats(ring));
  }
  return { rings, warnings };
}

function removeRepeats(ring: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of ring) if (out.length === 0 || !samePt(out[out.length - 1]!, p)) out.push(p);
  while (out.length > 1 && samePt(out[0]!, out[out.length - 1]!)) out.pop();
  return out;
}

/** Point in polygon, even-odd rule. */
export function pointInRingPt(p: Pt, ring: readonly Pt[]): boolean {
  const [x, y] = p;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Cuts a polygon to the map square (Sutherland-Hodgman). Used for pier areas. */
export function clipRing(ring: readonly Pt[], size: number): Pt[] {
  type Edge = { inside: (p: Pt) => boolean; cross: (a: Pt, b: Pt) => Pt };
  const at = (a: Pt, b: Pt, t: number): Pt => lerp(a, b, t);
  const edges: Edge[] = [
    { inside: (p) => p[0] >= 0, cross: (a, b) => at(a, b, (0 - a[0]) / (b[0] - a[0])) },
    { inside: (p) => p[0] <= size, cross: (a, b) => at(a, b, (size - a[0]) / (b[0] - a[0])) },
    { inside: (p) => p[1] >= 0, cross: (a, b) => at(a, b, (0 - a[1]) / (b[1] - a[1])) },
    { inside: (p) => p[1] <= size, cross: (a, b) => at(a, b, (size - a[1]) / (b[1] - a[1])) },
  ];
  let out: Pt[] = removeRepeats([...ring]);
  for (const edge of edges) {
    const input = out;
    out = [];
    for (let i = 0; i < input.length; i++) {
      const cur = input[i]!;
      const prev = input[(i + input.length - 1) % input.length]!;
      if (edge.inside(cur)) {
        if (!edge.inside(prev)) out.push(edge.cross(prev, cur));
        out.push(cur);
      } else if (edge.inside(prev)) {
        out.push(edge.cross(prev, cur));
      }
    }
  }
  return out.length >= 3 ? out : [];
}

/** Ramer-Douglas-Peucker: drops points closer than tolerance to the simplified line. */
export function simplify(pts: readonly Pt[], tolerance: number): Pt[] {
  if (pts.length <= 2) return [...pts];
  const keep = new Array<boolean>(pts.length).fill(false);
  keep[0] = true;
  keep[pts.length - 1] = true;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop()!;
    const [ax, ay] = pts[first]!;
    const [bx, by] = pts[last]!;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let maxD = -1;
    let maxI = -1;
    for (let i = first + 1; i < last; i++) {
      const [px, py] = pts[i]!;
      let d: number;
      if (len2 === 0) {
        d = Math.hypot(px - ax, py - ay);
      } else {
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
        d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
      }
      if (d > maxD) {
        maxD = d;
        maxI = i;
      }
    }
    if (maxD > tolerance) {
      keep[maxI] = true;
      stack.push([first, maxI], [maxI, last]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

/** Simplifies a ring (first point not repeated). */
export function simplifyRing(ring: readonly Pt[], tolerance: number): Pt[] {
  if (ring.length < 4) return [...ring];
  const out = simplify([...ring, ring[0]!], tolerance);
  out.pop();
  return out;
}

export function lineLength(pts: readonly Pt[]): number {
  let sum = 0;
  for (let i = 1; i < pts.length; i++) {
    sum += Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
  }
  return sum;
}
