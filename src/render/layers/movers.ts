// Render layer: vehicles, cranes, tugboats: terminal trucks, reach
// stackers, HMCs, RTGs (on the road or standing still), and tugboats.
//
// Snapshots arrive about 20 times per second, the screen draws about 60,
// and the sim steps once per game second (at 1x, once per real second).
// The layer keeps the last few snapshot frames with their gameTime
// (render/frameHistory.ts) and draws each object between the two frames
// around the drawing clock's moverTime (render/renderClock.ts, shared
// with the other layers), by game time, so movement is smooth at any
// speed. A snapshot with the same gameTime replaces the newest frame.
//
// Each kind (MoverKind) has its own look: one InstancedMesh per part, all
// parts of a kind sharing the same instance matrices. Models are built
// along +x (forward) and turned by the heading. pick() finds the object
// under the cursor (its id), so units can be selected.
// Containers on trucks and in the hands of cranes are drawn by the
// container layer (with their line color): carryMatrix() tells it where
// each object holds one this frame.
//
// HMCs (Task 35) are the detailed model (models/hmc.ts), one copy per
// crane (few of them), posed from Snapshot.cranes: the sim sends each
// crane's whole hook motion (shared/craneMotion.ts), and the layer draws
// it at the drawing clock's craneTime, softly between the keys
// (shared/easing.ts). That time stops at a latch the sim has not done yet
// (CraneMotion.latchAt), so a load never leaves its place, or lands,
// before the snapshot that moves it arrives, at any speed. The crane's
// body follows moverTime, like the vehicles, so it does not jump when it
// goes from driving to working and back. The
// carried load (container or hatch cover) hangs under the spreader
// (carryMatrix, spreaderMatrix). Without an HMC model in the equipment
// data, the plain stand-in boxes are drawn instead.
//
// Trucks (Task 36), the terminal's and the cargo owners', are the
// detailed model (models/truck.ts), drawn with instancing by
// layers/trucks.ts: the tractor bends about the kingpin in a turn, the
// front wheels steer, the wheels roll. The containers on a truck stand on
// its chassis deck (carryMatrix with the offset of shared/chassis.ts).
// Without a truck model in the data, the stand-in boxes are drawn.
//
// Tugboats (Task 37) are the detailed model (models/tugboat.ts), drawn
// with instancing by layers/tugs.ts, their waterline on the sea surface.
// Without a tugboat model in the data, the stand-in boxes are drawn.
//
// RTGs and reach stackers (Task 37) are the detailed models (models/rtg.ts,
// models/reachStacker.ts), one copy per machine, drawn by
// layers/yardMachines.ts from Snapshot.yardMachines at the same times as
// the HMCs: the container hangs under the spreader
// (carryMatrix). Without their models in the data, the stand-ins are drawn.
import * as THREE from 'three';
import { poseAt } from '../../shared/craneMotion';
import { easeSegment } from '../../shared/easing';
import {
  MOVER_STRIDE,
  MoverKind,
  type CraneView,
  type YardMachineView,
} from '../../shared/protocol';
import { CONTAINER_WIDTH_M } from '../../shared/geometry';
import type { CraneKey, EquipmentItem, GateTruckRules } from '../../shared/types';
import { FrameHistory } from '../frameHistory';
import { chooseLod, distanceToBox, type Lod } from '../lod';
import { modelMaterial, type ModelLods } from '../models/build';
import { buildHmcModel, hasHmcModel, poseHmc, type HmcItem } from '../models/hmc';
import { hasTugModel } from '../models/tugboat';
import { SurfaceIndex } from '../surface';
import { createTruckDrawer, type TruckModelInput } from './trucks';
import { createTugDrawer } from './tugs';
import { createYardMachineDrawer } from './yardMachines';
import { MOVER } from '../palette';
import type { DrawTimes } from '../renderClock';

