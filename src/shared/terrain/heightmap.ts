// Terrain heightmap (GDD 4.1, docs/architecture.md "Terrain (heightmap buatan sendiri)").
//
// One map is a square grid of size x size points (vertices) over the
// whole play area. Vertex (col, row) lies at
//   x = col * cellM,  z = -extentM + row * cellM
// so col 0 is the west edge (x = 0) and row 0 the north edge
// (z = -extentM), like the rest of the game's coordinates (x east, z
// south, (0, 0) the south-west corner). Heights are meters: sea < 0,
// land >= 0. Between vertices the height is bilinear, so the coastline is
// the 0 m line of that surface. Sea depth is not used by any rule.
//
// Pure functions, no DOM. Imports inside this folder end in .ts so that
// tools/geo can run them with Node directly.

/** Points per side of a map's heightmap. */
export const HEIGHTMAP_SIZE = 256;

/** Side of the play area covered by the heightmap, meters (same as MAP_SIZE_M). */
export const TERRAIN_EXTENT_M = 15000;

/**
 * Ground level of everything the player builds, meters above the sea.
 * Build areas are flattened to it (flattenPolygon), and render draws the
 * structures, vehicles, and container stacks on it.
 */
export const GROUND_M = 2;

/** Height of the open sea floor in a made-up map: the sea depth is not used. */
export const SEA_FLOOR_M = -15;

export interface Heightmap {
  size: number; // vertices per side
  extentM: number; // side of the area, meters
  heights: Float32Array; // size * size, row by row from the north edge; meters
}

/** Axis-aligned rectangle in world meters (x east, z south). */
export interface Rect {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

/** Distance between two neighbor vertices, meters. */
export function cellSizeM(hm: Pick<Heightmap, 'size' | 'extentM'>): number {
  return hm.extentM / (hm.size - 1);
}

/** World x of a column. */
export function colX(hm: Heightmap, col: number): number {
  return col * cellSizeM(hm);
}

/** World z of a row. */
export function rowZ(hm: Heightmap, row: number): number {
  return -hm.extentM + row * cellSizeM(hm);
}

/** A flat heightmap at one height. */
export function flatHeightmap(
  height: number,
  size = HEIGHTMAP_SIZE,
  extentM = TERRAIN_EXTENT_M,
): Heightmap {
  return { size, extentM, heights: new Float32Array(size * size).fill(height) };
}

/** A copy that shares nothing with the original. */
export function cloneHeightmap(hm: Heightmap): Heightmap {
  return { size: hm.size, extentM: hm.extentM, heights: new Float32Array(hm.heights) };
}

/**
 * Height at a point, bilinear between the four vertices around it.
 * Points outside the map take the height at the nearest edge.
 */
export function sampleHeight(hm: Heightmap, x: number, z: number): number {
  const n = hm.size;
  const cell = cellSizeM(hm);
  const fx = clamp(x / cell, 0, n - 1);
  const fz = clamp((z + hm.extentM) / cell, 0, n - 1);
  const c0 = Math.min(Math.floor(fx), n - 2);
  const r0 = Math.min(Math.floor(fz), n - 2);
  const tx = fx - c0;
  const tz = fz - r0;
  const h = hm.heights;
  const i = r0 * n + c0;
  const top = h[i]! * (1 - tx) + h[i + 1]! * tx;
  const bottom = h[i + n]! * (1 - tx) + h[i + n + 1]! * tx;
  return top * (1 - tz) + bottom * tz;
}

/** True when the point is land (height 0 m or more). */
export function isLand(hm: Heightmap, x: number, z: number): boolean {
  return sampleHeight(hm, x, z) >= 0;
}

/**
 * Sets every vertex inside the rectangle (edges included) to elevation.
 * Vertices outside it never change. Returns the rectangle of the vertices
 * changed, or null when none lies inside.
 */
export function flattenRect(hm: Heightmap, rect: Rect, elevation: number): Rect | null {
  const range = vertexRange(hm, rect);
  if (!range) return null;
  const { c0, c1, r0, r1 } = range;
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) hm.heights[r * hm.size + c] = elevation;
  }
  return rangeRect(hm, range);
}

export interface FlattenOptions {
  /** Raise the vertices inside the polygon that are lower than elevation (land structures). */
  raise: boolean;
  /**
   * Also lower vertices higher than elevation within this distance of the
   * polygon, so the bilinear surface stays under the whole footprint.
   * Lowering never turns land into sea (elevation >= 0).
   */
  marginM: number;
}

/**
 * Flattens a build area (a polygon, e.g. a structure's footprint)
 * to elevation. Inside the polygon, vertices higher than elevation are
 * lowered and, with raise, lower ones raised. Within marginM around it,
 * only higher vertices are lowered. Returns the rectangle of the vertices
 * changed, or null when nothing changed.
 */
