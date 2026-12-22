// Helpers for the game map (GDD 4.1): the preset decoded for a running
// game, and the land checks of the build rules. Used by sim (build rules,
// berths) and ui (plan preview). Land comes from the terrain heightmap
// (shared/terrain/): a point is land where the height is 0 m or more.
import { pointInPolygon } from './geometry';
import { cellSizeM, decodeHeights, isLand, type Heightmap } from './terrain/heightmap';
import type { GameMap, MapPreset, Vec2 } from './types';

/** A running game's map from its preset, with a terrain of its own (the sim changes it). */
export function gameMapOf(preset: MapPreset): GameMap {
  return {
    id: preset.id,
    name: preset.name,
    sizeM: preset.sizeM,
    terrain: decodeHeights(preset.terrain.heightsDm, preset.terrain.size, preset.sizeM),
    roads: [{ points: preset.accessRoad.points, width: preset.accessRoad.widthM }],
    startView: { x: preset.startView[0], z: preset.startView[1] },
    attribution: preset.attribution,
  };
}

/** True when p is on land. */
export function isOnLand(map: GameMap, p: Vec2): boolean {
  return isLand(map.terrain, p.x, p.z);
}

/**
 * Points of a polygon for the land checks: along every edge (at most 10 m
 * apart, so narrow water is not missed) and a grid inside it, half a
 * terrain cell apart (the terrain cannot change faster than that).
 */
function polygonSamples(terrain: Heightmap, poly: readonly Vec2[]): Vec2[] {
  const edgeStep = Math.min(10, cellSizeM(terrain) / 2);
  const out: Vec2[] = [];
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    minX = Math.min(minX, a.x);
    minZ = Math.min(minZ, a.z);
    maxX = Math.max(maxX, a.x);
    maxZ = Math.max(maxZ, a.z);
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / edgeStep));
    for (let k = 0; k < n; k++) {
      out.push({ x: a.x + ((b.x - a.x) * k) / n, z: a.z + ((b.z - a.z) * k) / n });
    }
  }
  const step = cellSizeM(terrain) / 2;
  for (let x = minX + step / 2; x < maxX; x += step) {
    for (let z = minZ + step / 2; z < maxZ; z += step) {
      const p = { x, z };
      if (pointInPolygon(p, poly)) out.push(p);
    }
  }
  return out;
}

/**
 * True when the whole polygon lies on land: its edges and its
 * inside, so it does not reach over a bay or the water between two
 * pieces of land.
 */
export function isPolygonOnLand(map: GameMap, poly: readonly Vec2[]): boolean {
  return polygonSamples(map.terrain, poly).every((p) => isOnLand(map, p));
}

/** True when the polygon has some land under it, or touches the coast. */
export function polygonTouchesLand(map: GameMap, poly: readonly Vec2[]): boolean {
  return polygonSamples(map.terrain, poly).some((p) => isOnLand(map, p));
}
