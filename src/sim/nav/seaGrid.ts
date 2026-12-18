// The sea grid: where ships may sail, and their routes (GDD 3.6,
// docs/architecture.md "Jalur kapal (grid laut)").
//
// The grid has twice the terrain's resolution (about 29 m between
// points). A point is blocked when it is land (terrain height 0 m or
// more) or lies on a quay or trestle (ships do not sail through them).
// A distance transform gives every point its distance to the nearest
// blocked point; clearM is that distance minus a bound on the error of
// the grid, so it is never more than the real distance from any spot
// near the point (within half a cell) to land or a quay:
//   on the bilinear terrain, land in a cell needs a land corner; so a spot
//   within half a diagonal of the point is at least (distance - 1.5
//   diagonals) from any land.
// A ship of beam B may sail at a point when clearM >= B / 2 + the margin
// (rules.json sea.marginM): its hull never reaches land.
//
// Routes: A* over the points (8 directions, no cutting corners), from and
// to the nearest points reachable from the map edge (flood fill); then
// the corners are cut where a straight line stays clear (string
// pulling), and smoothed once. Every final segment is checked again. The
// first and last legs may leave the grid (to a berth, from a quay) for at
// most sea.linkMaxM, over water wide enough for the hull.
import { pointInPolygon } from '../../shared/geometry';
import { distanceTransform } from '../../shared/terrain/distance';
import { cellSizeM, isLand, type Heightmap } from '../../shared/terrain/heightmap';
import type { Vec2 } from '../../shared/types';

export interface SeaGrid {
  terrain: Heightmap;
  size: number; // points per side
  cellM: number;
  extentM: number;
  blocked: Uint8Array; // 1 = land, or on a quay or trestle
  clearM: Float32Array; // safe distance to anything blocked (0 when blocked)
  obstacles: Vec2[][]; // quay and trestle footprints
  /** Points reachable from the map edge, per needed clearance (filled on demand). */
  reach: Map<number, Uint8Array>;
}

/** Points per terrain cell, along each side. */
const REFINE = 2;
const DIAGONAL = Math.SQRT2;
/** Ships keep away from the coast when they can: an extra cost below this clearance. */
const COMFORT_M = 300;
const SAMPLE_M = 8; // spacing of the checks along a straight leg

export function buildSeaGrid(terrain: Heightmap, obstacles: Vec2[][]): SeaGrid {
  const size = (terrain.size - 1) * REFINE + 1;
  const cellM = cellSizeM(terrain) / REFINE;
  const extentM = terrain.extentM;
  const blocked = new Uint8Array(size * size);
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (isLand(terrain, c * cellM, -extentM + r * cellM)) blocked[r * size + c] = 1;
    }
  }
  // A quay or trestle blocks every point within half a diagonal of it, so
  // any spot on it has a blocked point within half a diagonal.
  const reachM = (cellM * DIAGONAL) / 2;
  for (const poly of obstacles) {
    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;
    for (const p of poly) {
      minX = Math.min(minX, p.x);
      minZ = Math.min(minZ, p.z);
      maxX = Math.max(maxX, p.x);
      maxZ = Math.max(maxZ, p.z);
    }
    const c0 = Math.max(0, Math.floor((minX - reachM) / cellM));
    const c1 = Math.min(size - 1, Math.ceil((maxX + reachM) / cellM));
    const r0 = Math.max(0, Math.floor((minZ + extentM - reachM) / cellM));
    const r1 = Math.min(size - 1, Math.ceil((maxZ + extentM + reachM) / cellM));
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const p = { x: c * cellM, z: -extentM + r * cellM };
        if (pointInPolygon(p, poly) || distanceToPolygon(p, poly) <= reachM)
          blocked[r * size + c] = 1;
      }
    }
  }
  const dist = distanceTransform(blocked, size, size);
  const clearM = new Float32Array(size * size);
  const errorM = 1.5 * DIAGONAL * cellM;
  for (let i = 0; i < clearM.length; i++) {
    clearM[i] = blocked[i] ? 0 : Math.max(0, Math.min(1e6, dist[i]! * cellM - errorM));
  }
  return { terrain, size, cellM, extentM, blocked, clearM, obstacles, reach: new Map() };
}

