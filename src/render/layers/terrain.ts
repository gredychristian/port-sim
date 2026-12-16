// Render layer: land, existing roads, and sea, from the map preset
// (src/data/maps/<id>.json, made by tools/build-map). 1 unit = 1 m.
//
// - Sea: one flat plane over the whole map (MAP_SIZE_M square). Its color comes from a
//   small texture made from the depth grid: the deeper, the darker.
// - Land: the land polygons, raised LAND_HEIGHT_M above the sea.
// - Roads: flat grey strips just above the land.
// - Coastline: dark lines around the land, shown only in the design view
//   (masterplan look, GDD 4.5).
//
// Until the map arrives (or when the preset has not been built yet) the
// old temporary shapes are shown: a plain sea and a grey land strip along
// the south edge.
import * as THREE from 'three';
import { MAP_BOUNDS, MAP_SIZE_M } from '../../shared/geometry';
import { decodeDepthDm } from '../../shared/map';
import type { MapPreset, MapRoad } from '../../shared/types';

const SEA_COLOR = 0x1d3b5a; // dark blue (GDD 7.1), also the deepest sea
const SHALLOW_COLOR = 0x6fb0c8; // light blue for very shallow water
const DEEP_M = 20; // at this depth and deeper the sea has SEA_COLOR
const LAND_COLOR = 0x9c9fa3; // concrete grey (GDD 7.1)
const ROAD_COLOR = 0x5f6368; // darker grey than the land
const ROAD_LIFT_M = 0.3; // roads float this much above the land (no flicker)
const COAST_COLOR = 0x2b3035; // coastline in the design view

/** Height of the land top above the sea surface (y = 0), in meters. */
export const LAND_HEIGHT_M = 2;

const LAND_BOTTOM_M = -1; // land sides go a bit below the sea, so there is no gap
const TEMP_LAND_DEPTH_M = 2500; // temporary strip, north-south size

export interface TerrainLayer {
  object: THREE.Group;
  /** Draws the map, or the temporary shapes when map is null. */
  setMap(map: MapPreset | null): void;
  /** Shows the coastline lines (design view) or hides them (3D view). */
  setDesignMode(on: boolean): void;
  dispose(): void;
}

export function createTerrain(): TerrainLayer {
  const group = new THREE.Group();
  group.name = 'terrain';

  // PlaneGeometry lies in the XY plane; rotate it flat onto XZ (facing up).
  // After the rotation, texture v = 0 is the south edge and u = 0 the west.
  const seaGeo = new THREE.PlaneGeometry(MAP_SIZE_M, MAP_SIZE_M);
  seaGeo.rotateX(-Math.PI / 2);
  const seaMat = new THREE.MeshLambertMaterial({ color: SEA_COLOR });
  const sea = new THREE.Mesh(seaGeo, seaMat);
  sea.position.set(
    (MAP_BOUNDS.minX + MAP_BOUNDS.maxX) / 2,
    0,
    (MAP_BOUNDS.minZ + MAP_BOUNDS.maxZ) / 2,
  );
  sea.name = 'sea';
  group.add(sea);

  const landMat = new THREE.MeshLambertMaterial({ color: LAND_COLOR });
  const roadMat = new THREE.MeshLambertMaterial({ color: ROAD_COLOR });
  const coastMat = new THREE.LineBasicMaterial({ color: COAST_COLOR });
  let designMode = false;

  // Meshes that change with the map. Removed and freed on every setMap().
  let mapMeshes: (THREE.Mesh | THREE.LineSegments)[] = [];
  let depthTexture: THREE.DataTexture | null = null;

  const clear = () => {
    for (const mesh of mapMeshes) {
      group.remove(mesh);
      mesh.geometry.dispose();
    }
    mapMeshes = [];
    depthTexture?.dispose();
    depthTexture = null;
    seaMat.map = null;
    seaMat.color.set(SEA_COLOR);
    seaMat.needsUpdate = true;
  };

  const add = (mesh: THREE.Mesh | THREE.LineSegments, name: string) => {
    mesh.name = name;
    group.add(mesh);
    mapMeshes.push(mesh);
  };

  const setMap = (map: MapPreset | null) => {
    clear();
    if (!map) {
      add(new THREE.Mesh(temporaryLandGeometry(), landMat), 'land');
      return;
    }
    depthTexture = makeDepthTexture(map);
    seaMat.map = depthTexture;
    seaMat.color.set(0xffffff); // the texture gives the color
    seaMat.needsUpdate = true;
    if (map.land.length > 0) add(new THREE.Mesh(landGeometry(map), landMat), 'land');
    if (map.roads.length > 0) add(new THREE.Mesh(roadGeometry(map.roads), roadMat), 'roads');
    if (map.land.length > 0) {
      const coast = new THREE.LineSegments(coastGeometry(map), coastMat);
      coast.visible = designMode;
      add(coast, 'coastline');
    }
  };

  setMap(null);

  return {
    object: group,
    setMap,
    setDesignMode(on) {
      designMode = on;
      for (const obj of mapMeshes) if (obj.name === 'coastline') obj.visible = on;
    },
    dispose() {
      clear();
      seaGeo.dispose();
      seaMat.dispose();
      landMat.dispose();
      roadMat.dispose();
      coastMat.dispose();
    },
  };
}

