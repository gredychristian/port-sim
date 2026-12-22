// The map helpers: a running game's map from its preset, and the land
// checks of the build rules on the terrain heightmap (GDD 4.1).
import { describe, expect, it } from 'vitest';
import { gameMapOf, isOnLand, isPolygonOnLand, polygonTouchesLand } from './map';
import { heightmapFromLand } from './terrain/coast';
import { encodeHeights, flatHeightmap } from './terrain/heightmap';
import type { GameMap, MapPreset } from './types';

const rect = (x1: number, z1: number, x2: number, z2: number) => [
  { x: x1, z: z1 },
  { x: x2, z: z1 },
  { x: x2, z: z2 },
  { x: x1, z: z2 },
];

// A U-shaped piece of land, x 1000..5000, z -5000..-1000: a bay 400 m
// wide cuts in from the north between x = 2800 and x = 3200, down to
// z = -3000.
const U_MAP: GameMap = {
  id: 'u',
  name: 'U',
  sizeM: 15000,
  terrain: heightmapFromLand([
    [
      { x: 1000, z: -1000 },
      { x: 5000, z: -1000 },
      { x: 5000, z: -5000 },
      { x: 3200, z: -5000 },
      { x: 3200, z: -3000 },
      { x: 2800, z: -3000 },
      { x: 2800, z: -5000 },
      { x: 1000, z: -5000 },
    ],
  ]),
  roads: [],
  attribution: [],
};

describe('gameMapOf', () => {
  it('decodes the heightmap and turns the access road into the map road', () => {
    const terrain = flatHeightmap(3, 4, 15000);
    const preset: MapPreset = {
      version: 3,
      id: 'uji',
      name: 'Uji',
      sizeM: 15000,
      center: { lat: -7, lon: 112 },
      seed: 1,
      terrain: { size: 4, heightsDm: encodeHeights(terrain) },
      accessRoad: {
        points: [
          [100, -100],
          [100, 0],
        ],
        widthM: 10,
      },
      startView: [120, -300],
      attribution: ['Natural Earth'],
    };
    const map = gameMapOf(preset);
    expect([...map.terrain.heights]).toEqual(new Array(16).fill(3));
    expect(map.roads).toEqual([{ points: preset.accessRoad.points, width: 10 }]);
    expect(map.startView).toEqual({ x: 120, z: -300 });
    // Each game gets its own terrain: flattening one never changes the preset.
    expect(gameMapOf(preset).terrain).not.toBe(map.terrain);
  });
});

describe('isOnLand', () => {
  it('tells land from sea by the height (land is 0 m or more)', () => {
    expect(isOnLand(U_MAP, { x: 2000, z: -2000 })).toBe(true);
    expect(isOnLand(U_MAP, { x: 3000, z: -4000 })).toBe(false); // in the bay
    expect(isOnLand(U_MAP, { x: 8000, z: -8000 })).toBe(false); // open sea
  });
});

describe('isPolygonOnLand', () => {
  it('accepts a polygon fully on land', () => {
    expect(isPolygonOnLand(U_MAP, rect(1500, -1500, 4500, -2500))).toBe(true);
  });

  it('rejects a polygon with a corner in the water', () => {
    expect(isPolygonOnLand(U_MAP, rect(2500, -3500, 2900, -3700))).toBe(false);
  });

  it('rejects a polygon that reaches over the bay with all corners on land', () => {
    const poly = rect(2000, -3500, 4000, -4000);
    expect(poly.every((p) => isOnLand(U_MAP, p))).toBe(true);
    expect(isPolygonOnLand(U_MAP, poly)).toBe(false);
  });
});

describe('polygonTouchesLand', () => {
  it('is true across the coast and false out at sea', () => {
    expect(polygonTouchesLand(U_MAP, rect(4900, -2000, 5100, -2100))).toBe(true);
    expect(polygonTouchesLand(U_MAP, rect(8000, -8000, 8200, -8200))).toBe(false);
  });
});