// Sizes from equipment.json footprints (render may not import data/).
// Stand-in truck: terminal tractor with a 40 ft chassis (GDD 7.1: yellow/orange),
// its deck at equipment.json specs.deckHeightM (setEquipment; 1.5 m until then).
const TRUCK_SIZE = { length: 18, height: 3, width: 2.6, cab: 2.4 };
const DEFAULT_TRUCK_DECK_M = 1.5;
const TRUCK_COLOR = MOVER.truck;
// Cargo owner's truck (rules.json gateTrucks, 17 m): blue cab, grey chassis.
const OWNER_TRUCK = { length: 17, cab: 5, width: 2.5 };
const OWNER_CAB_COLOR = MOVER.ownerCab;
const OWNER_CHASSIS_COLOR = MOVER.ownerChassis;
// Tugboat (tug-asd-28): 28 x 10 m, dull red hull, white wheelhouse forward.
const TUG_SIZE = { length: 28, width: 10 };
const TUG_HULL_COLOR = MOVER.tugHull;
const TUG_HOUSE_COLOR = MOVER.tugHouse;
// Reach stacker (reach-stacker-45): 11 x 4.2 m, boom over the front.
const RS_SIZE = { length: 11, width: 4.2 };
const RS_COLOR = MOVER.reachStacker;
// HMC (hmc-lhm-420): 18 x 14 m undercarriage, tower, boom up to 48 m.
const HMC_SIZE = { length: 18, width: 14 };
const HMC_BASE_COLOR = MOVER.hmcBase;
const HMC_CRANE_COLOR = MOVER.hmcCrane;
// RTG (rtg-6-1): 12 m along its travel, 26 m across (over 6 rows and a lane), 20 m tall.
const RTG_SIZE = { length: 12, width: 26, height: 20 };
const RTG_COLOR = MOVER.rtg;
const RTG_SILL_COLOR = MOVER.rtgSill;

/**
 * Where each kind holds a container: the middle of the container's bottom,
 * forwardM along the model's +x and upM above its base, turned by yaw from
 * the model's heading. Trucks carry it on the deck, lengthwise. Cranes
 * without a moving model hold it at a fixed spot (in front of the reach
 * stacker stand-in, under the RTG stand-in's trolley, the HMC stand-in's boom).
 */
const CARRY: Record<number, { forwardM: number; upM: number; yaw: number }> = {
  [MoverKind.truck]: { forwardM: 0, upM: DEFAULT_TRUCK_DECK_M, yaw: 0 },
  [MoverKind.externalTruck]: {
    forwardM: -OWNER_TRUCK.length / 2 + (OWNER_TRUCK.length - OWNER_TRUCK.cab) / 2,
    upM: 1.5, // top of the chassis
    yaw: 0,
  },
  // Gripped by its long side, across the machine.
  [MoverKind.reachStacker]: {
    forwardM: RS_SIZE.length / 2 + CONTAINER_WIDTH_M / 2,
    upM: 2,
    yaw: Math.PI / 2,
  },
  // Under the boom tip, along the quay (across the boom).
  [MoverKind.hmc]: { forwardM: 34, upM: 12, yaw: Math.PI / 2 },
  // Under the trolley, along the yard rows (the RTG's travel).
  [MoverKind.rtg]: { forwardM: 0, upM: 12, yaw: 0 },
};

/** One snapshot's movers, and where each object is in it. */
interface Frame {
  data: Float32Array;
  index: Map<number, number>; // id -> offset in data
}