/** Temporary land: a thin box along the south edge (Task 5), used until a map exists. */
function temporaryLandGeometry(): THREE.BufferGeometry {
  const thickness = LAND_HEIGHT_M - LAND_BOTTOM_M;
  const geo = new THREE.BoxGeometry(MAP_SIZE_M, thickness, TEMP_LAND_DEPTH_M);
  geo.translate(
    (MAP_BOUNDS.minX + MAP_BOUNDS.maxX) / 2,
    LAND_BOTTOM_M + thickness / 2,
    MAP_BOUNDS.maxZ - TEMP_LAND_DEPTH_M / 2,
  );
  return geo;
}

/**
 * One texel per depth cell. The grid stores row 0 at the north edge, but
 * texture row 0 is v = 0, the south edge, so the rows are flipped here.
 */
function makeDepthTexture(map: MapPreset): THREE.DataTexture {
  const { cols, rows } = map.depth;
  const depthDm = decodeDepthDm(map.depth);
  const shallow = new THREE.Color(SHALLOW_COLOR);
  const deep = new THREE.Color(SEA_COLOR);
  const c = new THREE.Color();
  const data = new Uint8Array(cols * rows * 4);
  for (let row = 0; row < rows; row++) {
    const texRow = rows - 1 - row;
    for (let col = 0; col < cols; col++) {
      const depthM = Math.max(0, (depthDm[row * cols + col] ?? 0) / 10);
      // Square root: more color steps in shallow water, where they matter
      // for building quays.
      const t = Math.sqrt(Math.min(depthM / DEEP_M, 1));
      c.lerpColors(shallow, deep, t);
      const i = (texRow * cols + col) * 4;
      // Store sRGB bytes, like an image file.
      data[i] = Math.round(c.r * 255);
      data[i + 1] = Math.round(c.g * 255);
      data[i + 2] = Math.round(c.b * 255);
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, cols, rows, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter; // smooth between cells
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Land polygons raised into flat slabs. A Shape lies in the XY plane:
 * shape point (x, -z), extruded along +Z, then rotated so +Z becomes up.
 */
function landGeometry(map: MapPreset): THREE.BufferGeometry {
  const shapes = map.land.map(
    (ring) => new THREE.Shape(ring.map(([x, z]) => new THREE.Vector2(x, -z))),
  );
  const thickness = LAND_HEIGHT_M - LAND_BOTTOM_M;
  const geo = new THREE.ExtrudeGeometry(shapes, {
    depth: thickness,
    bevelEnabled: false,
    curveSegments: 1,
  });
  geo.rotateX(-Math.PI / 2); // shape (x, y, depth) -> world (x, depth, -y) = (x, up, z)
  geo.translate(0, LAND_BOTTOM_M, 0);
  return geo;
}

/** Every land polygon's edge as a line, just above the land top. */
function coastGeometry(map: MapPreset): THREE.BufferGeometry {
  const y = LAND_HEIGHT_M + 0.1;
  const pos: number[] = [];
  for (const ring of map.land) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, az] = ring[j]!;
      const [bx, bz] = ring[i]!;
      pos.push(ax, y, az, bx, y, bz);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return geo;
}

/**
 * All roads in one geometry: a flat rectangle per segment, made a little
 * longer at both ends (by half the width) so the bends have no gaps.
 */
function roadGeometry(roads: MapRoad[]): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const y = LAND_HEIGHT_M + ROAD_LIFT_M;
  for (const road of roads) {
    const half = road.width / 2;
    for (let i = 0; i + 1 < road.points.length; i++) {
      const [ax, az] = road.points[i]!;
      const [bx, bz] = road.points[i + 1]!;
      const len = Math.hypot(bx - ax, bz - az);
      if (len === 0) continue;
      const dx = ((bx - ax) / len) * half; // along the road, half width long
      const dz = ((bz - az) / len) * half;
      const sx = -dz; // sideways: along rotated 90 degrees
      const sz = dx;
      const base = positions.length / 3;
      // prettier-ignore
      positions.push(
        ax - dx + sx, y, az - dz + sz,
        ax - dx - sx, y, az - dz - sz,
        bx + dx - sx, y, bz + dz - sz,
        bx + dx + sx, y, bz + dz + sz,
      );
      // Two triangles, wound so they face up.
      indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}
