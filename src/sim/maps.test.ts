// Checks every map preset in src/data/maps/ (docs/architecture.md section 9:
// data files are checked by a simple test). Presets are made by
// tools/geo (npm run geo:build) from the OSM coastline and ETOPO heights.
import { describe, expect, it } from 'vitest';
import { MAP_BOUNDS, MAP_SIZE_M } from '../shared/geometry';
import { gameMapOf, isOnLand } from '../shared/map';
import { GROUND_M, SEA_FLOOR_M } from '../shared/terrain/heightmap';
import type { MapPoint } from '../shared/types';
import { getMapPreset, MAP_PRESETS } from './maps';

const inside = ([x, z]: MapPoint) =>
  x >= MAP_BOUNDS.minX && x <= MAP_BOUNDS.maxX && z >= MAP_BOUNDS.minZ && z <= MAP_BOUNDS.maxZ;

describe('getMapPreset', () => {
  it('returns null for a map that does not exist', () => {
    expect(getMapPreset('tidak-ada')).toBeNull();
  });

  it('has the two MVP sites', () => {
    expect(getMapPreset('surabaya')).not.toBeNull();
    expect(getMapPreset('batam')).not.toBeNull();
  });
});

for (const preset of MAP_PRESETS.values())
  describe(`map preset ${preset.id}`, () => {
    const map = gameMapOf(preset);
    const h = map.terrain.heights;

    it('has a version, a seed, a center, and the play area size (MAP_SIZE_M)', () => {
      expect(preset.version).toBeGreaterThanOrEqual(1);
      expect(preset.sizeM).toBe(MAP_SIZE_M);
      expect(Number.isInteger(preset.seed)).toBe(true);
      expect(Math.abs(preset.center.lat)).toBeLessThan(90);
      expect(Math.abs(preset.center.lon)).toBeLessThan(180);
    });

    it('has a full heightmap with both land and sea', () => {
      expect(h.length).toBe(preset.terrain.size * preset.terrain.size);
      let land = 0;
      for (const v of h) {
        expect(v).toBeGreaterThanOrEqual(SEA_FLOOR_M);
        expect(v).toBeLessThan(500);
        if (v >= 0) land++;
      }
      expect(land / h.length).toBeGreaterThan(0.1);
      expect(land / h.length).toBeLessThan(0.9);
    });

    it('has an access road on flattened land, inside the map, ending at the map edge', () => {
      const road = preset.accessRoad;
      expect(road.points.length).toBeGreaterThanOrEqual(2);
      expect(road.widthM).toBeGreaterThan(0);
      expect(road.points.every(inside)).toBe(true);
      for (const [x, z] of road.points) expect(isOnLand(map, { x, z })).toBe(true);
      const [ex, ez] = road.points[road.points.length - 1]!;
      expect(Math.min(ex, MAP_SIZE_M - ex, -ez, MAP_SIZE_M + ez)).toBeLessThan(1);
      const [sx, sz] = road.points[0]!;
      expect(map.roads[0]!.points[0]).toEqual([sx, sz]);
      expect(h.some((v) => v === GROUND_M)).toBe(true);
    });

    it('names OpenStreetMap (the coastline) and NOAA ETOPO (the heights) in the attribution', () => {
      const text = preset.attribution.join(' ');
      expect(text).toContain('OpenStreetMap');
      expect(text).toContain('ETOPO');
    });
  });
