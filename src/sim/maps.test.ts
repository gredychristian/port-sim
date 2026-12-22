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

    it('starts the camera on land by the coast, with the sea and the access road near (GDD 7.2.4)', () => {
      const [x, z] = preset.startView;
      expect(inside(preset.startView)).toBe(true);
      expect(isOnLand(map, { x, z })).toBe(true);
      // Sea within 1 km: the coast is on screen at the start distance (3 km).
      let sea = Infinity;
      for (let dx = -1500; dx <= 1500; dx += 25) {
        for (let dz = -1500; dz <= 1500; dz += 25) {
          if (!isOnLand(map, { x: x + dx, z: z + dz })) sea = Math.min(sea, Math.hypot(dx, dz));
        }
      }
      expect(sea).toBeGreaterThan(50); // not on the waterline itself
      expect(sea).toBeLessThan(1000);
      // The inland end of the access road (where the terminal joins the city road) within 1.5 km.
      const [rx, rz] = preset.accessRoad.points[0]!;
      expect(Math.hypot(rx - x, rz - z)).toBeLessThan(1500);
    });

    it('names OpenStreetMap (the coastline) and NOAA ETOPO (the heights) in the attribution', () => {
      const text = preset.attribution.join(' ');
      expect(text).toContain('OpenStreetMap');
      expect(text).toContain('ETOPO');
    });
  });
