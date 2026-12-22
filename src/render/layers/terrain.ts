// Render layer: the ground, the sea, and the map's roads, from the map's
// heightmap (GameMap.terrain, docs/architecture.md "Terrain"). 1 unit = 1 m.
//
// - Ground: one mesh over the whole heightmap, one vertex per height
//   point. Vertex colors by height and slope (palette.ts TERRAIN): olive
//   green low land, dull brown hills, concrete grey where the ground was
//   flattened for the terminal.
// - Sea: a flat plane at y = 0 over the same grid. Its vertex colors come
//   from the depth under it: lighter near the coast. Ground under the sea
//   is hidden by it; sea depth has no rule in the game.
// - Roads: the access road (and any city road) as strips laid on the ground.
// - Design view: the same ground mesh with flat colors (sea included),
//   pressed almost flat below the design grid so hills never hide the plan,
//   plus contour lines (the 0 m line is the coast).
//
// setTerrain() swaps only the heights, after the sim flattened the ground
// under new structures (Snapshot.terrain).
import * as THREE from 'three';
import { MAP_BOUNDS, MAP_SIZE_M } from '../../shared/geometry';
import {
  GROUND_M,
  SEA_FLOOR_M,
  cellSizeM,
  colX,
  rowZ,
  sampleHeight,
  type Heightmap,
} from '../../shared/terrain/heightmap';
import type { GameMap, MapRoad } from '../../shared/types';
import { DESIGN, MAP_ROAD, SEA, TERRAIN } from '../palette';
import { cutBySeaMarks } from '../waterCut';

/** Height of flattened ground (where structures stand) above the sea surface, in meters. */
export const LAND_HEIGHT_M = GROUND_M;

const ROAD_LIFT_M = 0.3; // roads float this much above the ground (no flicker)
const ROAD_STEP_M = 20; // a road strip follows the ground at this spacing
const CONTOUR_STEP_M = 10; // contour lines on land every 10 m of height
const DESIGN_SCALE_Y = 0.02; // design view: heights pressed to 2% (max about 1 m)
const DESIGN_ROAD_Y_M = GROUND_M + 0.08; // design view: roads above the grid (LAND_HEIGHT_M + 0.05)
const DESIGN_LINE_Y_M = GROUND_M + 0.1; // design view: contour lines above the roads
const DEEP_M = -SEA_FLOOR_M; // at this depth the sea has SEA.deep
const BEACH_M = 1.8; // land below this is beach colored
const HILL_M = 30; // land at this height is fully upland colored
const STEEP_SLOPE = 0.25; // rise per meter where the ground is fully bare

export interface TerrainLayer {
  object: THREE.Group;
  /** Draws the map, or only the sea when map is null. */
  setMap(map: GameMap | null): void;
  /** New heights from the sim (after flattening). Roads stay. */
  setTerrain(terrain: Heightmap): void;
  /** Flat colors and contour lines (design view), or shaded colors (3D view). */
  setDesignMode(on: boolean): void;
  dispose(): void;
}

interface Built {
  ground: THREE.Mesh;
  sea: THREE.Mesh;
  roads: THREE.Mesh | null;
  contours: THREE.LineSegments;
  coast: THREE.LineSegments;
  shaded: Float32Array; // ground colors, 3D view
  flat: Float32Array; // ground colors, design view
}

