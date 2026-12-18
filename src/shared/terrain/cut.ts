// Cuts a map out of the coarse map of Indonesia (GDD 4.1, docs/
// architecture.md "Terrain (heightmap buatan sendiri)").
//
// From a center point (latitude, longitude) to a heightmap of the 15 x
// 15 km play area:
// 1. The land polygons are filled into a fine grid (about 15 m cells):
//    the coarse map's, or finer ones given for the preset (opts.land, the
//    OSM coastline of tools/geo). With opts.openM, land narrower than that
//    (piers, jetties, thin breakwaters) is taken away (a morphological
//    opening), so the player builds on a clean coast.
// 2. A distance transform gives every fine cell its signed distance to
//    the coast (positive on land).
// 3. Each heightmap vertex reads that distance at a point moved by
//    seeded fractal noise (at most COAST_WARP_M): the coastline gets
//    natural small bays and points instead of the polygons' straight
//    lines.
// 4. The height follows the coast profile (terrain/coast.ts): sea floor
//    flat, a smooth beach, then the coarse land elevation (bilinear) plus
//    a little noise, at least LAND_MIN_M.
//
// Written once for tools/geo (the map presets), and kept here so the game
// can cut any point later (free site choice, after the MVP).
import { heightFromCoastDistance, LAND_MIN_M } from './coast.ts';
import { distanceTransform } from './distance.ts';
import { fillPolygons, mapProjection, type XZ } from './geo.ts';
import {
  colX,
  HEIGHTMAP_SIZE,
  quantizeHeights,
  rowZ,
  TERRAIN_EXTENT_M,
  type Heightmap,
} from './heightmap.ts';
import { fractalNoise } from './noise.ts';

/** The coarse elevation grid of the source: meters, row 0 at the north edge. */
export interface ElevationGrid {
  west: number; // longitude of the first column's center
  north: number; // latitude of the first row's center
  stepDeg: number;
  cols: number;
  rows: number;
  values: Int16Array; // meters; the sea may be negative
}

/** The coarse map: land polygons and elevation. */
export interface CoarseGeo {
  /** Land rings of [lon, lat] points (even-odd rule: holes are rings too). */
  land: readonly (readonly (readonly [number, number])[])[];
  elevation: ElevationGrid;
}

export interface CutOptions {
  lat: number; // center of the map
  lon: number;
  seed: number; // the coast noise
  size?: number;
  extentM?: number;
  /** Land polygons in world meters (even-odd rule), used instead of geo.land. */
  land?: readonly (readonly XZ[])[];
  /** Take away land narrower than this, meters (0 = keep all). */
  openM?: number;
}

/** Most the noise moves the coastline, meters. */
export const COAST_WARP_M = 40;
const WARP_WAVE_M = 900; // size of the largest bays and points the noise adds
const FINE_CELL_M = 15; // the fine grid of step 1
const FINE_MARGIN_M = 1000; // the fine grid reaches this far past the map edges
const LAND_NOISE_WAVE_M = 500;

