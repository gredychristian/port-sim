// The height profile across a coast (GDD 4.1), shared by the map cutter
// (terrain/cut.ts) and the test maps (heightmapFromLand).
//
// Near the coast the height follows the signed distance to it (positive
// on land) at one slope on both sides, so the bilinear surface puts the
// 0 m line where the coast really is (exactly, along a straight coast).
// Further out the sea floor is flat (SEA_FLOOR_M; depth is not used) and
// the land stops rising at its own height.
import { pointInPolygonXZ, type XZ } from './geo.ts';
import { cellSizeM, colX, rowZ, SEA_FLOOR_M, type Heightmap } from './heightmap.ts';

/** Rise of the beach and of the sea floor near the coast, meters per meter. */
export const COAST_SLOPE = 0.05;

/** The least height of land away from the beach, meters (GDD 4.1). */
export const LAND_MIN_M = 1.5;

/** Height at a point sdM meters from the coast (positive on land), where the land is landM high. */
export function heightFromCoastDistance(sdM: number, landM: number): number {
  return sdM >= 0 ? Math.min(landM, sdM * COAST_SLOPE) : Math.max(SEA_FLOOR_M, sdM * COAST_SLOPE);
}

/**
 * A heightmap from land polygons in world meters (even-odd rule), with the
 * land landM high. The distance to the coast is exact, so the coastline
 * matches the polygons. Used for test maps.
 */
export function heightmapFromLand(
  land: readonly (readonly XZ[])[],
  opts: { size?: number; extentM?: number; landM?: number } = {},
): Heightmap {
  const size = opts.size ?? 256;
  const extentM = opts.extentM ?? 15000;
  const landM = opts.landM ?? 5;
  const hm: Heightmap = { size, extentM, heights: new Float32Array(size * size) };
  const reach = Math.max(landM, -SEA_FLOOR_M) / COAST_SLOPE + cellSizeM(hm);
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const p = { x: colX(hm, c), z: rowZ(hm, r) };
      // Even-odd: a ring inside another is a hole (a lake or a lagoon).
      let inside = false;
      for (const ring of land) if (pointInPolygonXZ(p, ring)) inside = !inside;
      let d = reach;
      for (const ring of land) d = Math.min(d, distanceToRing(p, ring));
      hm.heights[r * size + c] = heightFromCoastDistance(inside ? d : -d, landM);
    }
  }
  return hm;
}

function distanceToRing(p: XZ, ring: readonly XZ[]): number {
  let best = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j]!;
    const b = ring[i]!;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len2 = dx * dx + dz * dz;
    let t = len2 === 0 ? 0 : ((p.x - a.x) * dx + (p.z - a.z) * dz) / len2;
    t = Math.max(0, Math.min(1, t));
    best = Math.min(best, Math.hypot(a.x + dx * t - p.x, a.z + dz * t - p.z));
  }
  return best;
}