export function createTerrain(): TerrainLayer {
  const group = new THREE.Group();
  group.name = 'terrain';

  const groundMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const seaMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  cutBySeaMarks(seaMat); // no sea inside a hull (render/waterCut.ts)
  const roadMat = new THREE.MeshLambertMaterial({ color: MAP_ROAD });
  const contourMat = new THREE.LineBasicMaterial({ color: DESIGN.contour });
  const coastMat = new THREE.LineBasicMaterial({ color: DESIGN.coast });
  // Design view: no light, so the colors stay flat.
  const groundFlatMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const roadFlatMat = new THREE.MeshBasicMaterial({ color: DESIGN.road });

  let designMode = false;
  let built: Built | null = null;
  let roads: readonly MapRoad[] = [];

  // Shown until a map arrives: plain sea.
  const emptyGeo = new THREE.PlaneGeometry(MAP_SIZE_M, MAP_SIZE_M);
  emptyGeo.rotateX(-Math.PI / 2);
  const emptySeaMat = new THREE.MeshLambertMaterial({ color: SEA.deep });
  cutBySeaMarks(emptySeaMat);
  const emptySea = new THREE.Mesh(emptyGeo, emptySeaMat);
  emptySea.position.set(
    (MAP_BOUNDS.minX + MAP_BOUNDS.maxX) / 2,
    0,
    (MAP_BOUNDS.minZ + MAP_BOUNDS.maxZ) / 2,
  );
  emptySea.name = 'sea';

  const clear = () => {
    group.remove(emptySea);
    if (!built) return;
    for (const obj of [built.ground, built.sea, built.roads, built.contours, built.coast]) {
      if (!obj) continue;
      group.remove(obj);
      obj.geometry.dispose();
    }
    built = null;
  };

  const applyMode = () => {
    if (!built) return;
    setColors(built.ground.geometry, designMode ? built.flat : built.shaded);
    built.ground.material = designMode ? groundFlatMat : groundMat;
    built.ground.scale.y = designMode ? DESIGN_SCALE_Y : 1;
    built.sea.visible = !designMode;
    if (built.roads) {
      built.roads.material = designMode ? roadFlatMat : roadMat;
      built.roads.scale.y = designMode ? 1e-3 : 1;
      built.roads.position.y = designMode ? DESIGN_ROAD_Y_M : 0;
    }
    built.contours.visible = designMode;
    built.coast.visible = designMode;
  };

  const build = (terrain: Heightmap) => {
    clear();
    const ground = new THREE.Mesh(
      gridGeometry(terrain, (h) => h),
      groundMat,
    );
    ground.name = 'ground';
    const sea = new THREE.Mesh(
      gridGeometry(terrain, () => 0),
      seaMat,
    );
    sea.name = 'sea';
    setColors(sea.geometry, seaColors(terrain));
    const roadGeo = roads.length > 0 ? roadGeometry(roads, terrain) : null;
    const roadMesh = roadGeo ? new THREE.Mesh(roadGeo, roadMat) : null;
    if (roadMesh) roadMesh.name = 'roads';
    const contours = new THREE.LineSegments(contourGeometry(terrain, false), contourMat);
    contours.name = 'contours';
    const coast = new THREE.LineSegments(contourGeometry(terrain, true), coastMat);
    coast.name = 'coastline';
    built = {
      ground,
      sea,
      roads: roadMesh,
      contours,
      coast,
      shaded: groundColors(terrain),
      flat: flatGroundColors(terrain),
    };
    group.add(ground, sea, contours, coast);
    if (roadMesh) group.add(roadMesh);
    applyMode();
  };

  const showEmpty = () => {
    clear();
    group.add(emptySea);
  };

  showEmpty();

  return {
    object: group,
    setMap(map) {
      roads = map?.roads ?? [];
      if (map) build(map.terrain);
      else showEmpty();
    },
    setTerrain(terrain) {
      build(terrain);
    },
    setDesignMode(on) {
      designMode = on;
      applyMode();
    },
    dispose() {
      clear();
      emptyGeo.dispose();
      (emptySea.material as THREE.Material).dispose();
      for (const m of [
        groundMat,
        seaMat,
        roadMat,
        contourMat,
        coastMat,
        groundFlatMat,
        roadFlatMat,
      ]) {
        m.dispose();
      }
    },
  };
}

