// Render layer: built structures (GDD 4.2): the test box of the design
// mode, quays, trestles, yard blocks, roads, and gates.
//
// 3D view: plain low-poly concrete. A quay is a solid block from the sea
// floor to just above the land; a trestle is a deck on rows of piles. A
// yard block is a flat paved slab with its slot grid painted on, a darker
// drive lane along one side, and an edge colored by its use (import teal,
// export orange). A road is a thin asphalt strip with a dashed white
// center line (two-way) or white arrows (one-way, pointing the way to
// drive). A gate is a slab under a flat canopy roof: low walls close its
// two long sides, islands with a booth split it into lanes along the
// driving direction, and both ends are open (where the roads join).
// Design view (masterplan): the same shapes seen from above with a dark
// outline, and a blue line on the berthing front of each quay. Structures
// the plan will demolish are red, the selected one has an orange outline,
// a yard block whose use the plan changes shows its new use color, and a
// gate shows its lanes as white lines along the driving direction.
// There are few structures, so each is its own mesh, rebuilt on change.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { quayFront } from '../../shared/berth';
import {
  YARD_ROW_WIDTH_M,
  YARD_SLOT_LENGTH_M,
  angleToDir,
  rectCorners,
} from '../../shared/geometry';
import { shapePolygon } from '../../shared/plan';
import type {
  BuildRules,
  ContainerFlow,
  MapPreset,
  RoadShape,
  Structure,
  StructureShape,
  Vec2,
  YardBlockShape,
  YardRules,
} from '../../shared/types';
import { centerLine } from '../../shared/roadGraph';
import { yardLayout } from '../../shared/yard';
import { LAND_HEIGHT_M } from './terrain';

const TEST_BOX_HEIGHT_M = 3;
const QUAY_TOP_M = LAND_HEIGHT_M + 0.5; // a little above the land, so it shows where it overlaps
const TRESTLE_TOP_M = LAND_HEIGHT_M + 0.4;
const TRESTLE_DECK_M = 1.2; // deck thickness
const UNDERWATER_M = -4; // quay walls and piles reach this far down (the sea is y = 0)
const PILE_SIZE_M = 0.9;
const PILE_SPACING_M = 20;
const PILE_INSET_M = 1.5; // piles stand this far in from the deck edge
// Yard slab: a little above the city roads of the map (terrain.ts lifts
// them 0.3 m), so a road under a block does not show through. Containers
// put in a built block should stand on this top (structureTopY).
const YARD_TOP_M = LAND_HEIGHT_M + 0.4;
const YARD_SLAB_M = 0.6;
const YARD_EDGE_M = 2; // width of the use-colored edge strip
// Roads: just above the city roads of the map (0.3 m), just below yard slabs.
const ROAD_TOP_M = LAND_HEIGHT_M + 0.35;
const ROAD_SLAB_M = 0.3;
const ROAD_DASH_M = 3; // center line: 3 m dash, 6 m gap
const ROAD_DASH_GAP_M = 6;
const ROAD_ARROW_SPACING_M = 25; // one-way arrows
const GATE_ROOF_BOTTOM_M = LAND_HEIGHT_M + 6.5; // room for a truck with a high-cube container
const GATE_ROOF_M = 0.8;
const GATE_POST_M = 0.6;
const GATE_LANE_M = 6; // lane width: an island with a booth between two lanes
const GATE_WALL_M = 0.4; // side wall thickness
const GATE_WALL_H_M = 2.5;
const GATE_ISLAND_M = 1.2; // island width
const GATE_ISLAND_H_M = 0.35;
const GATE_ISLAND_INSET_M = 3; // islands stop this far from the open ends
const GATE_BOOTH = { length: 2.4, width: 1.2, height: 2.6 };

const COLORS: Record<StructureShape['type'], number> = {
  testBox: 0xc9c6bf,
  quay: 0xb9b5ac,
  trestle: 0xc4c0b8,
  yardBlock: 0x8f9398,
  road: 0x4a4e53,
  gate: 0x5b7fa6,
};
const ROAD_MARK_COLOR = 0xf5f5f0;
/** Edge of a yard block, by its use. */
export const YARD_USE_COLORS: Record<ContainerFlow, number> = {
  import: 0x1e8c7e,
  export: 0xd9822b,
};
const YARD_LANE_COLOR = 0x6d7176;
const YARD_GRID_COLOR = 0xf2f2f2;
const DEMOLISH_COLOR = 0xe8a39d; // red tint: will be demolished by the plan
const OUTLINE_COLOR = 0x2b3035;
const DEMOLISH_OUTLINE_COLOR = 0xc0392b;
const SELECTED_OUTLINE_COLOR = 0xe08a00;
/** Berthing front of a quay in the design view. */
export const QUAY_FRONT_COLOR = 0x1d5fb4;

