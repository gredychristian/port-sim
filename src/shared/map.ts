// Helpers for map presets (src/data/maps/*.json). Used by sim (build rules)
// and render (sea colors). No DOM: atob() also exists in workers and Node.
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
