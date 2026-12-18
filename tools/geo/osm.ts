// The OpenStreetMap coastline of one map preset (tools/geo/build-geo.ts):
// downloaded once from the Overpass API into tools/geo/cache/, then
// turned into land polygons in world meters for the map cutter
// (src/shared/terrain/cut.ts, option `land`).
//
// The coarse map of Indonesia (Natural Earth) is far too rough for a
// 15 x 15 km map (its coast is off by kilometers), so the presets take
// their coastline from OSM. The heights still come from ETOPO.
//
// How OSM draws the coastline: every coastline line has the land on its
// LEFT and the water on its right (seen from above, north up). An island
// is a closed ring that runs counter-clockwise. A mainland coast is a long
// line that enters the area on one side and leaves on another.
//
// To turn those lines into land polygons inside a square area:
// 1. Join coastline pieces that share an end point into longer chains.
// 2. Cut every chain at the square's edge. What is left inside is pieces
//    that enter at the edge and leave at the edge, plus whole rings.
// 3. Start at a piece. Where it leaves the square, walk along the edge
//    counter-clockwise (the inside of the square on the left, like the
//    land) to the next place where a piece enters, follow that piece, and
//    so on, until back at the start. That closes one land polygon.
// Whole rings inside the square are islands (counter-clockwise) or water
// closed in by land (clockwise): with the even-odd fill of the cutter,
// both come out right.
//
// Points here are [x, y] in meters with y pointing NORTH (y = -z), in a
// square 0..size whose south-west corner is at world (x0, z0).
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import type { XZ } from '../../src/shared/terrain/geo.ts';

export type Pt = [number, number];

/** Public Overpass servers, tried in order (they are often busy). */
const OVERPASS_URLS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
/** Rounds over all servers, with a longer wait before each next round (seconds). */
const RETRY_WAIT_S = [0, 30, 60, 120];

/** A box in degrees. */
export interface LonLatBox {
  west: number;
  south: number;
  east: number;
  north: number;
}

/** The Overpass query: every coastline way that touches the box, with its points. */
export function coastlineQuery(box: LonLatBox): string {
  const b = [box.south, box.west, box.north, box.east].map((v) => v.toFixed(5)).join(',');
  return `[out:json][timeout:180];way["natural"="coastline"](${b});out geom;`;
}

/** The coastline lines ([lon, lat] points) of an Overpass answer. */
export function coastlineLines(answer: unknown): Pt[][] {
  const elements = (answer as { elements?: unknown }).elements;
  if (!Array.isArray(elements)) throw new Error('Jawaban Overpass tidak berisi "elements".');
  const lines: Pt[][] = [];
  for (const e of elements as {
    type?: string;
    geometry?: ({ lat: number; lon: number } | null)[];
  }[]) {
    if (e.type !== 'way' || !Array.isArray(e.geometry)) continue;
    const pts = e.geometry
      .filter((p): p is { lat: number; lon: number } => p !== null)
      .map((p): Pt => [p.lon, p.lat]);
    if (pts.length >= 2) lines.push(pts);
  }
  return lines;
}

/** Downloads the coastline of the box once (cached in `file`), then reads it. */
export async function fetchCoastline(box: LonLatBox, file: string): Promise<Pt[][]> {
  if (!existsSync(file)) {
    console.log(`Mengunduh garis pantai OSM (Overpass) untuk ${JSON.stringify(box)}`);
    const errors: string[] = [];
    rounds: for (const waitS of RETRY_WAIT_S) {
      if (waitS > 0) {
        console.log(`Semua server Overpass sibuk, coba lagi dalam ${waitS} detik...`);
        await new Promise((done) => setTimeout(done, waitS * 1000));
      }
      for (const url of OVERPASS_URLS) {
        try {
          const res = await fetch(url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded',
              'User-Agent': 'port-sim-geo-build',
            },
            body: 'data=' + encodeURIComponent(coastlineQuery(box)),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const text = await res.text();
          coastlineLines(JSON.parse(text)); // a broken answer is not cached
          await writeFile(file, text);
          break rounds;
        } catch (e) {
          errors.push(`${url}: ${(e as Error).message}`);
        }
      }
    }
    if (!existsSync(file)) {
      throw new Error(`Overpass gagal (coba lagi beberapa menit lagi):\n${errors.join('\n')}`);
    }
  }
  return coastlineLines(JSON.parse(await readFile(file, 'utf8')));
}

/** Signed area. Positive = counter-clockwise (y north). */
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
  const closed = (c: Pt[]) => c.length > 0 && samePt(c[0]!, c[c.length - 1]!);
  let changed = true;
  while (changed) {
    changed = false;
    const byStart = new Map<string, number>();
    chains.forEach((c, i) => {
      if (c.length > 0 && !closed(c)) byStart.set(keyOf(c[0]!), i);
    });
    for (let i = 0; i < chains.length; i++) {
      const c = chains[i]!;
      if (c.length === 0 || closed(c)) continue;
      const j = byStart.get(keyOf(c[c.length - 1]!));
      if (j === undefined || j === i || chains[j]!.length === 0) continue;
      c.push(...chains[j]!.slice(1));
      chains[j] = [];
      changed = true;
    }
  }
  return chains.filter((c) => c.length > 0);
}