export function vertexPos(g: SeaGrid, i: number): Vec2 {
  return { x: (i % g.size) * g.cellM, z: -g.extentM + Math.floor(i / g.size) * g.cellM };
}

/** The grid point nearest to p (clamped to the map). */
export function vertexAt(g: SeaGrid, p: Vec2): number {
  const c = Math.max(0, Math.min(g.size - 1, Math.round(p.x / g.cellM)));
  const r = Math.max(0, Math.min(g.size - 1, Math.round((p.z + g.extentM) / g.cellM)));
  return r * g.size + c;
}

/** Points a ship needing this clearance can reach from the map edge (1 = yes). */
export function reachable(g: SeaGrid, needM: number): Uint8Array {
  const key = Math.round(needM * 10) / 10;
  const cached = g.reach.get(key);
  if (cached) return cached;
  const n = g.size;
  const ok = (i: number) => g.clearM[i]! >= key;
  const seen = new Uint8Array(n * n);
  const queue = new Int32Array(n * n);
  let tail = 0;
  const visit = (i: number) => {
    if (seen[i] || !ok(i)) return;
    seen[i] = 1;
    queue[tail++] = i;
  };
  for (let k = 0; k < n; k++) {
    visit(k); // north edge
    visit((n - 1) * n + k); // south edge
    visit(k * n); // west edge
    visit(k * n + n - 1); // east edge
  }
  for (let head = 0; head < tail; head++) {
    const i = queue[head]!;
    const c = i % n;
    const r = (i - c) / n;
    if (c > 0) visit(i - 1);
    if (c < n - 1) visit(i + 1);
    if (r > 0) visit(i - n);
    if (r < n - 1) visit(i + n);
  }
  g.reach.set(key, seen);
  return seen;
}

/** True when a ship of this half beam is over water at p: its middle and both sides, off every quay and trestle. */
export function hullClearAt(g: SeaGrid, p: Vec2, side: Vec2, halfBeamM: number): boolean {
  for (const k of [0, -1, 1]) {
    const q = { x: p.x + side.x * halfBeamM * k, z: p.z + side.z * halfBeamM * k };
    if (isLand(g.terrain, q.x, q.z)) return false;
    if (g.obstacles.some((poly) => pointInPolygon(q, poly))) return false;
  }
  return true;
}

/**
 * True when a ship may sail straight from a to b: every spot on the way
 * is next to a reachable grid point; or, near the ends (within linkM of
 * `ends`), over water wide enough for the hull.
 */
export function legClear(
  g: SeaGrid,
  reach: Uint8Array,
  a: Vec2,
  b: Vec2,
  halfBeamM: number,
  ends: readonly Vec2[] = [],
  linkM = 0,
): boolean {
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  const n = Math.max(1, Math.ceil(len / SAMPLE_M));
  const side = len > 0 ? { x: -(b.z - a.z) / len, z: (b.x - a.x) / len } : { x: 0, z: 0 };
  for (let k = 0; k <= n; k++) {
    const p = { x: a.x + ((b.x - a.x) * k) / n, z: a.z + ((b.z - a.z) * k) / n };
    if (reach[vertexAt(g, p)]) continue;
    const nearEnd = ends.some((e) => Math.hypot(e.x - p.x, e.z - p.z) <= linkM);
    if (!nearEnd || !hullClearAt(g, p, side, halfBeamM)) return false;
  }
  return true;
}

/**
 * The reachable grid point a ship at p can sail to in a straight line
 * (at most linkM, over water wide enough for the hull): the nearest one.
 * null when there is none.
 */
