// Render layer: built structures (GDD 4.2): the test box of the design
// mode, quays, trestles, yard blocks, roads, and gates.
//
// 3D view: plain low-poly concrete. A quay is a solid block from the sea
// floor to just above the land; a trestle is a deck on rows of piles. A
// yard block is a flat paved slab with its marks painted on (GDD 7.1.10,
// models/yardMarkings.ts: plus marks at the slot corners, the RTG wheel
// tracks, the one-way arrows of the truck lane, and IMP or EXP after its
// use; an old yard its darker 15 m drive lane). A road is a thin asphalt strip, straight or along its
// curve, with a dashed white center line (two-way) or white arrows
// (one-way, pointing the way to drive); the markings stop at junctions
// (where three or more road pieces meet), so the junction area stays
// plain asphalt. A gate is a slab under a flat canopy roof: low walls close its
// two long sides, islands with a booth split it into lanes along the
// driving direction, and both ends are open (where the roads join).
// 3D view since Task 38: each structure is its detailed model instead
// (models/quay.ts, yardBlock.ts, road.ts, gate.ts: concrete with fenders,
// bollards, and a yellow edge line on a quay, piles under a trestle, the
// slot grid and lamp masts on a yard block, asphalt with faded white paint
// on a road, a canopy with booths and barriers over the gate), in two
// LODs picked per structure by its distance to the camera; the small
// repeated details are instanced (layers/structureDetails.ts). The plain
// shapes above stay for the design view, and for picking (a hidden mesh
// is still hit). Without structure-models.json data (setModels), the
// plain shapes are drawn in the 3D view too.
// Design view (masterplan): the same shapes seen from above with a dark
// outline, and a blue line on the berthing front of each quay. Structures
// the plan will demolish are red, the selected one has an orange outline,
// a yard block whose use the plan changes shows its new use (IMP or EXP), a
// gate shows its lanes as white lines along the driving direction, and a
// structure the plan resizes is hidden (the plan preview shows its new
// size instead).
// There are few structures, so each is its own mesh, rebuilt on change.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { quayFront } from '../../shared/berth';
import { angleToDir, rectCorners } from '../../shared/geometry';
import { shapePolygon } from '../../shared/plan';
import { cumulative, pointAlong, roadPath } from '../../shared/road';
import { buildRoadNetwork, junctionsOf, yardLane, type Junction } from '../../shared/roadGraph';
import type {
  BuildRules,
  ContainerFlow,
  EquipmentItem,
  GameMap,
  RoadShape,
  RtgModelSpec,
  Structure,
  StructureShape,
  Vec2,
  YardBlockShape,
  YardRules,
} from '../../shared/types';
import type { StructureModelsData } from '../../shared/types';
import { isLegacyYard, yardLayout } from '../../shared/yard';
import { chooseLod, distanceToBox, type Box3Like, type Lod } from '../lod';
import { modelMaterial } from '../models/build';
import { buildGateModel } from '../models/gate';
import { buildTruckPoolModel } from '../models/truckPool';
import { buildQuayModel, buildTrestleModel } from '../models/quay';
import { buildRoadModel, ribbonGeometry } from '../models/road';
import {
  buildDetailModels,
  DETAIL_KINDS,
  detailReach,
  type DetailKind,
  type StructureModel,
} from '../models/structureDetails';
import { STRUCTURE_LEVELS as LEVELS } from '../models/structureLevels';
import { buildYardBlockModel } from '../models/yardBlock';
import { markGeometry, yardMarkings, type MarkPoly } from '../models/yardMarkings';
import { createStructureDetailDrawer, type DetailInstance } from './structureDetails';
import { LAND_HEIGHT_M } from './terrain';
import { MARK, STRUCTURE, YARD_MARK } from '../palette';