/** Height of a structure's top, for outlines drawn on it. */
export function structureTopY(shape: StructureShape): number {
  switch (shape.type) {
    case 'testBox':
      return LAND_HEIGHT_M + TEST_BOX_HEIGHT_M;
    case 'quay':
      return QUAY_TOP_M;
    case 'trestle':
      return TRESTLE_TOP_M;
    case 'yardBlock':
      return YARD_TOP_M;
    case 'road':
      return ROAD_TOP_M;
    case 'gate':
      return GATE_ROOF_BOTTOM_M + GATE_ROOF_M;
  }
}

export interface StructureLayer {
  object: THREE.Group;
  /** Replaces all structures (from getFullState or a snapshot). */
  setStructures(list: readonly Structure[]): void;
  /** Map and rules, needed to find each quay's front. Call before setStructures. */
  setWorld(map: MapPreset | null, rules: BuildRules): void;
  /** Masterplan look (outlines, quay fronts, plan marks) on or off. */
  setDesignMode(on: boolean): void;
  /**
   * Plan marks in the design view: structures to demolish, the selected
   * one, and the new use of yard blocks whose use the plan changes.
   */
  setMarks(
    demolishIds: ReadonlySet<number>,
    selectedId: number | null,
    newUses: ReadonlyMap<number, ContainerFlow>,
  ): void;
  /** The container yard (yard block) under the cursor in the 3D view, or null. */
  pick(raycaster: THREE.Raycaster): number | null;
  /** The object selected in the 3D view: a container yard among them gets an orange outline. */
  setHighlight(id: number | null): void;
  dispose(): void;
}

interface Drawn {
  id: number;
  type: StructureShape['type'];
  mesh: THREE.Mesh;
  lines: THREE.LineSegments; // outline
  front: THREE.Line | null; // quay front (design view only)
  yard: YardParts | null;
  marks: THREE.LineSegments | null; // road markings
  lanes: THREE.LineSegments | null; // gate lanes (design view only)
}