export function linkPoint(
  g: SeaGrid,
  reach: Uint8Array,
  p: Vec2,
  halfBeamM: number,
  linkM: number,
): number | null {
  const v = vertexAt(g, p);
  if (reach[v] && legClear(g, reach, p, vertexPos(g, v), halfBeamM, [p], linkM)) return v;
  const span = Math.ceil(linkM / g.cellM);
  const pc = Math.round(p.x / g.cellM);
  const pr = Math.round((p.z + g.extentM) / g.cellM);
  const found: { i: number; d: number }[] = [];
  for (let r = Math.max(0, pr - span); r <= Math.min(g.size - 1, pr + span); r++) {
    for (let c = Math.max(0, pc - span); c <= Math.min(g.size - 1, pc + span); c++) {
      const i = r * g.size + c;
      if (!reach[i]) continue;
      const q = vertexPos(g, i);
      const d = Math.hypot(q.x - p.x, q.z - p.z);
      if (d <= linkM) found.push({ i, d });
    }
  }
  found.sort((a, b) => a.d - b.d || a.i - b.i);
  // The nearest few that can be reached in a straight line.
  for (const { i } of found.slice(0, 64)) {
    if (legClear(g, reach, p, vertexPos(g, i), halfBeamM, [p], linkM)) return i;
  }
  return null;
}

/** A* over the reachable points, from s to t. The points in order, or null. */
function astar(g: SeaGrid, reach: Uint8Array, s: number, t: number): number[] | null {
  const n = g.size;
  const cost = new Float64Array(n * n).fill(Infinity);
  const prev = new Int32Array(n * n).fill(-1);
  const closed = new Uint8Array(n * n);
  const tc = t % n;
  const tr = (t - tc) / n;
  const h = (i: number) => {
    const dc = Math.abs((i % n) - tc);
    const dr = Math.abs(Math.floor(i / n) - tr);
    return (Math.max(dc, dr) + (DIAGONAL - 1) * Math.min(dc, dr)) * g.cellM;
  };
  const heap = new MinHeap();
  cost[s] = 0;
  heap.push(h(s), s);
  while (heap.size > 0) {
    const i = heap.pop();
    if (closed[i]) continue;
    if (i === t) break;
    closed[i] = 1;
    const c = i % n;
    const r = (i - c) / n;
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const nc = c + dc;
        const nr = r + dr;
        if (nc < 0 || nr < 0 || nc >= n || nr >= n) continue;
        const j = nr * n + nc;
        if (!reach[j] || closed[j]) continue;
        // No cutting a corner past a point that is not reachable.
        if (dr !== 0 && dc !== 0 && (!reach[r * n + nc] || !reach[nr * n + c])) continue;
        const step = (dr !== 0 && dc !== 0 ? DIAGONAL : 1) * g.cellM;
        const near = Math.max(0, (COMFORT_M - g.clearM[j]!) / COMFORT_M);
        const next = cost[i]! + step * (1 + 0.5 * near);
        if (next < cost[j]!) {
          cost[j] = next;
          prev[j] = i;
          heap.push(next + h(j), j);
        }
      }
    }
  }
  if (cost[t] === Infinity) return null;
  const path: number[] = [];
  for (let i = t; i >= 0; i = prev[i]!) path.push(i);
  return path.reverse();
}

export interface RouteOptions {
  halfBeamM: number; // half the ship's beam
  needM: number; // clearance it needs on the grid (half beam + margin)
  linkM: number; // most it sails off the grid at either end
}

/**
 * A route for a ship from `from` to `to`: the points to sail through, in
 * order, `to` last (from not included). null when there is none.
 */