// The plain shapes (the design view). Heights from models/structureLevels.ts,
// shared with the detailed models.
const TEST_BOX_HEIGHT_M = 3;
const QUAY_TOP_M = LEVELS.quayTopY;
const TRESTLE_TOP_M = LEVELS.trestleTopY;
const TRESTLE_DECK_M = LEVELS.trestleDeckM;
const UNDERWATER_M = LEVELS.underwaterY; // quay walls and piles reach this far down (the sea is y = 0)
const PILE_SIZE_M = 0.9;
const PILE_SPACING_M = 20;
const PILE_INSET_M = 1.5; // piles stand this far in from the deck edge
// Containers put in a built block stand on this top (structureTopY).
const YARD_TOP_M = LEVELS.yardTopY;
const YARD_SLAB_M = LEVELS.yardSlabM;
const ROAD_TOP_M = LEVELS.roadTopY;
const ROAD_SLAB_M = LEVELS.roadSlabM;
const ROAD_DASH_M = 3; // center line: 3 m dash, 6 m gap
const ROAD_DASH_GAP_M = 6;
const ROAD_ARROW_SPACING_M = 25; // one-way arrows
const JUNCTION_MARGIN_M = 1;
const ROAD_MIDDLE_GAP_M = 0.25; // the double line of a four-lane road: each line this far from the middle
const ROAD_MIDDLE_PIECE_M = 2; // drawn in pieces this long, to leave out the junctions // markings stop this far past a junction's edge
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
  testBox: STRUCTURE.testBox,
  quay: STRUCTURE.quay,
  trestle: STRUCTURE.trestle,
  yardBlock: STRUCTURE.yardBlock,
  road: STRUCTURE.road,
  gate: STRUCTURE.gate,
  truckPool: STRUCTURE.truckPool,
};
const ROAD_MARK_COLOR = STRUCTURE.roadMark;
const YARD_LANE_COLOR = STRUCTURE.yardLane;
const DEMOLISH_COLOR = MARK.demolish; // red tint: will be demolished by the plan
const OUTLINE_COLOR = STRUCTURE.outline;
const DEMOLISH_OUTLINE_COLOR = MARK.demolishOutline;
const SELECTED_OUTLINE_COLOR = MARK.selected;
/** Berthing front of a quay in the design view. */
export const QUAY_FRONT_COLOR = MARK.quayFront;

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
    case 'truckPool':
      return YARD_TOP_M;
  }
}

export interface StructureLayer {
  object: THREE.Group;
  /** Replaces all structures (from getFullState or a snapshot). */
  setStructures(list: readonly Structure[]): void;
  /**
   * Map and rules, needed to find each quay's front; the equipment catalog
   * for the RTG wheel tracks of the yards. Call before setStructures.
   */
  setWorld(map: GameMap | null, rules: BuildRules, equipment?: readonly EquipmentItem[]): void;
  /** The details of the detailed models (null: plain shapes in the 3D view too). */
  setModels(spec: StructureModelsData | null): void;
  /** Once per frame: each detailed structure's LOD by its distance to the camera. */
  update(camera: THREE.Camera | undefined, designView: boolean): void;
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
    resizedIds: ReadonlySet<number>,
  ): void;
  /** The structure under the cursor in the 3D view (the nearest when several), or null. */
  pick(raycaster: THREE.Raycaster): number | null;
  /** The object selected in the 3D view: a structure among them gets an orange outline. */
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
  detail: DrawnModel | null; // the detailed model (3D view only)
}

/** A detailed structure model as drawn: its two LODs and its bounds for the LOD choice. */
interface DrawnModel {
  object: THREE.Group;
  near: THREE.Mesh;
  far: THREE.Mesh;
  box: Box3Like;
  lod: Lod;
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
  const modelMat = modelMaterial();
  const details = createStructureDetailDrawer();
  group.add(details.object);
  let spec: StructureModelsData | null = null;
  let lastList: readonly Structure[] = [];
  const camPos = new THREE.Vector3();

