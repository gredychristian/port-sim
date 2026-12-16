// Geometry checks for the terrain layer. Runs without WebGL: only the
// meshes are built, nothing is drawn.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { MAP_SIZE_M } from '../../shared/geometry';
import type { MapPreset } from '../../shared/types';
import { createTerrain, LAND_HEIGHT_M } from './terrain';

function encode(values: number[]): string {
  const bytes = Buffer.alloc(values.length * 2);
  values.forEach((v, i) => bytes.writeInt16LE(v, i * 2));
  return bytes.toString('base64');
}

const map: MapPreset = {
  version: 1,
  id: 'uji',
  name: 'Uji',
  sizeM: MAP_SIZE_M,
  origin: { lat: 0, lon: 0 },
  // A square of land in the south-west: x 100..600, z -800..-300.
  land: [
    [
      [100, -300],
      [600, -300],
      [600, -800],
      [100, -800],
    ],
  ],
  roads: [
    {
      points: [
        [200, -500],
        [500, -500],
      ],
      width: 10,
    },
  ],
  // 2 x 2 cells, row 0 = north: deep in the north, shallow in the south.
  depth: { cellM: MAP_SIZE_M / 2, cols: 2, rows: 2, valuesDm: encode([300, 300, 10, 10]) },
  anchorage: [],
  shippingLane: [],
  attribution: [],
};

const boxOf = (group: THREE.Group, name: string) => {
  const mesh = group.getObjectByName(name) as THREE.Mesh;
  mesh.geometry.computeBoundingBox();
  return mesh.geometry.boundingBox!;
};

describe('terrain layer', () => {
  it('places the land polygon where the map says, with its top at LAND_HEIGHT_M', () => {
    const terrain = createTerrain();
    terrain.setMap(map);
    const box = boxOf(terrain.object, 'land');
    expect(box.min.x).toBeCloseTo(100);
    expect(box.max.x).toBeCloseTo(600);
    expect(box.min.z).toBeCloseTo(-800);
    expect(box.max.z).toBeCloseTo(-300);
    expect(box.max.y).toBeCloseTo(LAND_HEIGHT_M);
    expect(box.min.y).toBeLessThan(0);
  });

  it('draws roads just above the land, as wide as given', () => {
    const terrain = createTerrain();
    terrain.setMap(map);
    const box = boxOf(terrain.object, 'roads');
    expect(box.min.y).toBeGreaterThan(LAND_HEIGHT_M);
    expect(box.max.z - box.min.z).toBeCloseTo(10);
    const roads = terrain.object.getObjectByName('roads') as THREE.Mesh;
    const normal = roads.geometry.getAttribute('normal');
    expect(normal.getY(0)).toBeCloseTo(1); // faces up
  });

  it('colors the deep north darker than the shallow south', () => {
    const terrain = createTerrain();
    terrain.setMap(map);
    const sea = terrain.object.getObjectByName('sea') as THREE.Mesh<
      THREE.BufferGeometry,
      THREE.MeshLambertMaterial
    >;
    const tex = sea.material.map as THREE.DataTexture;
    const data = tex.image.data as Uint8Array;
    // Texture row 0 is the south edge, the last row the north edge.
    const south = data[0]! + data[1]! + data[2]!;
    const north = data[8]! + data[9]! + data[10]!;
    expect(north).toBeLessThan(south);
  });

  it('falls back to the temporary land strip without a map', () => {
    const terrain = createTerrain();
    terrain.setMap(map);
    terrain.setMap(null);
    expect(terrain.object.getObjectByName('roads')).toBeUndefined();
    expect(boxOf(terrain.object, 'land').max.z).toBeCloseTo(0);
  });
});