export function flattenPolygon(
  hm: Heightmap,
  poly: readonly { x: number; z: number }[],
  elevation: number,
  opts: FlattenOptions,
): Rect | null {
  if (poly.length < 3) return null;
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
  const m = opts.marginM;
  const range = vertexRange(hm, { minX: minX - m, minZ: minZ - m, maxX: maxX + m, maxZ: maxZ + m });
  if (!range) return null;
  let changed: { c0: number; c1: number; r0: number; r1: number } | null = null;
  for (let r = range.r0; r <= range.r1; r++) {
    for (let c = range.c0; c <= range.c1; c++) {
      const i = r * hm.size + c;
      const h = hm.heights[i]!;
      if (h === elevation) continue;
      const p = { x: colX(hm, c), z: rowZ(hm, r) };
      const inside = pointInPolygon(p, poly);
      let next = h;
      if (h > elevation && (inside || distanceToPolygon(p, poly) <= m)) next = elevation;
      else if (h < elevation && inside && opts.raise) next = elevation;
      if (next === h) continue;
      hm.heights[i] = next;
      changed = changed
        ? {
            c0: Math.min(changed.c0, c),
            c1: Math.max(changed.c1, c),
            r0: Math.min(changed.r0, r),
            r1: Math.max(changed.r1, r),
          }
        : { c0: c, c1: c, r0: r, r1: r };
    }
  }
  return changed ? rangeRect(hm, changed) : null;
}

/** The smallest rectangle holding both (null counts as empty). */
export function unionRect(a: Rect | null, b: Rect | null): Rect | null {
  if (!a) return b;
  if (!b) return a;
  return {
    minX: Math.min(a.minX, b.minX),
    minZ: Math.min(a.minZ, b.minZ),
    maxX: Math.max(a.maxX, b.maxX),
    maxZ: Math.max(a.maxZ, b.maxZ),
  };
}

// ---- Save format: Int16 decimeters, little-endian, base64 ----

/** Heights as base64 text of an Int16Array of decimeters (little-endian). */
export function encodeHeights(hm: Heightmap): string {
  const n = hm.heights.length;
  const bytes = new Uint8Array(n * 2);
  for (let i = 0; i < n; i++) {
    const dm = Math.max(-32768, Math.min(32767, Math.round(hm.heights[i]! * 10)));
    const v = dm < 0 ? dm + 0x10000 : dm;
    bytes[i * 2] = v & 0xff;
    bytes[i * 2 + 1] = v >> 8;
  }
  return bytesToBase64(bytes);
}

/** Reads encodeHeights() text back. Throws when the text is not size * size heights. */
export function decodeHeights(text: string, size: number, extentM = TERRAIN_EXTENT_M): Heightmap {
  const bytes = base64ToBytes(text);
  if (bytes.length !== size * size * 2) {
    throw new Error(`Heightmap rusak: ${bytes.length} byte, seharusnya ${size * size * 2}.`);
  }
  const heights = new Float32Array(size * size);
  for (let i = 0; i < heights.length; i++) {
    const v = bytes[i * 2]! | (bytes[i * 2 + 1]! << 8);
    heights[i] = (v >= 0x8000 ? v - 0x10000 : v) / 10;
  }
  return { size, extentM, heights };
}

/**
 * Rounds every height to the save format's step (0.1 m), so a heightmap
 * kept in memory equals the one read back from a save.
 */
export function quantizeHeights(hm: Heightmap): void {
  for (let i = 0; i < hm.heights.length; i++) {
    hm.heights[i] = Math.max(-3276.8, Math.min(3276.7, Math.round(hm.heights[i]! * 10) / 10));
  }
}

// btoa/atob exist in browsers, workers, and Node. Chunks keep the argument list short.
function bytesToBase64(bytes: Uint8Array): string {
  let text = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    text += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(text);
}

function base64ToBytes(b64: string): Uint8Array {
  const text = atob(b64);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}

// ---- Helpers ----

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Columns and rows of the vertices inside a rectangle, or null when none. */
function vertexRange(
  hm: Heightmap,
  rect: Rect,
): { c0: number; c1: number; r0: number; r1: number } | null {
  const cell = cellSizeM(hm);
  const eps = 1e-6;
  const c0 = Math.max(0, Math.ceil(rect.minX / cell - eps));
  const c1 = Math.min(hm.size - 1, Math.floor(rect.maxX / cell + eps));
  const r0 = Math.max(0, Math.ceil((rect.minZ + hm.extentM) / cell - eps));
  const r1 = Math.min(hm.size - 1, Math.floor((rect.maxZ + hm.extentM) / cell + eps));
  return c0 <= c1 && r0 <= r1 ? { c0, c1, r0, r1 } : null;
}

function rangeRect(hm: Heightmap, r: { c0: number; c1: number; r0: number; r1: number }): Rect {
  return { minX: colX(hm, r.c0), maxX: colX(hm, r.c1), minZ: rowZ(hm, r.r0), maxZ: rowZ(hm, r.r1) };
}

/** Point in polygon (even-odd rule), either winding. */
function pointInPolygon(
  p: { x: number; z: number },
  poly: readonly { x: number; z: number }[],
): boolean {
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

function distanceToPolygon(
  p: { x: number; z: number },
  poly: readonly { x: number; z: number }[],
): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len2 = dx * dx + dz * dz;
    const t = len2 === 0 ? 0 : clamp(((p.x - a.x) * dx + (p.z - a.z) * dz) / len2, 0, 1);
    best = Math.min(best, Math.hypot(a.x + dx * t - p.x, a.z + dz * t - p.z));
  }
  return best;
}