export interface MoverLayer {
  object: THREE.Object3D;
  /**
   * The equipment catalog and the cargo owners' trucks (full state): the
   * HMC model, the truck models, and their deck heights.
   */
  setEquipment(items: EquipmentItem[], gateTrucks?: GateTruckRules): void;
  /** A new snapshot arrived: its movers and its gameTime. */
  push(movers: Float32Array, gameTime: number): void;
  /** The cranes of the same snapshot, with its game time (for the latch rule). */
  pushCranes(cranes: CraneView[], gameTime: number): void;
  /** The RTGs and reach stackers of the same snapshot. */
  pushYardMachines(views: YardMachineView[]): void;
  /** A new world (new game, load): forget the old frames. */
  reset(): void;
  /**
   * Once per frame, after the drawing clock's update; the camera picks each
   * crane's LOD (always LOD1 in the design view).
   */
  update(camera?: THREE.Camera, designView?: boolean): void;
  pick(raycaster: THREE.Raycaster): number | null; // id of the nearest object hit
  /**
   * Sets out to where object id holds a container heightM tall this frame
   * (bottom middle, turned with the object or the spreader), moved alongM
   * along the container's length (a truck: its place on the chassis,
   * shared/chassis.ts). False if the object is not drawn or does not carry
   * containers. Valid after update().
   */
  carryMatrix(id: number, out: THREE.Matrix4, heightM: number, alongM?: number): boolean;
  /** Sets out to the bottom middle of crane id's spreader, turned to its yaw. False if not drawn. */
  spreaderMatrix(id: number, out: THREE.Matrix4): boolean;
  /** Where object id is drawn (ground), else where it is in the latest snapshot, or null. */
  positionOf(id: number): { x: number; z: number } | null;
}

/** A detailed HMC drawn for one crane. */
interface DrawnCrane {
  root: THREE.Group;
  parts: Record<string, THREE.Object3D | undefined>;
  lodObjects: THREE.Object3D[]; // named lod0 / lod1, for the switch
  lod: Lod;
  seen: number; // the frame it was last drawn in
}

/** Where a crane's spreader is this frame (its bottom middle), and its yaw. */
interface HookPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

/** Shortest turn from a to b, so 359 degrees -> 1 degree goes +2, not -358. */
function lerpAngle(a: number, b: number, t: number): number {
  let d = (b - a) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d < -Math.PI) d += 2 * Math.PI;
  return a + d * t;
}

/** A box part, its geometry moved by `at` from the object's origin (on the ground). */
function boxPart(
  length: number,
  height: number,
  width: number,
  at: { x: number; y: number; z?: number },
  color: number,
): { geometry: THREE.BufferGeometry; material: THREE.Material } {
  const geometry = new THREE.BoxGeometry(length, height, width);
  geometry.translate(at.x, at.y, at.z ?? 0);
  return { geometry, material: new THREE.MeshLambertMaterial({ color }) };
}

interface KindLook {
  onLand: boolean; // stands on the top under it (render/surface.ts); false: on the sea (y = 0)
  parts: { geometry: THREE.BufferGeometry; material: THREE.Material; mesh: THREE.InstancedMesh }[];
  count: number; // objects of this kind in the current frame
  ids: number[]; // object id of each instance in the current frame (for pick)
}