export function createStructureLayer(): StructureLayer {
  const group = new THREE.Group();
  group.name = 'structures';

  const mats = Object.fromEntries(
    Object.entries(COLORS).map(([type, color]) => [type, new THREE.MeshLambertMaterial({ color })]),
  ) as Record<StructureShape['type'], THREE.MeshLambertMaterial>;
  const demolishMat = new THREE.MeshLambertMaterial({ color: DEMOLISH_COLOR });
  const outlineMat = new THREE.LineBasicMaterial({ color: OUTLINE_COLOR });
  const demolishOutlineMat = new THREE.LineBasicMaterial({ color: DEMOLISH_OUTLINE_COLOR });
  const selectedOutlineMat = new THREE.LineBasicMaterial({ color: SELECTED_OUTLINE_COLOR });
  const frontMat = new THREE.LineBasicMaterial({ color: QUAY_FRONT_COLOR });
  const yardMats = createYardMaterials();
  const roadMarkMat = createRoadMarkMaterial();

  let drawn: Drawn[] = [];
  let designMode = false;
  let demolish: ReadonlySet<number> = new Set();
  let selected: number | null = null;
  let highlight: number | null = null; // selected in the 3D view
  let newUses: ReadonlyMap<number, ContainerFlow> = new Map();
  let map: MapPreset | null = null;
  let rules: BuildRules | null = null;

  const clear = () => {
    for (const d of drawn) {
      group.remove(d.mesh, d.lines);
      d.mesh.geometry.dispose();
      d.lines.geometry.dispose();
      if (d.front) {
        group.remove(d.front);
        d.front.geometry.dispose();
      }
      if (d.yard) {
        group.remove(d.yard.object);
        disposeYardParts(d.yard);
      }
      if (d.marks) {
        group.remove(d.marks);
        d.marks.geometry.dispose();
      }
      if (d.lanes) {
        group.remove(d.lanes);
        d.lanes.geometry.dispose();
      }
    }
    drawn = [];
  };

  const applyLook = () => {
    for (const d of drawn) {
      const marked = designMode && demolish.has(d.id);
      d.mesh.material = marked ? demolishMat : mats[d.type];
      const picked3d = !designMode && d.id === highlight;
      d.lines.visible = designMode || picked3d;
      d.lines.material =
        d.id === selected || picked3d
          ? selectedOutlineMat
          : marked
            ? demolishOutlineMat
            : outlineMat;
      if (d.front) d.front.visible = designMode;
      if (d.lanes) d.lanes.visible = designMode;
      if (d.yard) {
        const use = (designMode && newUses.get(d.id)) || d.yard.use;
        d.yard.edge.material = yardMats.edge[use];
      }
    }
  };

  return {
    object: group,
    setWorld(m, r) {
      map = m;
      rules = r;
    },
    setStructures(list) {
      clear();
      for (const s of list) {
        const mesh = new THREE.Mesh(structureGeometry(s), mats[s.type]);
        mesh.name = `structure-${s.id}`;
        const lines = outline(shapePolygon(s), structureTopY(s) + 0.05);
        lines.visible = false;
        let front: THREE.Line | null = null;
        if (s.type === 'quay' && map && rules) {
          front = quayFrontLine(s, map, rules, structureTopY(s) + 0.1, frontMat);
          group.add(front);
        }
        let yard: YardParts | null = null;
        if (s.type === 'yardBlock' && rules) {
          yard = yardParts(s, rules.yard, YARD_TOP_M, yardMats);
          group.add(yard.object);
        }
        let marks: THREE.LineSegments | null = null;
        if (s.type === 'road') {
          marks = roadMarkings(s, ROAD_TOP_M + 0.05, roadMarkMat);
          group.add(marks);
        }
        let lanes: THREE.LineSegments | null = null;
        if (s.type === 'gate') {
          lanes = gateLaneLines(s, structureTopY(s) + 0.1, roadMarkMat);
          group.add(lanes);
        }
        group.add(mesh, lines);
        drawn.push({ id: s.id, type: s.type, mesh, lines, front, yard, marks, lanes });
      }
      applyLook();
    },
    setDesignMode(on) {
      designMode = on;
      applyLook();
    },
    setMarks(ids, id, uses) {
      demolish = ids;
      selected = id;
      newUses = uses;
      applyLook();
    },
    pick(raycaster) {
      const yards = drawn.filter((d) => d.type === 'yardBlock').map((d) => d.mesh);
      const hit = raycaster.intersectObjects(yards, false)[0];
      return hit ? (drawn.find((d) => d.mesh === hit.object)?.id ?? null) : null;
    },
    setHighlight(id) {
      highlight = id;
      applyLook();
    },
    dispose() {
      clear();
      for (const m of Object.values(mats)) m.dispose();
      demolishMat.dispose();
      outlineMat.dispose();
      demolishOutlineMat.dispose();
      selectedOutlineMat.dispose();
      frontMat.dispose();
      roadMarkMat.dispose();
      disposeYardMaterials(yardMats);
    },
  };
}

/** The 3D shape of a structure, in world position. */
function structureGeometry(s: StructureShape): THREE.BufferGeometry {
  switch (s.type) {
    case 'testBox':
      return placed(
        new THREE.BoxGeometry(s.lengthM, TEST_BOX_HEIGHT_M, s.widthM),
        s,
        LAND_HEIGHT_M,
      );
    case 'quay': {
      const h = QUAY_TOP_M - UNDERWATER_M;
      return placed(new THREE.BoxGeometry(s.lengthM, h, s.widthM), s, UNDERWATER_M);
    }
    case 'trestle':
      return trestleGeometry(s);
    case 'yardBlock':
      return placed(
        new THREE.BoxGeometry(s.lengthM, YARD_SLAB_M, s.widthM),
        s,
        YARD_TOP_M - YARD_SLAB_M,
      );
    case 'road':
      return placed(
        new THREE.BoxGeometry(s.lengthM, ROAD_SLAB_M, s.widthM),
        s,
        ROAD_TOP_M - ROAD_SLAB_M,
      );
    case 'gate':
      return gateGeometry(s);
  }
}

