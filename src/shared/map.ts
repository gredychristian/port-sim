// Helpers for map presets (src/data/maps/*.json). Used by sim (build rules)
// and render (sea colors). No DOM: atob() also exists in workers and Node.
import { pointInPolygon, segmentsCross } from './geometry';
import type { MapDepthGrid, MapPoint, MapPreset, Vec2 } from './types';

/** Decodes depth.valuesDm into an Int16Array of decimeters (positive = deep). */
export function decodeDepthDm(grid: MapDepthGrid): Int16Array {
  const text = atob(grid.valuesDm);
  const count = grid.cols * grid.rows;
  if (text.length !== count * 2) {
    throw new Error(`Grid kedalaman rusak: ${text.length} byte, seharusnya ${count * 2}.`);
  }
  const out = new Int16Array(count);
  for (let i = 0; i < count; i++) {
    // little-endian: low byte first
    const v = text.charCodeAt(i * 2) | (text.charCodeAt(i * 2 + 1) << 8);
    out[i] = v >= 0x8000 ? v - 0x10000 : v;
  }
  return out;
}

/**
 * Depth in meters at a point, from the cell that holds it.
 * Points outside the map return 0.
 */
export function depthAtM(map: MapPreset, depthDm: Int16Array, p: Vec2): number {
  const { cellM, cols, rows } = map.depth;
  const col = Math.floor(p.x / cellM);
  const row = Math.floor((p.z + map.sizeM) / cellM);
  if (col < 0 || col >= cols || row < 0 || row >= rows) return 0;
  return (depthDm[row * cols + col] ?? 0) / 10;
}

/** True when p is inside any land polygon of the map. */
export function isOnLand(map: MapPreset, p: Vec2): boolean {
  return map.land.some((ring) => pointInRing(p.x, p.z, ring));
}

/**
 * True when the whole polygon lies on land: every corner is on land, and
 * no edge crosses the coastline (so it does not reach over a bay or the
 * water between two pieces of land).
 */
export function isPolygonOnLand(map: MapPreset, poly: readonly Vec2[]): boolean {
  if (!poly.every((p) => isOnLand(map, p))) return false;
  for (const ring of map.land) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, az] = ring[j]!;
      const [bx, bz] = ring[i]!;
      const a = { x: ax, z: az };
      const b = { x: bx, z: bz };
      for (let k = 0; k < poly.length; k++) {
        if (segmentsCross(poly[k]!, poly[(k + 1) % poly.length]!, a, b)) return false;
      }
    }
  }
  return true;
}

/**
 * True when the polygon has some land under it, or touches the coast:
 * a corner on land, an edge crossing the coastline, or a piece of land
 * inside it.
 */
export function polygonTouchesLand(map: MapPreset, poly: readonly Vec2[]): boolean {
  if (poly.some((p) => isOnLand(map, p))) return true;
  for (const ring of map.land) {
    const first = ring[0];
    if (first && pointInPolygon({ x: first[0], z: first[1] }, poly)) return true;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, az] = ring[j]!;
      const [bx, bz] = ring[i]!;
      const a = { x: ax, z: az };
      const b = { x: bx, z: bz };
      for (let k = 0; k < poly.length; k++) {
        if (segmentsCross(poly[k]!, poly[(k + 1) % poly.length]!, a, b)) return true;
      }
    }
  }
  return false;
}

/** Decoded depth grids, one per map, so the base64 text is read only once. */
const depthCache = new WeakMap<MapPreset, Int16Array>();

/** Depth in meters at a point (0 on land and outside the map), with the grid decoded once. */
export function mapDepthAtM(map: MapPreset, p: Vec2): number {
  let grid = depthCache.get(map);
  if (!grid) {
    grid = decodeDepthDm(map.depth);
    depthCache.set(map, grid);
  }
  return Math.max(0, depthAtM(map, grid, p));
}

/**
 * Point in polygon (even-odd rule). ring is a list of [a, b] points, closed
 * or not; works for any pair of axes as long as the point uses the same ones.
 */
export function pointInRing(a: number, b: number, ring: readonly MapPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ai, bi] = ring[i]!;
    const [aj, bj] = ring[j]!;
    if (bi > b !== bj > b && a < ((aj - ai) * (b - bi)) / (bj - bi) + ai) inside = !inside;
  }
  return inside;
}