function setColors(geo: THREE.BufferGeometry, colors: Float32Array): void {
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

/**
 * One vertex per height point, two triangles per cell, facing up. The
 * vertex y comes from yOf(height). Vertex index = row * size + col; row 0
 * is the north edge.
 */
function gridGeometry(hm: Heightmap, yOf: (h: number) => number): THREE.BufferGeometry {
  const n = hm.size;
  const pos = new Float32Array(n * n * 3);
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) {
      const i = row * n + col;
      pos[i * 3] = colX(hm, col);
      pos[i * 3 + 1] = yOf(hm.heights[i]!);
      pos[i * 3 + 2] = rowZ(hm, row);
    }
  }
  const index = new Uint32Array((n - 1) * (n - 1) * 6);
  let k = 0;
  for (let row = 0; row + 1 < n; row++) {
    for (let col = 0; col + 1 < n; col++) {
      const a = row * n + col; // north-west
      const b = a + 1; // north-east
      const c = a + n; // south-west
      const d = c + 1; // south-east
      // Counter-clockwise seen from above (+y): north is -z.
      index[k++] = a;
      index[k++] = c;
      index[k++] = b;
      index[k++] = b;
      index[k++] = c;
      index[k++] = d;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/** Largest rise per meter from a height point to its four neighbors. */
function slopeAt(hm: Heightmap, col: number, row: number): number {
  const n = hm.size;
  const h = hm.heights[row * n + col]!;
  let rise = 0;
  if (col > 0) rise = Math.max(rise, Math.abs(h - hm.heights[row * n + col - 1]!));
  if (col + 1 < n) rise = Math.max(rise, Math.abs(h - hm.heights[row * n + col + 1]!));
  if (row > 0) rise = Math.max(rise, Math.abs(h - hm.heights[(row - 1) * n + col]!));
  if (row + 1 < n) rise = Math.max(rise, Math.abs(h - hm.heights[(row + 1) * n + col]!));
  return rise / cellSizeM(hm);
}

/** True where this point and its four neighbors sit at the flattened ground height. */
function isFlattened(hm: Heightmap, col: number, row: number): boolean {
  const n = hm.size;
  const at = (c: number, r: number) =>
    c < 0 || r < 0 || c >= n || r >= n || hm.heights[r * n + c] === GROUND_M;
  return (
    at(col, row) && at(col - 1, row) && at(col + 1, row) && at(col, row - 1) && at(col, row + 1)
  );
}

function fill(hm: Heightmap, colorAt: (h: number, col: number, row: number) => THREE.Color) {
  const n = hm.size;
  const out = new Float32Array(n * n * 3);
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) {
      const i = row * n + col;
      const c = colorAt(hm.heights[i]!, col, row);
      out[i * 3] = c.r;
      out[i * 3 + 1] = c.g;
      out[i * 3 + 2] = c.b;
    }
  }
  return out;
}

/** 3D view ground colors (linear color space, like THREE.Color). */
export function groundColors(hm: Heightmap): Float32Array {
  const lowland = new THREE.Color(TERRAIN.lowland);
  const upland = new THREE.Color(TERRAIN.upland);
  const steep = new THREE.Color(TERRAIN.steep);
  const beach = new THREE.Color(TERRAIN.beach);
  const seabed = new THREE.Color(TERRAIN.seabed);
  const flat = new THREE.Color(TERRAIN.flat);
  const c = new THREE.Color();
  return fill(hm, (h, col, row) => {
    if (h < 0) return c.copy(seabed);
    if (isFlattened(hm, col, row)) return c.copy(flat);
    if (h < BEACH_M) return c.copy(beach);
    c.lerpColors(lowland, upland, Math.min(1, (h - BEACH_M) / (HILL_M - BEACH_M)));
    return c.lerp(steep, Math.min(1, slopeAt(hm, col, row) / STEEP_SLOPE));
  });
}

/** 3D view sea colors: lighter over shallow water. */
export function seaColors(hm: Heightmap): Float32Array {
  const shallow = new THREE.Color(SEA.shallow);
  const deep = new THREE.Color(SEA.deep);
  const c = new THREE.Color();
  return fill(hm, (h) => {
    const depth = Math.max(0, -h);
    return c.lerpColors(shallow, deep, Math.sqrt(Math.min(1, depth / DEEP_M)));
  });
}

