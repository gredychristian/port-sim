// Geometry checks for the terrain layer. Runs without WebGL: only the
// meshes are built, nothing is drawn.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { heightmapFromLand } from '../../shared/terrain/coast';
import { flattenRect, GROUND_M, HEIGHTMAP_SIZE } from '../../shared/terrain/heightmap';
import type { GameMap } from '../../shared/types';
import { createTerrain, LAND_HEIGHT_M } from './terrain';

// Land in the south-west, x 0..2000, z -2000..0, 5 m high; the rest is sea.
const map: GameMap = {
  id: 'uji',
  name: 'Uji',
  sizeM: 15000,
  terrain: heightmapFromLand([
    [
      { x: -1000, z: 1000 },
      { x: 2000, z: 1000 },
      { x: 2000, z: -2000 },
      { x: -1000, z: -2000 },
    ],
  ]),
  roads: [
    {
      points: [
        [500, -1500],
        [500, -100],
      ],
      width: 10,
    },
  ],
  attribution: [],
};

const meshOf = (group: THREE.Group, name: string) => group.getObjectByName(name) as THREE.Mesh;

const boxOf = (group: THREE.Group, name: string) => {
  const mesh = meshOf(group, name);
  mesh.geometry.computeBoundingBox();
  return mesh.geometry.boundingBox!;
};

/** The color of the vertex nearest to (x, z). */
function colorAt(mesh: THREE.Mesh, x: number, z: number): THREE.Color {
  const pos = mesh.geometry.getAttribute('position');
  const color = mesh.geometry.getAttribute('color');
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < pos.count; i++) {
    const d = Math.hypot(pos.getX(i) - x, pos.getZ(i) - z);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return new THREE.Color(color.getX(best), color.getY(best), color.getZ(best));
}

const lightness = (c: THREE.Color) => c.r + c.g + c.b;

describe('terrain layer', () => {
  it('has one ground vertex per height point, at the height of the heightmap', () => {
    const terrain = createTerrain();
    terrain.setMap(map);
    const ground = meshOf(terrain.object, 'ground');
    expect(ground.geometry.getAttribute('position').count).toBe(HEIGHTMAP_SIZE ** 2);
    const box = boxOf(terrain.object, 'ground');
    expect(box.max.y).toBeCloseTo(5);
    expect(box.min.y).toBeLessThan(0);
    expect(box.min.x).toBeCloseTo(0);
    expect(box.max.x).toBeCloseTo(15000);
    expect(box.min.z).toBeCloseTo(-15000);
    expect(box.max.z).toBeCloseTo(0);
    expect(ground.geometry.getAttribute('normal').getY(0)).toBeCloseTo(1); // faces up
  });

  it('has a flat sea at y = 0, lighter near the coast than out at sea', () => {
    const terrain = createTerrain();
    terrain.setMap(map);
    const box = boxOf(terrain.object, 'sea');
    expect(box.min.y).toBe(0);
    expect(box.max.y).toBe(0);
    const sea = meshOf(terrain.object, 'sea');
    expect(lightness(colorAt(sea, 2050, -1000))).toBeGreaterThan(
      lightness(colorAt(sea, 8000, -8000)),
    );
  });

  it('draws roads just above the ground, as wide as given', () => {
    const terrain = createTerrain();
    terrain.setMap(map);
    const box = boxOf(terrain.object, 'roads');
    expect(box.min.y).toBeGreaterThan(0);
    expect(box.max.x - box.min.x).toBeCloseTo(10);
    const roads = meshOf(terrain.object, 'roads');
    expect(roads.geometry.getAttribute('normal').getY(0)).toBeCloseTo(1); // faces up
  });

  it('colors flattened ground grey and takes new heights from setTerrain', () => {
    const terrain = createTerrain();
    terrain.setMap(map);
    const before = colorAt(meshOf(terrain.object, 'ground'), 1000, -1000);
    const flat = { ...map.terrain, heights: map.terrain.heights.slice() };
    flattenRect(flat, { minX: 700, minZ: -1300, maxX: 1300, maxZ: -700 }, GROUND_M);
    terrain.setTerrain(flat);
    const ground = meshOf(terrain.object, 'ground');
    const after = colorAt(ground, 1000, -1000);
    expect(after.equals(before)).toBe(false);
    expect(Math.abs(after.r - after.g)).toBeLessThan(0.02); // grey, not green
    expect(boxOf(terrain.object, 'roads')).toBeDefined(); // the roads stay
  });

  it('shows flat colors and contour lines in the design view, under the design grid', () => {
    const terrain = createTerrain();
    terrain.setMap(map);
    const coast = terrain.object.getObjectByName('coastline') as THREE.LineSegments;
    expect(coast.visible).toBe(false);
    terrain.setDesignMode(true);
    expect(coast.visible).toBe(true);
    expect(coast.geometry.getAttribute('position').count).toBeGreaterThan(0);
    expect(meshOf(terrain.object, 'sea').visible).toBe(false);
    const ground = meshOf(terrain.object, 'ground');
    expect(ground.material).toBeInstanceOf(THREE.MeshBasicMaterial);
    expect(5 * ground.scale.y).toBeLessThan(LAND_HEIGHT_M);
    terrain.setDesignMode(false);
    expect(ground.scale.y).toBe(1);
    expect(meshOf(terrain.object, 'sea').visible).toBe(true);
  });

  it('shows only the sea without a map', () => {
    const terrain = createTerrain();
    terrain.setMap(map);
    terrain.setMap(null);
    expect(terrain.object.getObjectByName('ground')).toBeUndefined();
    expect(terrain.object.getObjectByName('roads')).toBeUndefined();
    expect(terrain.object.getObjectByName('sea')).toBeDefined();
  });
});