  let drawn: Drawn[] = [];
  let designMode = false;
  let demolish: ReadonlySet<number> = new Set();
  let selected: number | null = null;
  let highlight: number | null = null; // selected in the 3D view
  let newUses: ReadonlyMap<number, ContainerFlow> = new Map();
  let resized: ReadonlySet<number> = new Set();
  let map: GameMap | null = null;
  let rules: BuildRules | null = null;
  let equipment: readonly EquipmentItem[] = [];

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
      if (d.detail) {
        group.remove(d.detail.object);
        d.detail.near.geometry.dispose();
        d.detail.far.geometry.dispose();
      }
    }
    drawn = [];
    details.set([]);
  };

  const applyLook = () => {
    for (const d of drawn) {
      // Resized by the plan: the preview shows the new size instead.
      const hidden = designMode && resized.has(d.id);
      // The 3D view draws the detailed model instead (the plain mesh stays for picking).
      const plain = designMode || !d.detail;
      d.mesh.visible = !hidden && plain;
      if (d.yard) d.yard.object.visible = !hidden && plain;
      if (d.marks) d.marks.visible = !hidden && plain;
      if (d.detail) d.detail.object.visible = !designMode;
      const marked = designMode && demolish.has(d.id);
      d.mesh.material = marked ? demolishMat : mats[d.type];
      const picked3d = !designMode && d.id === highlight;
      d.lines.visible = (designMode || picked3d) && !hidden;
      d.lines.material =
        d.id === selected || picked3d
          ? selectedOutlineMat
          : marked
            ? demolishOutlineMat
            : outlineMat;
      if (d.front) d.front.visible = designMode && !hidden;
      if (d.lanes) d.lanes.visible = designMode;
      if (d.yard) {
        const use = (designMode && newUses.get(d.id)) || d.yard.use;
        showYardUse(d.yard, use);
      }
    }
  };

  return {
    object: group,
    setWorld(m, r, e) {
      map = m;
      rules = r;
      equipment = e ?? [];
    },
    setModels(next) {
      spec = next;
      details.setModels(
        next ? buildDetailModels(next) : null,
        Object.fromEntries(DETAIL_KINDS.map((k) => [k, next ? detailReach(next, k) : 0])) as Record<
          DetailKind,
          number
        >,
      );
      this.setStructures(lastList);
    },
    update(camera, designView) {
      details.update(camera ? camera.getWorldPosition(camPos) : null, designView);
      if (designView) return;
      for (const d of drawn) {
        const m = d.detail;
        if (!m) continue;
        const lod: Lod = camera
          ? chooseLod(distanceToBox(camPos.x, camPos.y, camPos.z, m.box), m.lod)
          : 1;
        if (lod === m.lod) continue;
        m.lod = lod;
        m.near.visible = lod === 0;
        m.far.visible = lod === 1;
      }
    },
    setStructures(list) {
      clear();
      lastList = list;
      const graph = rules ? buildRoadNetwork(list, map, rules.road) : null;
      const junctions = graph ? junctionsOf(graph) : [];
      const yardLook = (y: YardBlockShape): YardLook => ({
        dir: graph && rules ? yardLane(graph, y, rules.road.joinToleranceM).dir : 1,
        rtg: rtgForRows(equipment, y, rules),
      });
      const instances: DetailInstance[] = [];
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
          yard = yardParts(s, rules.yard, YARD_TOP_M, yardMats, spec, yardLook(s));
          group.add(yard.object);
        }
        let marks: THREE.LineSegments | null = null;
        if (s.type === 'road') {
          marks = roadMarkings(s, ROAD_TOP_M + 0.05, roadMarkMat, junctions);
          group.add(marks);
        }
        let lanes: THREE.LineSegments | null = null;
        if (s.type === 'gate') {
          lanes = gateLaneLines(s, structureTopY(s) + 0.1, roadMarkMat);
          group.add(lanes);
        }
        let detail: DrawnModel | null = null;
        const model = spec
          ? detailedModel(
              s,
              spec,
              map,
              rules,
              junctions,
              s.type === 'yardBlock' ? yardLook(s) : null,
            )
          : null;
        if (model) {
          detail = drawModel(model.model, model.local ? s : null, modelMat, instances);
          detail.object.name = `structure-model-${s.id}`;
          group.add(detail.object);
        }
        group.add(mesh, lines);
        drawn.push({ id: s.id, type: s.type, mesh, lines, front, yard, marks, lanes, detail });
      }
      details.set(instances);
      applyLook();
    },
    setDesignMode(on) {
      designMode = on;
      applyLook();
    },
    setMarks(ids, id, uses, resizedIds) {
      demolish = ids;
      selected = id;
      newUses = uses;
      resized = resizedIds;
      applyLook();
    },
    pick(raycaster) {
      const meshes = drawn.map((d) => d.mesh);
      const hit = raycaster.intersectObjects(meshes, false)[0];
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
      modelMat.dispose();
      details.dispose();
    },
  };
}