/** Lane dividers of a gate, measured across it from its center line (meters, left positive). */
function gateDividers(widthM: number): number[] {
  const lanes = Math.max(1, Math.round(widthM / GATE_LANE_M));
  const out: number[] = [];
  for (let i = 1; i < lanes; i++) out.push(-widthM / 2 + (widthM * i) / lanes);
  return out;
}

/**
 * A gate: a flat slab and a canopy roof over the whole footprint. Low
 * walls close the two long sides, with a post at each corner. Between the
 * lanes, islands run along the driving direction, each with a booth and a
 * post in the middle. Both ends stay open: trucks drive in and out there.
 */
function gateGeometry(s: StructureShape): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const box = (lx: number, h: number, wz: number, x: number, bottom: number, z: number) => {
    const g = new THREE.BoxGeometry(lx, h, wz);
    g.translate(x, bottom + h / 2, z);
    parts.push(g);
  };
  const halfL = s.lengthM / 2;
  const halfW = s.widthM / 2;
  box(s.lengthM, ROAD_SLAB_M, s.widthM, 0, ROAD_TOP_M - ROAD_SLAB_M, 0); // slab
  box(s.lengthM, GATE_ROOF_M, s.widthM, 0, GATE_ROOF_BOTTOM_M, 0); // roof
  const postH = GATE_ROOF_BOTTOM_M - ROAD_TOP_M;
  for (const z of [-halfW + GATE_WALL_M / 2, halfW - GATE_WALL_M / 2]) {
    box(s.lengthM, GATE_WALL_H_M, GATE_WALL_M, 0, ROAD_TOP_M, z); // side wall
    for (const x of [-halfL + GATE_POST_M / 2, halfL - GATE_POST_M / 2]) {
      box(GATE_POST_M, postH, GATE_POST_M, x, ROAD_TOP_M, z); // corner post
    }
  }
  const islandL = Math.max(GATE_BOOTH.length, s.lengthM - 2 * GATE_ISLAND_INSET_M);
  for (const z of gateDividers(s.widthM)) {
    box(islandL, GATE_ISLAND_H_M, GATE_ISLAND_M, 0, ROAD_TOP_M, z);
    const top = ROAD_TOP_M + GATE_ISLAND_H_M;
    box(GATE_BOOTH.length, GATE_BOOTH.height, GATE_BOOTH.width, 0, top, z);
    box(GATE_POST_M, GATE_ROOF_BOTTOM_M - top, GATE_POST_M, GATE_BOOTH.length, top, z);
  }
  const geo = mergeGeometries(parts)!;
  for (const p of parts) p.dispose();
  geo.rotateY(s.rotation);
  geo.translate(s.center.x, 0, s.center.z);
  return geo;
}

/**
 * Lanes of a gate as white lines at height y, for the design view (seen
 * from above, the roof hides the islands): the lane dividers and both
 * side walls, along the driving direction. The open ends have no line.
 */