function looks(truckDeckM: number): Map<number, KindLook> {
  // The chassis under the container's middle (where the crane puts it), the cab in front.
  const chassis = TRUCK_SIZE.length - TRUCK_SIZE.cab - 1;
  const truck = [
    boxPart(chassis, 0.5, TRUCK_SIZE.width, { x: 0, y: truckDeckM - 0.25 }, TRUCK_COLOR),
    boxPart(
      TRUCK_SIZE.cab,
      TRUCK_SIZE.height,
      TRUCK_SIZE.width,
      { x: TRUCK_SIZE.length / 2 - TRUCK_SIZE.cab / 2, y: TRUCK_SIZE.height / 2 },
      TRUCK_COLOR,
    ),
    boxPart(chassis, truckDeckM - 0.5, 1, { x: 0, y: (truckDeckM - 0.5) / 2 }, MOVER.ownerChassis),
  ];
  const tug = [
    // Hull: 1.5 m under water, 1.5 m above.
    boxPart(TUG_SIZE.length, 3, TUG_SIZE.width, { x: 0, y: 0 }, TUG_HULL_COLOR),
    boxPart(8, 4, 6, { x: TUG_SIZE.length / 2 - 10, y: 3.5 }, TUG_HOUSE_COLOR),
  ];
  const rs = [
    boxPart(RS_SIZE.length, 3, RS_SIZE.width, { x: 0, y: 1.5 }, RS_COLOR),
    // Boom from the back of the cab, sloping up over the front.
    boxPart(10, 1, 1, { x: 1.5, y: 5 }, RS_COLOR),
  ];
  const hmc = [
    boxPart(HMC_SIZE.length, 3, HMC_SIZE.width, { x: 0, y: 1.5 }, HMC_BASE_COLOR),
    boxPart(4, 22, 4, { x: -2, y: 14 }, HMC_CRANE_COLOR), // tower
    boxPart(8, 4, 6, { x: -6, y: 5 }, HMC_CRANE_COLOR), // machinery house
    boxPart(40, 1.6, 1.6, { x: 18, y: 24 }, HMC_CRANE_COLOR), // boom, forward
  ];
  const h = RTG_SIZE.height;
  const halfW = RTG_SIZE.width / 2;
  const halfL = RTG_SIZE.length / 2;
  const rtg = [
    // Sills along the travel at both sides, legs at the corners, girders across the top.
    boxPart(RTG_SIZE.length, 1.5, 1.5, { x: 0, y: 0.75, z: -halfW }, RTG_SILL_COLOR),
    boxPart(RTG_SIZE.length, 1.5, 1.5, { x: 0, y: 0.75, z: halfW }, RTG_SILL_COLOR),
    ...[-1, 1].flatMap((sx) =>
      [-1, 1].map((sz) =>
        boxPart(1.2, h, 1.2, { x: sx * (halfL - 1), y: h / 2, z: sz * halfW }, RTG_COLOR),
      ),
    ),
    boxPart(1.6, 2, RTG_SIZE.width + 1.2, { x: -halfL + 1, y: h, z: 0 }, RTG_COLOR),
    boxPart(1.6, 2, RTG_SIZE.width + 1.2, { x: halfL - 1, y: h, z: 0 }, RTG_COLOR),
    boxPart(RTG_SIZE.length - 2, 2, 4, { x: 0, y: h - 1, z: 0 }, RTG_SILL_COLOR), // trolley
  ];
  const ownerChassis = OWNER_TRUCK.length - OWNER_TRUCK.cab;
  const owner = [
    boxPart(
      OWNER_TRUCK.cab,
      3.2,
      OWNER_TRUCK.width,
      { x: OWNER_TRUCK.length / 2 - OWNER_TRUCK.cab / 2, y: 1.6 },
      OWNER_CAB_COLOR,
    ),
    boxPart(
      ownerChassis,
      0.6,
      OWNER_TRUCK.width,
      { x: -OWNER_TRUCK.length / 2 + ownerChassis / 2, y: 1.2 },
      OWNER_CHASSIS_COLOR,
    ),
  ];
  const make = (onLand: boolean, parts: ReturnType<typeof boxPart>[]): KindLook => ({
    onLand,
    count: 0,
    ids: [],
    parts: parts.map((p) => ({ ...p, mesh: newMesh(p.geometry, p.material, 16) })),
  });
  return new Map([
    [MoverKind.truck, make(true, truck)],
    [MoverKind.tug, make(false, tug)],
    [MoverKind.reachStacker, make(true, rs)],
    [MoverKind.hmc, make(true, hmc)],
    [MoverKind.rtg, make(true, rtg)],
    [MoverKind.externalTruck, make(true, owner)],
  ]);
}

function newMesh(geometry: THREE.BufferGeometry, material: THREE.Material, size: number) {
  const mesh = new THREE.InstancedMesh(geometry, material, size);
  mesh.count = 0;
  mesh.frustumCulled = false;
  return mesh;
}