/**
 * The detailed model of a structure (null for the test box): in its own
 * frame (local, turned and moved to the shape's place by the layer), or
 * in world coordinates (a road).
 */
function detailedModel(
  s: Structure,
  spec: StructureModelsData,
  map: GameMap | null,
  rules: BuildRules | null,
  junctions: readonly Junction[],
  yard: YardLook | null,
): { model: StructureModel; local: boolean } | null {
  switch (s.type) {
    case 'testBox':
      return null;
    case 'quay': {
      // The front on the right side (+z in the quay's frame) or the left (-z).
      let front: 1 | -1 = 1;
      if (map && rules) {
        const [a] = quayFront(s, map, rules.berth).edge;
        const right = rectCorners(s.center, s.rotation, s.lengthM, s.widthM)[0]!;
        front = Math.hypot(a.x - right.x, a.z - right.z) < 1e-6 ? 1 : -1;
      }
      return { model: buildQuayModel(s, front, spec, LEVELS), local: true };
    }
    case 'trestle':
      return { model: buildTrestleModel(s, spec, LEVELS), local: true };
    case 'yardBlock':
      if (!rules) return null;
      return {
        model: buildYardBlockModel(s, rules.yard, spec, LEVELS, yard?.rtg ?? null, yard?.dir ?? 1),
        local: true,
      };
    case 'road':
      return { model: buildRoadModel(s, junctions, spec, LEVELS), local: false };
    case 'gate':
      return { model: buildGateModel(s, spec, LEVELS), local: true };
    case 'truckPool':
      if (!rules) return null;
      return {
        model: buildTruckPoolModel(s, rules.truckPool, rules.truckLengthM, LEVELS),
        local: true,
      };
  }
}

/**
 * Makes the objects of a detailed model (turned and moved to the shape's
 * place when `place` is given), and adds its details to `instances` in
 * world coordinates.
 */