export function gateLaneLines(
  s: StructureShape,
  y: number,
  material: THREE.LineBasicMaterial,
): THREE.LineSegments {
  const along = angleToDir(s.rotation);
  const left = angleToDir(s.rotation + Math.PI / 2);
  const at = (t: number, u: number): [number, number, number] => [
    s.center.x + along.x * t + left.x * u,
    y,
    s.center.z + along.z * t + left.z * u,
  ];
  const halfL = s.lengthM / 2;
  const pts: number[] = [];
  for (const u of [-s.widthM / 2, ...gateDividers(s.widthM), s.widthM / 2]) {
    pts.push(...at(-halfL, u), ...at(halfL, u));
  }
  // Short arrows at both ends, pointing out: trucks pass both ways.
  const arm = Math.min(3, s.widthM / 8);
  for (const sign of [-1, 1]) {
    const tip = sign * (halfL - 1);
    pts.push(...at(tip, 0), ...at(tip - sign * arm, arm));
    pts.push(...at(tip, 0), ...at(tip - sign * arm, -arm));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  return new THREE.LineSegments(geo, material);
}

// ---- Road markings (also used by the plan preview) ----

export function createRoadMarkMaterial(): THREE.LineBasicMaterial {
  return new THREE.LineBasicMaterial({ color: ROAD_MARK_COLOR });
}

/**
 * White lines painted on a road at height y: a dashed center line on a
 * two-way road, arrows pointing from end A to end B on a one-way road.
 */
export function roadMarkings(
  s: RoadShape,
  y: number,
  material: THREE.LineBasicMaterial,
): THREE.LineSegments {
  const [a] = centerLine(s);
  const along = angleToDir(s.rotation);
  const left = angleToDir(s.rotation + Math.PI / 2);
  // A point t meters along the center line from A and u meters to the left.
  const at = (t: number, u: number): [number, number, number] => [
    a.x + along.x * t + left.x * u,
    y,
    a.z + along.z * t + left.z * u,
  ];
  const pts: number[] = [];
  if (s.oneWay) {
    const arm = Math.min(s.widthM * 0.3, 3); // half the arrow width
    const count = Math.max(1, Math.floor(s.lengthM / ROAD_ARROW_SPACING_M));
    const step = s.lengthM / count;
    for (let i = 0; i < count; i++) {
      const tip = step * (i + 0.5) + arm / 2;
      if (tip > s.lengthM) continue;
      pts.push(...at(tip, 0), ...at(tip - arm, arm));
      pts.push(...at(tip, 0), ...at(tip - arm, -arm));
      pts.push(...at(tip, 0), ...at(Math.max(0, tip - 3 * arm), 0));
    }
  } else {
    const period = ROAD_DASH_M + ROAD_DASH_GAP_M;
    for (let t = ROAD_DASH_GAP_M / 2; t < s.lengthM; t += period) {
      pts.push(...at(t, 0), ...at(Math.min(t + ROAD_DASH_M, s.lengthM), 0));
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  return new THREE.LineSegments(geo, material);
}

/**
 * Turns and moves a geometry made around the origin (box centered on 0)
 * to the shape's place, with its bottom at bottomY.
 */
function placed(geo: THREE.BoxGeometry, s: StructureShape, bottomY: number): THREE.BufferGeometry {
  // rotation.y turns +x toward -z (north): counter-clockwise from above,
  // the same as the game's angles.
  geo.rotateY(s.rotation);
  geo.translate(s.center.x, bottomY + geo.parameters.height / 2, s.center.z);
  return geo;
}

/** Deck slab on two rows of square piles, one pile pair every PILE_SPACING_M. */
function trestleGeometry(s: StructureShape): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const deck = new THREE.BoxGeometry(s.lengthM, TRESTLE_DECK_M, s.widthM);
  deck.translate(0, TRESTLE_TOP_M - TRESTLE_DECK_M / 2, 0);
  parts.push(deck);

  const pileTop = TRESTLE_TOP_M - TRESTLE_DECK_M;
  const pileH = pileTop - UNDERWATER_M;
  const count = Math.max(2, Math.floor(s.lengthM / PILE_SPACING_M) + 1);
  const along = Math.max(0, s.lengthM / 2 - PILE_INSET_M);
  const across = Math.max(0, s.widthM / 2 - PILE_INSET_M);
  for (let i = 0; i < count; i++) {
    const x = -along + (2 * along * i) / (count - 1);
    for (const z of [-across, across]) {
      const pile = new THREE.BoxGeometry(PILE_SIZE_M, pileH, PILE_SIZE_M);
      pile.translate(x, UNDERWATER_M + pileH / 2, z);
      parts.push(pile);
    }
  }
  const geo = mergeGeometries(parts) ?? deck;
  for (const p of parts) if (p !== geo) p.dispose();
  geo.rotateY(s.rotation);
  geo.translate(s.center.x, 0, s.center.z);
  return geo;
}

/** Closed outline of a polygon at height y. */
export function outline(poly: readonly { x: number; z: number }[], y: number): THREE.LineSegments {
  const pts: number[] = [];
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length]!;
    pts.push(p.x, y, p.z, q.x, y, q.z);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  return new THREE.LineSegments(geo);
}

/** The berthing front of a quay as a line at height y. */
export function quayFrontLine(
  s: Extract<StructureShape, { type: 'quay' }>,
  map: MapPreset,
  rules: BuildRules,
  y: number,
  material: THREE.LineBasicMaterial,
): THREE.Line {
  const [a, b] = quayFront(s, map, rules.berth).edge;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([a.x, y, a.z, b.x, y, b.z], 3));
  const line = new THREE.Line(geo, material);
  line.visible = false;
  return line;
}

// ---- Yard block markings (also used by the plan preview) ----

export interface YardMaterials {
  lane: THREE.Material;
  edge: Record<ContainerFlow, THREE.Material>;
  grid: THREE.LineBasicMaterial;
}

