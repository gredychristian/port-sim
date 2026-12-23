// Geometry checks for the terrain layer. Runs without WebGL: only the
// meshes are built, nothing is drawn.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { heightmapFromLand } from '../../shared/terrain/coast';
import { flattenRect, GROUND_M, HEIGHTMAP_SIZE } from '../../shared/terrain/heightmap';
import type { GameMap } from '../../shared/types';
import { WATER_CUT_REF } from '../waterCut';
import { createTerrain, groundShade, LAND_HEIGHT_M, terrainColor } from './terrain';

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

/** A one-number vertex attribute at the vertex nearest to (x, z). */
function attrAt(mesh: THREE.Mesh, name: string, x: number, z: number): number {
  const pos = mesh.geometry.getAttribute('position');
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < pos.count; i++) {
    const d = Math.hypot(pos.getX(i) - x, pos.getZ(i) - z);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return mesh.geometry.getAttribute(name).getX(best);
}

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

  it('marks flattened ground for the concrete color and takes new heights from setTerrain', () => {
    const terrain = createTerrain();
    terrain.setMap(map);
    const flatAt = (mesh: THREE.Mesh) => attrAt(mesh, 'terrainFlat', 1000, -1000);
    expect(flatAt(meshOf(terrain.object, 'ground'))).toBe(0);
    const flat = { ...map.terrain, heights: map.terrain.heights.slice() };
    flattenRect(flat, { minX: 700, minZ: -1300, maxX: 1300, maxZ: -700 }, GROUND_M);
    terrain.setTerrain(flat);
    const ground = meshOf(terrain.object, 'ground');
    expect(flatAt(ground)).toBe(1);
    expect(ground.receiveShadow).toBe(true);
    expect(groundShade(flat).flat.some((f) => f === 1)).toBe(true);
    expect(boxOf(terrain.object, 'roads')).toBeDefined(); // the roads stay
  });

  it('blends the ground colors smoothly with height instead of stepping', () => {
    const grey = terrainColor(GROUND_M, 0, 1);
    expect(Math.abs(grey.r - grey.g)).toBeLessThan(0.02); // flattened: grey, not green
    const sand = terrainColor(0.5, 0, 0);
    const grass = terrainColor(5, 0, 0);
    expect(lightness(sand)).toBeGreaterThan(lightness(grass)); // pale sand by the water
    // From the seabed up to the grass the color moves in small steps, with no jump.
    let prev = terrainColor(-2, 0, 0);
    for (let h = -2; h <= 6; h += 0.1) {
      const c = terrainColor(h, 0, 0);
      expect(Math.abs(lightness(c) - lightness(prev))).toBeLessThan(0.06);
      prev = c;
    }
    // Between flattened and natural ground, a half-way blend.
    const half = lightness(terrainColor(5, 0, 0.5));
    expect(half).toBeGreaterThan(Math.min(lightness(grass), lightness(terrainColor(5, 0, 1))));
    expect(half).toBeLessThan(Math.max(lightness(grass), lightness(terrainColor(5, 0, 1))));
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

  it('draws the seabed cut by the waterplanes like the sea, and the land above it uncut', () => {
    const terrain = createTerrain();
    terrain.setMap(map);
    const ground = meshOf(terrain.object, 'ground');
    const under = meshOf(terrain.object, 'groundUnderwater');
    expect(under.geometry).toBe(ground.geometry); // one geometry, drawn twice
    expect(under.receiveShadow).toBe(true);
    const above = ground.material as THREE.Material;
    const below = under.material as THREE.Material;
    // Above the sea surface: no stencil, so a hill in front of a ship keeps no hole.
    expect(above.stencilWrite).toBe(false);
    expect(above.stencilFunc).toBe(THREE.AlwaysStencilFunc);
    // Below it: the sea's cut (render/waterCut.ts).
    const sea = meshOf(terrain.object, 'sea').material as THREE.Material;
    for (const m of [below, sea]) {
      expect(m.stencilWrite).toBe(true);
      expect(m.stencilRef).toBe(WATER_CUT_REF);
      expect(m.stencilFunc).toBe(THREE.NotEqualStencilFunc);
      expect(m.stencilZPass).toBe(THREE.KeepStencilOp);
    }
    // Each its own program, each dropping the other part's pixels.
    expect(above.customProgramCacheKey()).not.toBe(below.customProgramCacheKey());
    const fragmentOf = (m: THREE.Material) => {
      const lambert = THREE.ShaderLib.lambert;
      const shader = {
        uniforms: {},
        vertexShader: lambert.vertexShader,
        fragmentShader: lambert.fragmentShader,
      } as unknown as THREE.WebGLProgramParametersWithUniforms;
      m.onBeforeCompile(shader, undefined as unknown as THREE.WebGLRenderer);
      return shader.fragmentShader;
    };
    expect(fragmentOf(above)).toContain('if (vTerrainH < 0.0) discard;');
    expect(fragmentOf(below)).toContain('if (vTerrainH >= 0.0) discard;');
  });

  it('keeps one ground mesh in the design view, and both parts after setTerrain', () => {
    const terrain = createTerrain();
    terrain.setMap(map);
    terrain.setDesignMode(true);
    expect(meshOf(terrain.object, 'groundUnderwater').visible).toBe(false);
    // New heights in the design view: still one mesh shown.
    const flat = { ...map.terrain, heights: map.terrain.heights.slice() };
    flattenRect(flat, { minX: 700, minZ: -1300, maxX: 1300, maxZ: -700 }, GROUND_M);
    terrain.setTerrain(flat);
    expect(meshOf(terrain.object, 'groundUnderwater').visible).toBe(false);
    terrain.setDesignMode(false);
    const ground = meshOf(terrain.object, 'ground');
    const under = meshOf(terrain.object, 'groundUnderwater');
    expect(under.visible).toBe(true);
    expect(under.geometry).toBe(ground.geometry); // the new heights
    expect(under.receiveShadow).toBe(true);
    const count = (name: string) => terrain.object.children.filter((o) => o.name === name).length;
    expect(count('ground')).toBe(1);
    expect(count('groundUnderwater')).toBe(1);
  });

  it('frees both ground parts on dispose', () => {
    const terrain = createTerrain();
    terrain.setMap(map);
    const ground = meshOf(terrain.object, 'ground');
    const under = meshOf(terrain.object, 'groundUnderwater');
    const freed: string[] = [];
    ground.geometry.addEventListener('dispose', () => freed.push('geometry'));
    (ground.material as THREE.Material).addEventListener('dispose', () => freed.push('above'));
    (under.material as THREE.Material).addEventListener('dispose', () => freed.push('below'));
    terrain.dispose();
    expect(freed.sort()).toEqual(['above', 'below', 'geometry']);
    expect(terrain.object.getObjectByName('groundUnderwater')).toBeUndefined();
  });

  it('shows only the sea without a map', () => {
    const terrain = createTerrain();
    terrain.setMap(map);
    terrain.setMap(null);
    expect(terrain.object.getObjectByName('ground')).toBeUndefined();
    expect(terrain.object.getObjectByName('groundUnderwater')).toBeUndefined();
    expect(terrain.object.getObjectByName('roads')).toBeUndefined();
    expect(terrain.object.getObjectByName('sea')).toBeDefined();
  });
});