function drawModel(
  model: StructureModel,
  place: StructureShape | null,
  material: THREE.Material,
  instances: DetailInstance[],
): DrawnModel {
  const object = new THREE.Group();
  const near = new THREE.Mesh(model.lod0, material);
  near.name = 'lod0';
  const far = new THREE.Mesh(model.lod1, material);
  far.name = 'lod1';
  near.visible = false;
  object.add(near, far);
  if (place) {
    object.position.set(place.center.x, 0, place.center.z);
    object.rotation.y = place.rotation;
  }
  object.updateMatrixWorld(true);
  const b = new THREE.Box3().setFromObject(far);
  const box: Box3Like = {
    minX: b.min.x,
    minY: b.min.y,
    minZ: b.min.z,
    maxX: b.max.x,
    maxY: b.max.y,
    maxZ: b.max.z,
  };
  const turn = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  for (const d of model.details) {
    const local = new THREE.Matrix4().compose(
      new THREE.Vector3(d.x, d.y, d.z),
      turn.setFromAxisAngle(up, d.yaw),
      new THREE.Vector3(1, d.scaleY, 1),
    );
    instances.push({ kind: d.kind, matrix: object.matrixWorld.clone().multiply(local) });
  }
  return { object, near, far, box, lod: 1 };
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
      if (s.bend) return ribbonGeometry(roadPath(s), s.widthM, ROAD_TOP_M, ROAD_SLAB_M);
      return placed(
        new THREE.BoxGeometry(s.lengthM, ROAD_SLAB_M, s.widthM),
        s,
        ROAD_TOP_M - ROAD_SLAB_M,
      );
    case 'gate':
      return gateGeometry(s);
    case 'truckPool':
      return placed(
        new THREE.BoxGeometry(s.lengthM, YARD_SLAB_M, s.widthM),
        s,
        YARD_TOP_M - YARD_SLAB_M,
      );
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
 * White lines painted on a road at height y, along its curve: a dashed
 * center line on a two-way road (a double line and lane dashes on a
 * four-lane road), arrows pointing from end A to end B on a
 * one-way road. No marking inside a junction (shared/roadGraph.ts
 * junctionsOf): the junction area stays plain.
 */
export function roadMarkings(
  s: RoadShape,
  y: number,
  material: THREE.LineBasicMaterial,
  junctions: readonly Junction[] = [],
): THREE.LineSegments {
  const path = roadPath(s);
  const cum = cumulative(path);
  const length = cum[cum.length - 1]!;
  // A point t meters along the center line from A and u meters to the left.
  const at = (t: number, u: number): [number, number, number] => {
    const { point, dir } = pointAlong(path, cum, t);
    // Left of a direction (x, z) seen from above (north = -z) is (z, -x).
    return [point.x + dir.z * u, y, point.z - dir.x * u];
  };
  const clear = (...ts: number[]) =>
    ts.every((t) => {
      const p = pointAlong(path, cum, t).point;
      return junctions.every(
        (j) => Math.hypot(p.x - j.at.x, p.z - j.at.z) > j.radiusM + JUNCTION_MARGIN_M,
      );
    });
  const pts: number[] = [];
  if (s.oneWay) {
    const arm = Math.min(s.widthM * 0.3, 3); // half the arrow width
    const count = Math.max(1, Math.floor(length / ROAD_ARROW_SPACING_M));
    const step = length / count;
    for (let i = 0; i < count; i++) {
      const tip = step * (i + 0.5) + arm / 2;
      const tail = Math.max(0, tip - 3 * arm);
      if (tip > length || !clear(tip, tail)) continue;
      pts.push(...at(tip, 0), ...at(tip - arm, arm));
      pts.push(...at(tip, 0), ...at(tip - arm, -arm));
      pts.push(...at(tip, 0), ...at(tail, 0));
    }
  } else {
    // Four lanes: a double line in the middle (in pieces, none in a
    // junction) and dashes between the lanes of each side.
    const four = s.lanes === 2;
    const period = ROAD_DASH_M + ROAD_DASH_GAP_M;
    for (const u of four ? [-s.widthM / 4, s.widthM / 4] : [0]) {
      for (let t = ROAD_DASH_GAP_M / 2; t < length; t += period) {
        const end = Math.min(t + ROAD_DASH_M, length);
        if (!clear(t, (t + end) / 2, end)) continue;
        pts.push(...at(t, u), ...at(end, u));
      }
    }
    if (four) {
      const pieces = Math.max(1, Math.ceil(length / ROAD_MIDDLE_PIECE_M));
      const step = length / pieces;
      for (let i = 0; i < pieces; i++) {
        if (!clear(i * step, (i + 0.5) * step, (i + 1) * step)) continue;
        for (const u of [-ROAD_MIDDLE_GAP_M, ROAD_MIDDLE_GAP_M]) {
          pts.push(...at(i * step, u), ...at((i + 1) * step, u));
        }
      }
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
  map: GameMap,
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

/** How a yard's marks look: the way its trucks drive, and an RTG's size for its wheel tracks. */
export interface YardLook {
  dir: 1 | -1;
  rtg: RtgModelSpec | null;
}

/**
 * The RTG whose wheel tracks a yard shows: one of the catalog that spans
 * its rows, else any RTG (the tracks lie as far from the rows), else none.
 */
export function rtgForRows(
  equipment: readonly EquipmentItem[],
  shape: YardBlockShape,
  rules: BuildRules | null,
): RtgModelSpec | null {
  const rtgs = equipment.filter((e) => e.kind === 'rtg' && e.rtgModel);
  if (rtgs.length === 0) return null;
  const rows = rules ? yardLayout(shape, rules.yard).rows : -1;
  return (rtgs.find((e) => e.specs.spanRows === rows) ?? rtgs[0]!).rtgModel ?? null;
}

export interface YardMaterials {
  lane: THREE.Material;
  plus: THREE.Material;
  wheelTrack: THREE.Material;
  buffer: THREE.Material;
  arrow: THREE.Material;
  letter: THREE.Material;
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
    plus: flat(YARD_MARK.plus),
    wheelTrack: flat(YARD_MARK.wheelTrack),
    buffer: flat(YARD_MARK.buffer),
    arrow: flat(YARD_MARK.arrow),
    letter: flat(YARD_MARK.letter),
  };
}

export function disposeYardMaterials(m: YardMaterials): void {
  for (const mat of Object.values(m)) mat.dispose();
}

/** The markings of one yard block, flat on its top. */
export interface YardParts {
  object: THREE.Group;
  imp: THREE.Mesh; // the letters IMP
  exp: THREE.Mesh; // and EXP: the one of its use shows (showYardUse)
  use: ContainerFlow;
}

/** Shows the letters of a use on a yard's marks. */
export function showYardUse(parts: YardParts, use: ContainerFlow): void {
  parts.imp.visible = use === 'import';
  parts.exp.visible = use === 'export';
}

/**
 * The marks of a yard block (models/yardMarkings.ts) lying flat just above
 * height y: its truck lane (an old yard: its drive lane), plus marks,
 * wheel tracks, end buffers, arrows, and IMP or EXP. Without structure-models.json
 * data (spec), only the lane.
 */
export function yardParts(
  s: YardBlockShape,
  rules: YardRules,
  y: number,
  mats: YardMaterials,
  spec: StructureModelsData | null,
  look: YardLook,
): YardParts {
  const group = new THREE.Group();
  // In the block's frame (x along, z across, the game's left on -z), turned and moved to its place.
  group.position.set(s.center.x, 0, s.center.z);
  group.rotation.y = s.rotation;
  const layout = yardLayout({ ...s, center: { x: 0, z: 0 }, rotation: 0 }, rules);
  const hl = s.lengthM / 2;
  const hw = s.widthM / 2;
  const laneZ0 = isLegacyYard(s) ? hw - Math.min(rules.equipmentLaneM, s.widthM) : layout.origin.z;
  const laneZ1 = isLegacyYard(s) ? hw : Math.min(hw, layout.origin.z + rules.truckLaneM);
  const mesh = (polys: MarkPoly[], lift: number, mat: THREE.Material) => {
    const m = new THREE.Mesh(markGeometry(polys, y + lift), mat);
    group.add(m);
    return m;
  };
  mesh(
    [
      [
        [-hl, laneZ0],
        [hl, laneZ0],
        [hl, laneZ1],
        [-hl, laneZ1],
      ],
    ],
    0.02,
    mats.lane,
  );
  const marks = spec ? yardMarkings(s, rules, spec.yard, look.rtg, look.dir) : null;
  if (marks) {
    mesh(marks.laneLine, 0.04, mats.letter);
    mesh(marks.plus, 0.06, mats.plus);
    mesh(marks.wheelTrack, 0.06, mats.wheelTrack);
    mesh(marks.buffer, 0.06, mats.buffer);
    mesh(marks.arrow, 0.06, mats.arrow);
  }
  const imp = mesh(marks?.imp ?? [], 0.06, mats.letter);
  const exp = mesh(marks?.exp ?? [], 0.06, mats.letter);
  const parts: YardParts = { object: group, imp, exp, use: s.use };
  showYardUse(parts, s.use);
  return parts;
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
