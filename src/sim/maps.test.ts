// Checks every map preset in src/data/maps/ (docs/architecture.md section 9:
// data files are checked by a simple test).
import { describe, expect, it } from 'vitest';
import { MAP_BOUNDS, MAP_SIZE_M } from '../shared/geometry';
import { decodeDepthDm } from '../shared/map';
import type { MapPoint } from '../shared/types';
import { getMapPreset, MAP_PRESETS } from './maps';

const inside = ([x, z]: MapPoint) =>
  x >= MAP_BOUNDS.minX && x <= MAP_BOUNDS.maxX && z >= MAP_BOUNDS.minZ && z <= MAP_BOUNDS.maxZ;

describe('getMapPreset', () => {
  it('returns null for a map that does not exist', () => {
    expect(getMapPreset('tidak-ada')).toBeNull();
  });
});

// A loop instead of describe.each: there may be no map built yet.
for (const map of MAP_PRESETS.values())
  describe(`map preset ${map.id}`, () => {
    it('has a version and the play area size (MAP_SIZE_M)', () => {
      expect(map.version).toBeGreaterThanOrEqual(1);
      expect(map.sizeM).toBe(MAP_SIZE_M);
    });

    it('keeps land and roads inside the map', () => {
      for (const ring of map.land) {
        expect(ring.length).toBeGreaterThanOrEqual(3);
        expect(ring.every(inside)).toBe(true);
      }
      for (const road of map.roads) {
        expect(road.points.length).toBeGreaterThanOrEqual(2);
        expect(road.width).toBeGreaterThan(0);
        expect(road.points.every(inside)).toBe(true);
      }
    });

    it('has a full depth grid', () => {
      const { cellM, cols, rows } = map.depth;
      expect(cols * cellM).toBe(map.sizeM);
      expect(rows * cellM).toBe(map.sizeM);
      expect(decodeDepthDm(map.depth).length).toBe(cols * rows);
    });

    it('names OSM and GEBCO in the attribution', () => {
      const text = map.attribution.join(' ');
      expect(text).toContain('OpenStreetMap');
      expect(text).toContain('GEBCO');
    });
  });