export function cutHeightmap(geo: CoarseGeo, opts: CutOptions): Heightmap {
  const size = opts.size ?? HEIGHTMAP_SIZE;
  const extentM = opts.extentM ?? TERRAIN_EXTENT_M;
  const proj = mapProjection(opts.lat, opts.lon, extentM);

  // 1. Land in the fine grid.
  const x0 = -FINE_MARGIN_M;
  const z0 = -extentM - FINE_MARGIN_M;
  const cols = Math.ceil((extentM + 2 * FINE_MARGIN_M) / FINE_CELL_M);
  const rows = cols;
  const corners = [
    proj.toLonLat(x0, z0),
    proj.toLonLat(x0 + cols * FINE_CELL_M, z0 + rows * FINE_CELL_M),
  ];
  const lonMin = Math.min(corners[0]!.lon, corners[1]!.lon);
  const lonMax = Math.max(corners[0]!.lon, corners[1]!.lon);
  const latMin = Math.min(corners[0]!.lat, corners[1]!.lat);
  const latMax = Math.max(corners[0]!.lat, corners[1]!.lat);
  const rings: XZ[][] = opts.land ? opts.land.map((r) => [...r]) : [];
  for (const ring of opts.land ? [] : geo.land) {
    // A ring wholly outside the grid's box adds crossings in pairs on
    // the same side of every cell (even-odd), so it changes nothing.
    let rLatMin = Infinity;
    let rLatMax = -Infinity;
    let rLonMin = Infinity;
    let rLonMax = -Infinity;
    for (const [lon, lat] of ring) {
      rLatMin = Math.min(rLatMin, lat);
      rLatMax = Math.max(rLatMax, lat);
      rLonMin = Math.min(rLonMin, lon);
      rLonMax = Math.max(rLonMax, lon);
    }
    if (rLatMax < latMin || rLatMin > latMax || rLonMax < lonMin || rLonMin > lonMax) continue;
    rings.push(ring.map(([lon, lat]) => proj.toXZ(lon, lat)));
  }
  let land = fillPolygons(rings, { x0, z0, cellM: FINE_CELL_M, cols, rows });
  if (opts.openM) land = openMask(land, cols, rows, opts.openM / 2 / FINE_CELL_M);

  // 2. Signed distance to the coast, meters (positive on land).
  const sea = new Uint8Array(land.length);
  for (let i = 0; i < land.length; i++) sea[i] = land[i] ? 0 : 1;
  const toSea = distanceTransform(sea, cols, rows);
  const toLand = distanceTransform(land, cols, rows);
  const signed = new Float32Array(land.length);
  const far = 1e6;
  for (let i = 0; i < land.length; i++) {
    signed[i] = land[i]
      ? Math.min(far, (toSea[i]! - 0.5) * FINE_CELL_M)
      : -Math.min(far, (toLand[i]! - 0.5) * FINE_CELL_M);
  }
  const sampleSigned = (x: number, z: number) => {
    const fx = Math.max(0, Math.min(cols - 1.001, (x - x0) / FINE_CELL_M - 0.5));
    const fz = Math.max(0, Math.min(rows - 1.001, (z - z0) / FINE_CELL_M - 0.5));
    const c = Math.floor(fx);
    const r = Math.floor(fz);
    const tx = fx - c;
    const tz = fz - r;
    const i = r * cols + c;
    const top = signed[i]! * (1 - tx) + signed[i + 1]! * tx;
    const bottom = signed[i + cols]! * (1 - tx) + signed[i + cols + 1]! * tx;
    return top * (1 - tz) + bottom * tz;
  };

  // 3 and 4. Heights at the vertices.
  const hm: Heightmap = { size, extentM, heights: new Float32Array(size * size) };
  const seed = opts.seed | 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const x = colX(hm, c);
      const z = rowZ(hm, r);
      const wx = fractalNoise(seed, x / WARP_WAVE_M, z / WARP_WAVE_M) * COAST_WARP_M;
      const wz = fractalNoise(seed + 7919, x / WARP_WAVE_M, z / WARP_WAVE_M) * COAST_WARP_M;
      const sd = sampleSigned(x + wx, z + wz);
      const { lon, lat } = proj.toLonLat(x, z);
      const coarse = sampleElevation(geo.elevation, lon, lat);
      const bump = fractalNoise(seed + 104729, x / LAND_NOISE_WAVE_M, z / LAND_NOISE_WAVE_M, 3);
      const landM = Math.max(LAND_MIN_M, coarse + bump * (1 + 0.1 * Math.max(0, coarse)));
      hm.heights[r * size + c] = heightFromCoastDistance(sd, landM);
    }
  }
  quantizeHeights(hm);
  return hm;
}

/**
 * Morphological opening of a land mask by a disc of radius r cells: land
 * that a disc of that size cannot fit in (narrower than 2r) becomes water;
 * the rest keeps its shape (convex corners get rounded by r).
 */
export function openMask(land: Uint8Array, cols: number, rows: number, r: number): Uint8Array {
  const water = new Uint8Array(land.length);
  for (let i = 0; i < land.length; i++) water[i] = land[i] ? 0 : 1;
  const toWater = distanceTransform(water, cols, rows);
  const core = new Uint8Array(land.length);
  for (let i = 0; i < land.length; i++) core[i] = land[i] && toWater[i]! > r ? 1 : 0;
  const toCore = distanceTransform(core, cols, rows);
  const out = new Uint8Array(land.length);
  for (let i = 0; i < land.length; i++) out[i] = land[i] && toCore[i]! <= r ? 1 : 0;
  return out;
}

/** Coarse elevation at a point, bilinear between the grid's cell centers (meters, at least 0). */
export function sampleElevation(g: ElevationGrid, lon: number, lat: number): number {
  const fx = Math.max(0, Math.min(g.cols - 1.001, (lon - g.west) / g.stepDeg));
  const fy = Math.max(0, Math.min(g.rows - 1.001, (g.north - lat) / g.stepDeg));
  const c = Math.floor(fx);
  const r = Math.floor(fy);
  const tx = fx - c;
  const ty = fy - r;
  const v = (cc: number, rr: number) => Math.max(0, g.values[rr * g.cols + cc]!);
  const top = v(c, r) * (1 - tx) + v(c + 1, r) * tx;
  const bottom = v(c, r + 1) * (1 - tx) + v(c + 1, r + 1) * tx;
  return top * (1 - ty) + bottom * ty;
}