export function seaPath(g: SeaGrid, from: Vec2, to: Vec2, opts: RouteOptions): Vec2[] | null {
  const reach = reachable(g, opts.needM);
  const ends = [from, to];
  // Close by and clear: straight there.
  if (legClear(g, reach, from, to, opts.halfBeamM, ends, opts.linkM)) return [{ ...to }];
  const s = linkPoint(g, reach, from, opts.halfBeamM, opts.linkM);
  const t = linkPoint(g, reach, to, opts.halfBeamM, opts.linkM);
  if (s === null || t === null) return null;
  const chain = astar(g, reach, s, t);
  if (!chain) return null;
  const raw = [from, ...chain.map((i) => vertexPos(g, i)), to];
  const clear = (a: Vec2, b: Vec2) => legClear(g, reach, a, b, opts.halfBeamM, ends, opts.linkM);
  const pulled = pull(raw, clear);
  const smooth = smoothOnce(pulled);
  const route = allClear(smooth, clear) ? smooth : allClear(pulled, clear) ? pulled : raw;
  return route.slice(1);
}

/** True when every leg of the polyline is clear. */
export function allClear(points: readonly Vec2[], clear: (a: Vec2, b: Vec2) => boolean): boolean {
  for (let i = 0; i + 1 < points.length; i++) if (!clear(points[i]!, points[i + 1]!)) return false;
  return true;
}

/** String pulling: from each kept point, straight to the farthest point still clear. */
function pull(points: readonly Vec2[], clear: (a: Vec2, b: Vec2) => boolean): Vec2[] {
  const out: Vec2[] = [points[0]!];
  let i = 0;
  while (i < points.length - 1) {
    let j = points.length - 1;
    while (j > i + 1 && !clear(points[i]!, points[j]!)) j--;
    out.push(points[j]!);
    i = j;
  }
  return out;
}

/** One round of corner cutting (Chaikin) at the inner points; the ends stay. */
function smoothOnce(points: readonly Vec2[]): Vec2[] {
  if (points.length < 3) return [...points];
  const out: Vec2[] = [points[0]!];
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const c = points[i + 1]!;
    out.push({ x: b.x + (a.x - b.x) * 0.25, z: b.z + (a.z - b.z) * 0.25 });
    out.push({ x: b.x + (c.x - b.x) * 0.25, z: b.z + (c.z - b.z) * 0.25 });
  }
  out.push(points[points.length - 1]!);
  return out;
}

function distanceToPolygon(p: Vec2, poly: readonly Vec2[]): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len2 = dx * dx + dz * dz;
    const t =
      len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / len2));
    best = Math.min(best, Math.hypot(a.x + dx * t - p.x, a.z + dz * t - p.z));
  }
  return best;
}

/** Binary heap of grid points by key; ties go to the lower point index (the same route every time). */
class MinHeap {
  private keys: number[] = [];
  private items: number[] = [];
  get size(): number {
    return this.items.length;
  }
  push(key: number, item: number): void {
    this.keys.push(key);
    this.items.push(item);
    let k = this.items.length - 1;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (!this.less(k, p)) break;
      this.swap(k, p);
      k = p;
    }
  }
  pop(): number {
    const top = this.items[0]!;
    const lastKey = this.keys.pop()!;
    const lastItem = this.items.pop()!;
    if (this.items.length > 0) {
      this.keys[0] = lastKey;
      this.items[0] = lastItem;
      let k = 0;
      for (;;) {
        const l = 2 * k + 1;
        const r = l + 1;
        let m = k;
        if (l < this.items.length && this.less(l, m)) m = l;
        if (r < this.items.length && this.less(r, m)) m = r;
        if (m === k) break;
        this.swap(m, k);
        k = m;
      }
    }
    return top;
  }
  private less(a: number, b: number): boolean {
    return (
      this.keys[a]! < this.keys[b]! ||
      (this.keys[a] === this.keys[b] && this.items[a]! < this.items[b]!)
    );
  }
  private swap(a: number, b: number): void {
    [this.keys[a], this.keys[b]] = [this.keys[b]!, this.keys[a]!];
    [this.items[a], this.items[b]] = [this.items[b]!, this.items[a]!];
  }
}