interface Piece {
  pts: Pt[];
  startOnEdge: boolean; // came in across the edge
  endOnEdge: boolean; // went out across the edge
}

const inside = (p: Pt, size: number) => p[0] >= 0 && p[0] <= size && p[1] >= 0 && p[1] <= size;

/** Puts a point that should be on the edge exactly on it. */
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

/** Liang-Barsky: the part of a-b inside the square as fractions t0..t1, or null. */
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
      if (qk < 0) return null;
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

/** Cuts a line at the square's edge: the parts inside. */
function clipLine(pts: readonly Pt[], size: number): Piece[] {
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

/** Position along the edge, counter-clockwise from the south-west corner (0..4 * size). */
function edgePos(p: Pt, size: number): number {
  const [x, y] = p;
  const d = [y, size - x, size - y, x];
  const edge = d.indexOf(Math.min(...d));
  if (edge === 0) return x;
  if (edge === 1) return size + y;
  if (edge === 2) return 2 * size + (size - x);
  return 3 * size + (size - y);
}

function pointInRing(p: Pt, ring: readonly Pt[]): boolean {
  const [x, y] = p;
  let isIn = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) isIn = !isIn;
  }
  return isIn;
}

function removeRepeats(ring: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of ring) if (out.length === 0 || !samePt(out[out.length - 1]!, p)) out.push(p);
  while (out.length > 1 && samePt(out[0]!, out[out.length - 1]!)) out.pop();
  return out;
}

/**
 * Land polygons inside the square 0..size from coastline lines in the
 * square's frame (land on the left). For the even-odd rule: islands and
 * closed-in water are both rings.
 */
export function buildLand(lines: readonly Pt[][], size: number): Pt[][] {
  const rings: Pt[][] = [];
  const pieces: Piece[] = [];
  let landAround = false;
  const center: Pt = [size / 2, size / 2];

  for (const chain of mergeChains(lines)) {
    const isClosed = chain.length > 3 && samePt(chain[0]!, chain[chain.length - 1]!);
    if (isClosed) {
      const ring = chain.slice(0, -1);
      const outsideAt = ring.findIndex((p) => !inside(p, size));
      if (outsideAt === -1) {
        rings.push(ring); // an island, or water closed in by land
        continue;
      }
      // Start at a point outside, so cutting gives only edge-to-edge pieces.
      const rotated = [...ring.slice(outsideAt), ...ring.slice(0, outsideAt), ring[outsideAt]!];
      const cut = clipLine(rotated, size);
      if (cut.length === 0 && signedArea(ring) > 0 && pointInRing(center, ring)) landAround = true;
      pieces.push(...cut);
      continue;
    }
    pieces.push(...clipLine(chain, size));
  }

  for (const piece of pieces) {
    const at = !piece.startOnEdge ? piece.pts[0]! : !piece.endOnEdge ? piece.pts.at(-1)! : null;
    if (at) {
      throw new Error(
        `Garis pantai OSM terputus di dalam area (${at[0].toFixed(0)}, ${at[1].toFixed(0)} m dari pojok barat daya).`,
      );
    }
  }

  if (pieces.length === 0) {
    // No coast crosses the square: all sea (with islands), or all land
    // (with closed-in water only).
    const onlyWater = rings.length > 0 && rings.every((r) => signedArea(r) < 0);
    if (landAround || onlyWater) {
      rings.push([
        [0, 0],
        [size, 0],
        [size, size],
        [0, size],
      ]);
    }
    return rings;
  }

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
      const exitT = edgePos(piece.pts.at(-1)!, size);
      let next = -1;
      let best = Infinity;
      for (let j = 0; j < pieces.length; j++) {
        const d = (entry[j]! - exitT + perimeter) % perimeter;
        if (d < best) {
          best = d;
          next = j;
        }
      }
      const passed = corners
        .map((c) => ({ c, d: (c - exitT + perimeter) % perimeter }))
        .filter(({ d }) => d > 0 && d < best)
        .sort((a, b) => a.d - b.d);
      for (const { c } of passed) ring.push(cornerPt(c));
      if (next === start) break;
      if (used[next]) throw new Error('Garis pantai OSM saling bersilangan: periksa datanya.');
      cur = next;
    }
    rings.push(removeRepeats(ring));
  }
  return rings;
}

/**
 * Land polygons in world meters (x east, z south) for the square area
 * x0..x0 + size, z0 - size..z0 (z0 is its south edge), from coastline
 * lines in [lon, lat] and the map projection.
 */
export function landInArea(
  lines: readonly Pt[][],
  toXZ: (lon: number, lat: number) => XZ,
  area: { x0: number; z0: number; size: number },
): XZ[][] {
  const local = lines.map((line) =>
    line.map(([lon, lat]): Pt => {
      const p = toXZ(lon, lat);
      return [p.x - area.x0, area.z0 - p.z];
    }),
  );
  return buildLand(local, area.size).map((ring) =>
    ring.map(([x, y]) => ({ x: x + area.x0, z: area.z0 - y })),
  );
}