export function createYardMaterials(opts: { seeThrough?: boolean } = {}): YardMaterials {
  const flat = (color: number) =>
    opts.seeThrough
      ? new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity: 0.6,
          depthWrite: false,
          side: THREE.DoubleSide,
        })
      : new THREE.MeshLambertMaterial({ color });
  return {
    lane: flat(YARD_LANE_COLOR),
    edge: { import: flat(YARD_USE_COLORS.import), export: flat(YARD_USE_COLORS.export) },
    grid: new THREE.LineBasicMaterial({
      color: YARD_GRID_COLOR,
      transparent: !!opts.seeThrough,
      opacity: opts.seeThrough ? 0.8 : 1,
    }),
  };
}

export function disposeYardMaterials(m: YardMaterials): void {
  m.lane.dispose();
  m.edge.import.dispose();
  m.edge.export.dispose();
  m.grid.dispose();
}

/** The markings of one yard block, flat on its top. */
export interface YardParts {
  object: THREE.Group;
  edge: THREE.Mesh; // use-colored strip along the outside
  use: ContainerFlow;
}

/**
 * Drive lane, use-colored edge, and slot grid (row and slot lane borders)
 * of a yard block, lying flat just above height y.
 */
export function yardParts(
  s: YardBlockShape,
  rules: YardRules,
  y: number,
  mats: YardMaterials,
): YardParts {
  const group = new THREE.Group();
  const layout = yardLayout(s, rules);
  const along = angleToDir(s.rotation);
  const left = angleToDir(s.rotation + Math.PI / 2);
  // Center + a meters along + b meters to the left.
  const at = (p: Vec2, a: number, b: number): Vec2 => ({
    x: p.x + along.x * a + left.x * b,
    z: p.z + along.z * a + left.z * b,
  });

  const laneM = Math.min(rules.equipmentLaneM, s.widthM);
  const laneCenter = at(s.center, 0, -s.widthM / 2 + laneM / 2);
  const lane = new THREE.Mesh(
    flatPolygon(rectCorners(laneCenter, s.rotation, s.lengthM, laneM), y + 0.02),
    mats.lane,
  );

  const edgeM = Math.min(YARD_EDGE_M, s.lengthM / 4, s.widthM / 4);
  const inner = rectCorners(s.center, s.rotation, s.lengthM - 2 * edgeM, s.widthM - 2 * edgeM);
  const edge = new THREE.Mesh(flatPolygon(shapePolygon(s), y + 0.04, inner), mats.edge[s.use]);

  const lengthM = layout.lanes * YARD_SLOT_LENGTH_M;
  const widthM = layout.rows * YARD_ROW_WIDTH_M;
  const pts: number[] = [];
  const seg = (a1: number, b1: number, a2: number, b2: number) => {
    const p = at(layout.origin, a1, b1);
    const q = at(layout.origin, a2, b2);
    pts.push(p.x, y + 0.06, p.z, q.x, y + 0.06, q.z);
  };
  if (layout.slots > 0) {
    for (let r = 0; r <= layout.rows; r++) {
      seg(0, r * YARD_ROW_WIDTH_M, lengthM, r * YARD_ROW_WIDTH_M);
    }
    for (let l = 0; l <= layout.lanes; l++) {
      seg(l * YARD_SLOT_LENGTH_M, 0, l * YARD_SLOT_LENGTH_M, widthM);
    }
  }
  const gridGeo = new THREE.BufferGeometry();
  gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const grid = new THREE.LineSegments(gridGeo, mats.grid);

  group.add(lane, edge, grid);
  return { object: group, edge, use: s.use };
}

export function disposeYardParts(parts: YardParts): void {
  parts.object.traverse((o) => {
    if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) o.geometry.dispose();
  });
}

/** A flat polygon (with an optional hole) lying at height y. */
export function flatPolygon(
  poly: readonly Vec2[],
  y: number,
  hole?: readonly Vec2[],
): THREE.ShapeGeometry {
  // ShapeGeometry lies in the XY plane: use (x, -z), then lay it flat.
  const toXY = (p: Vec2) => new THREE.Vector2(p.x, -p.z);
  const shape = new THREE.Shape(poly.map(toXY));
  if (hole) shape.holes.push(new THREE.Path(hole.map(toXY)));
  const geo = new THREE.ShapeGeometry(shape);
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, y, 0);
  return geo;
}