/**
 * times: the game times to draw at (the shared drawing clock,
 * render/renderClock.ts). Without one, the newest pose of everything.
 */
export function createMoverLayer(
  surface: SurfaceIndex = new SurfaceIndex(),
  times: DrawTimes = { craneTime: Infinity, moverTime: Infinity },
): MoverLayer {
  let kinds = looks(DEFAULT_TRUCK_DECK_M);
  const group = new THREE.Group();
  group.name = 'movers';
  for (const k of kinds.values()) for (const p of k.parts) group.add(p.mesh);
  const trucks = createTruckDrawer(group, surface); // the detailed trucks (setEquipment)
  const tugs = createTugDrawer(group); // the detailed tugboats (setEquipment)
  const yardMachines = createYardMachineDrawer(group, surface); // the detailed RTGs, reach stackers

  // The detailed HMC (setEquipment), and the cranes drawn with it.
  let hmc: { item: HmcItem; lods: ModelLods } | null = null;
  const cranes = new Map<number, DrawnCrane>();
  const craneMaterial = modelMaterial();
  const hooks = new Map<number, HookPose>(); // this frame
  let craneViews = new Map<number, CraneView>();
  let frameNo = 0;
  let snapTime = -Infinity; // the latest snapshot's gameTime (the latch rule)
  const camPos = new THREE.Vector3();

  const dropCrane = (id: number) => {
    const c = cranes.get(id);
    if (c) group.remove(c.root);
    cranes.delete(id);
  };

  const newCrane = (id: number, lods: ModelLods): DrawnCrane => {
    const root = new THREE.Group();
    root.userData.unitId = id;
    const near = new THREE.Mesh(lods.lod0, craneMaterial);
    near.name = 'lod0';
    const far = new THREE.Mesh(lods.lod1, craneMaterial);
    far.name = 'lod1';
    root.add(near, far);
    const parts: Record<string, THREE.Object3D | undefined> = {};
    for (const p of Object.values(lods.parts ?? {})) if (p.parent === null) root.add(p.clone());
    for (const name of Object.keys(lods.parts ?? {})) parts[name] = root.getObjectByName(name);
    const lodObjects: THREE.Object3D[] = [];
    root.traverse((o) => {
      if (o.name === 'lod0' || o.name === 'lod1') lodObjects.push(o);
    });
    const c: DrawnCrane = { root, parts, lodObjects, lod: 1, seen: 0 };
    setCraneLod(c, 1);
    group.add(root);
    cranes.set(id, c);
    return c;
  };

  const setCraneLod = (c: DrawnCrane, lod: Lod) => {
    c.lod = lod;
    for (const o of c.lodObjects) o.visible = o.name === `lod${lod}`;
  };

  /**
   * Draws crane id (the movers put its body at x, z, heading) with its hook
   * at the crane time; its body follows the mover time.
   */
  const drawCrane = (
    id: number,
    x: number,
    z: number,
    heading: number,
    camera?: THREE.Camera,
    designView?: boolean,
  ) => {
    if (!hmc) return;
    const c = cranes.get(id) ?? newCrane(id, hmc.lods);
    c.seen = frameNo;
    const m = craneViews.get(id)?.motion;
    let key: CraneKey | null = null;
    if (m) {
      // Not past a latch the snapshot has not shown yet: the load has not changed hands.
      const hold = (t: number) =>
        m.latchAt !== null && m.latchAt >= snapTime ? Math.min(t, m.latchAt) : t;
      const at = hold(times.craneTime);
      const bodyAt = hold(times.moverTime);
      const first = m.keys[0]!;
      const last = m.keys[m.keys.length - 1]!;
      const held = m.latchAt !== null || m.waiting;
      if (bodyAt >= first.t && (bodyAt <= last.t || held)) {
        // At work the crane stands still where its motion was planned (from
        // when the movers got there, so it does not jump ahead of them).
        x = m.center.x;
        z = m.center.z;
        heading = m.heading;
      }
      if (at <= last.t || held) {
        key = poseAt(m, at, easeSegment);
      } else {
        // Done: the hook stays put relative to the crane, which may drive and turn.
        const turn = heading - m.heading;
        key = { ...last, angle: last.angle + turn, yaw: last.yaw + turn };
      }
    }
    const groundY = surface.topAt(x, z); // the quay deck
    c.root.position.set(x, groundY, z);
    c.root.rotation.y = heading;
    if (!key) return;
    const { tipX } = poseHmc(c.parts, hmc.item, {
      slew: key.angle - heading,
      radius: key.radius,
      hookY: key.y - groundY,
      yaw: key.yaw - key.angle,
      size: m!.spreader,
    });
    hooks.set(id, {
      x: x + Math.cos(key.angle) * tipX,
      y: key.y,
      z: z - Math.sin(key.angle) * tipX,
      yaw: key.yaw,
    });
    const r = hmc.item.specs.outreachM ?? 0;
    const lod: Lod = designView
      ? 1
      : camera
        ? chooseLod(
            distanceToBox(camPos.x, camPos.y, camPos.z, {
              minX: x - r,
              maxX: x + r,
              minY: 0,
              maxY: r,
              minZ: z - r,
              maxZ: z + r,
            }),
            c.lod,
          )
        : c.lod;
    if (lod !== c.lod) setCraneLod(c, lod);
  };

  // Where each object is this frame (interpolated), for carryMatrix().
  const drawnAt = new Map<number, number>(); // id -> offset in poses
  let poses = new Float64Array(0); // x, z, heading, kind per object
  const carryPos = new THREE.Vector3();
  const carryRot = new THREE.Quaternion();

  const history = new FrameHistory<Frame>();
  let pickId = 0;
  const pickOffset = (f: Frame) => f.index.get(pickId);

  /** Instances per kind for the newest frame (some kinds are drawn by their own drawers). */
  const recount = (data: Float32Array) => {
    const counts = new Map<number, number>();
    for (let o = 0; o < data.length; o += MOVER_STRIDE) {
      counts.set(data[o + 1]!, (counts.get(data[o + 1]!) ?? 0) + 1);
    }
    for (const [kind, k] of kinds) {
      // HMCs with the detailed model are drawn one by one (update), trucks and
      // tugboats by their drawers.
      const own =
        (kind === MoverKind.hmc && hmc) ||
        trucks.has(kind) ||
        (kind === MoverKind.tug && tugs.has()) ||
        yardMachines.has(kind);
      k.count = own ? 0 : (counts.get(kind) ?? 0);
      for (const p of k.parts) {
        if (k.count > p.mesh.instanceMatrix.count) {
          // More objects than room: replace the mesh with a bigger one.
          group.remove(p.mesh);
          p.mesh.dispose();
          p.mesh = newMesh(p.geometry, p.material, k.count * 2);
          group.add(p.mesh);
        }
        p.mesh.count = k.count;
      }
    }
  };

  const matrix = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const rot = new THREE.Quaternion();
  const one = new THREE.Vector3(1, 1, 1);
  const up = new THREE.Vector3(0, 1, 0);

  return {
    object: group,

    setEquipment(items, gateTrucks) {
      for (const id of [...cranes.keys()]) dropCrane(id);
      const item = items.find(hasHmcModel);
      hmc = item ? { item, lods: buildHmcModel(item) } : null;
      // The truck stand-in with its deck at the catalog's height.
      const terminal = items.find((i) => i.kind === 'terminalTruck');
      const deck = terminal?.specs.deckHeightM ?? DEFAULT_TRUCK_DECK_M;
      CARRY[MoverKind.truck] = { forwardM: 0, upM: deck, yaw: 0 };
      if (gateTrucks) CARRY[MoverKind.externalTruck]!.upM = gateTrucks.deckHeightM;
      // The detailed trucks.
      const models: TruckModelInput[] = [];
      if (terminal?.truckModel) {
        models.push({ kind: MoverKind.truck, spec: terminal.truckModel, deckM: deck });
      }
      if (gateTrucks?.truckModel) {
        models.push({
          kind: MoverKind.externalTruck,
          spec: gateTrucks.truckModel,
          deckM: gateTrucks.deckHeightM,
        });
      }
      trucks.setModels(models);
      tugs.setModel(items.find(hasTugModel) ?? null);
      yardMachines.setModels(items);
      for (const k of kinds.values()) {
        for (const p of k.parts) {
          group.remove(p.mesh);
          p.mesh.dispose();
          p.geometry.dispose();
          p.material.dispose();
        }
      }
      kinds = looks(deck);
      for (const k of kinds.values()) for (const p of k.parts) group.add(p.mesh);
      const latest = history.latest;
      if (latest) recount(latest.data.data);
    },

    pushCranes(views, gameTime) {
      snapTime = gameTime;
      craneViews = new Map(views.map((v) => [v.id, v]));
    },

    reset() {
      history.clear();
      snapTime = -Infinity;
    },

    pushYardMachines(views) {
      yardMachines.setViews(views);
    },

    push(data, gameTime) {
      const index = new Map<number, number>();
      for (let o = 0; o < data.length; o += MOVER_STRIDE) index.set(data[o]!, o);
      history.push(gameTime, { data, index });
      recount(data);
    },

    update(camera, designView) {
      const latest = history.latest;
      if (!latest) return;
      frameNo++;
      hooks.clear();
      camera?.getWorldPosition(camPos);
      trucks.begin(camera ? camPos : null, designView ?? false);
      tugs.begin(camera ? camPos : null, designView ?? false);
      yardMachines.begin(camera ? camPos : null, designView ?? false);
      const d = latest.data.data;
      const next = new Map<number, number>(); // kind -> next instance index
      drawnAt.clear();
      if (poses.length < (d.length / MOVER_STRIDE) * 4) poses = new Float64Array(d.length);
      for (let o = 0; o < d.length; o += MOVER_STRIDE) {
        const k = kinds.get(d[o + 1]!);
        if (!k) continue;
        let x = d[o + 2]!;
        let z = d[o + 3]!;
        let heading = d[o + 4]!;
        // Between the two frames around the mover time, by game time.
        pickId = d[o]!;
        const p = history.around(times.moverTime, pickOffset);
        if (p) {
          const a = p.aFrame.data;
          const b = p.bFrame.data;
          const f = p.f;
          x = a[p.a + 2]! + (b[p.b + 2]! - a[p.a + 2]!) * f;
          z = a[p.a + 3]! + (b[p.b + 3]! - a[p.a + 3]!) * f;
          heading = lerpAngle(a[p.a + 4]!, b[p.b + 4]!, f);
        }
        const at = drawnAt.size * 4;
        drawnAt.set(d[o]!, at);
        poses[at] = x;
        poses[at + 1] = z;
        poses[at + 2] = heading;
        poses[at + 3] = d[o + 1]!;
        if (d[o + 1] === MoverKind.hmc && hmc) {
          drawCrane(d[o]!, x, z, heading, camera, designView);
          continue;
        }
        if (trucks.has(d[o + 1]!)) {
          trucks.add(d[o]!, d[o + 1]!, x, z, heading);
          continue;
        }
        if (d[o + 1] === MoverKind.tug && tugs.has()) {
          tugs.add(d[o]!, x, z, heading);
          continue;
        }
        if (yardMachines.has(d[o + 1]!)) {
          const hook = yardMachines.add(d[o]!, d[o + 1]!, x, z, heading, times, snapTime);
          if (hook) hooks.set(d[o]!, hook);
          continue;
        }
        // Land units on the top under them (render/surface.ts); tugboats on the sea.
        pos.set(x, k.onLand ? surface.topAt(x, z) : 0, z);
        rot.setFromAxisAngle(up, heading);
        matrix.compose(pos, rot, one);
        const i = next.get(d[o + 1]!) ?? 0;
        next.set(d[o + 1]!, i + 1);
        k.ids[i] = d[o]!;
        for (const part of k.parts) part.mesh.setMatrixAt(i, matrix);
      }
      trucks.end();
      tugs.end();
      yardMachines.end();
      for (const [id, c] of cranes) if (c.seen !== frameNo) dropCrane(id);
      for (const k of kinds.values()) {
        k.ids.length = k.count;
        for (const part of k.parts) part.mesh.instanceMatrix.needsUpdate = true;
      }
    },

    pick(raycaster) {
      let best: { id: number; distance: number } | null = null;
      for (const k of kinds.values()) {
        if (k.count === 0) continue;
        for (const part of k.parts) {
          // The objects move: the bounding sphere from the last pick is stale.
          part.mesh.computeBoundingSphere();
          for (const hit of raycaster.intersectObject(part.mesh, false)) {
            const id = hit.instanceId !== undefined ? k.ids[hit.instanceId] : undefined;
            if (id !== undefined && (!best || hit.distance < best.distance)) {
              best = { id, distance: hit.distance };
            }
          }
        }
      }
      for (const [id, c] of cranes) {
        const [hit] = raycaster.intersectObject(c.root, true);
        if (hit && (!best || hit.distance < best.distance)) best = { id, distance: hit.distance };
      }
      for (const hit of [
        trucks.pick(raycaster),
        tugs.pick(raycaster),
        yardMachines.pick(raycaster),
      ]) {
        if (hit && (!best || hit.distance < best.distance)) best = hit;
      }
      return best?.id ?? null;
    },

    positionOf(id) {
      const at = drawnAt.get(id);
      if (at !== undefined) return { x: poses[at]!, z: poses[at + 1]! };
      const d = history.latest?.data.data;
      if (!d) return null;
      for (let o = 0; o < d.length; o += MOVER_STRIDE) {
        if (d[o] === id) return { x: d[o + 2]!, z: d[o + 3]! };
      }
      return null;
    },

    spreaderMatrix(id, out) {
      const h = hooks.get(id);
      if (!h) return false;
      carryRot.setFromAxisAngle(up, h.yaw);
      out.compose(carryPos.set(h.x, h.y, h.z), carryRot, one);
      return true;
    },

    carryMatrix(id, out, heightM, alongM = 0) {
      if (trucks.carryMatrix(id, out, alongM)) return true;
      const h = hooks.get(id);
      if (h) {
        // Under the spreader: the container's top at the spreader's bottom.
        carryRot.setFromAxisAngle(up, h.yaw);
        out.compose(carryPos.set(h.x, h.y - heightM, h.z), carryRot, one);
        return true;
      }
      const at = drawnAt.get(id);
      if (at === undefined) return false;
      const kind = poses[at + 3]!;
      const spot = CARRY[kind];
      const k = kinds.get(kind);
      if (!spot || !k) return false;
      const heading = poses[at + 2]!;
      const yaw = heading + spot.yaw;
      // The model's +x turned by heading points to (cos, -sin) on the ground.
      carryPos.set(
        poses[at]! + Math.cos(heading) * spot.forwardM + Math.cos(yaw) * alongM,
        (k.onLand ? surface.topAt(poses[at]!, poses[at + 1]!) : 0) + spot.upM,
        poses[at + 1]! - Math.sin(heading) * spot.forwardM - Math.sin(yaw) * alongM,
      );
      carryRot.setFromAxisAngle(up, yaw);
      out.compose(carryPos, carryRot, one);
      return true;
    },
  };
}