/** Design view colors: sea, land, and flattened ground, no shading. */
export function flatGroundColors(hm: Heightmap): Float32Array {
  const land = new THREE.Color(DESIGN.land);
  const flat = new THREE.Color(DESIGN.flat);
  const sea = new THREE.Color(DESIGN.sea);
  return fill(hm, (h, col, row) => (h < 0 ? sea : isFlattened(hm, col, row) ? flat : land));
}

/**
 * Contour lines by marching squares: the coast (height 0) when coast is
 * true, else every CONTOUR_STEP_M on land. Shown only in the design view,
 * so all lie flat at DESIGN_LINE_Y_M.
 */
export function contourGeometry(hm: Heightmap, coast: boolean): THREE.BufferGeometry {
  const n = hm.size;
  const h = hm.heights;
  let top = 0;
  for (const v of h) top = Math.max(top, v);
  const levels: number[] = [];
  if (coast) levels.push(0);
  else for (let lv = CONTOUR_STEP_M; lv <= top; lv += CONTOUR_STEP_M) levels.push(lv);
  const pos: number[] = [];
  for (const level of levels) {
    const y = DESIGN_LINE_Y_M;
    for (let row = 0; row + 1 < n; row++) {
      for (let col = 0; col + 1 < n; col++) {
        // Corners: 0 north-west, 1 north-east, 2 south-east, 3 south-west.
        const cs = [
          [col, row],
          [col + 1, row],
          [col + 1, row + 1],
          [col, row + 1],
        ] as const;
        const hs = cs.map(([c, r]) => h[r * n + c]!);
        const crossings: [number, number][] = [];
        for (let e = 0; e < 4; e++) {
          const ha = hs[e]!;
          const hb = hs[(e + 1) % 4]!;
          if (ha >= level === hb >= level) continue;
          const t = (level - ha) / (hb - ha);
          const [ac, ar] = cs[e]!;
          const [bc, br] = cs[(e + 1) % 4]!;
          crossings.push([colX(hm, ac + (bc - ac) * t), rowZ(hm, ar + (br - ar) * t)]);
        }
        // Two crossings: one line. Four (a saddle): two lines, paired in order.
        for (let i = 0; i + 1 < crossings.length; i += 2) {
          const [ax, az] = crossings[i]!;
          const [bx, bz] = crossings[i + 1]!;
          pos.push(ax, y, az, bx, y, bz);
        }
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return geo;
}

/**
 * All roads in one geometry: each segment cut into pieces of at most
 * ROAD_STEP_M, every piece a flat strip laid on the ground under it, made
 * a little longer at both ends (half the width) so bends have no gaps.
 */
export function roadGeometry(roads: readonly MapRoad[], hm: Heightmap): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const yAt = (x: number, z: number) => Math.max(sampleHeight(hm, x, z), 0) + ROAD_LIFT_M;
  for (const road of roads) {
    const half = road.width / 2;
    for (let i = 0; i + 1 < road.points.length; i++) {
      const [ax, az] = road.points[i]!;
      const [bx, bz] = road.points[i + 1]!;
      const len = Math.hypot(bx - ax, bz - az);
      if (len === 0) continue;
      const ux = (bx - ax) / len;
      const uz = (bz - az) / len;
      const sx = -uz * half; // sideways: along rotated 90 degrees
      const sz = ux * half;
      const pieces = Math.max(1, Math.ceil(len / ROAD_STEP_M));
      for (let p = 0; p < pieces; p++) {
        const t0 = (len * p) / pieces - (p === 0 ? half : 0);
        const t1 = (len * (p + 1)) / pieces + (p === pieces - 1 ? half : 0);
        const x0 = ax + ux * t0;
        const z0 = az + uz * t0;
        const x1 = ax + ux * t1;
        const z1 = az + uz * t1;
        const y0 = yAt(x0, z0);
        const y1 = yAt(x1, z1);
        const base = positions.length / 3;
        // prettier-ignore
        positions.push(
          x0 + sx, y0, z0 + sz,
          x0 - sx, y0, z0 - sz,
          x1 - sx, y1, z1 - sz,
          x1 + sx, y1, z1 + sz,
        );
        // Two triangles, wound so they face up.
        indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}
