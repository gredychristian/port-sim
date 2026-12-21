// Render layer: vehicles, cranes, tugboats: terminal trucks, reach
// stackers, HMCs, RTGs (on the road or standing still), and tugboats.
//
// Snapshots arrive about 20 times per second, the screen draws about 60.
// The layer keeps the last two snapshots and draws each object between
// them (linear interpolation), so movement looks smooth. The picture is
// about one snapshot (~50 ms) behind the sim, which nobody notices.
//
// Each kind (MoverKind) has its own look: one InstancedMesh per part, all
// parts of a kind sharing the same instance matrices. Models are built
// along +x (forward) and turned by the heading. pick() finds the object
// under the cursor (its id), so units can be selected.
// Containers on trucks and in the hands of cranes are drawn by the
// container layer (with their line color): carryMatrix() tells it where
// each object holds one this frame.
import * as THREE from 'three';
import { MOVER_STRIDE, MoverKind } from '../../shared/protocol';
import { CONTAINER_WIDTH_M } from '../../shared/geometry';
import { LAND_HEIGHT_M } from './terrain';
import { MOVER } from '../palette';

// Sizes from equipment.json footprints (render may not import data/).
// Stand-in truck: terminal tractor with a 40 ft chassis (GDD 7.1: yellow/orange).
const TRUCK_SIZE = { length: 18, height: 3, width: 2.6 };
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
 * hold it at a fixed spot for now (the boom tip of the HMC, in front of
 * the reach stacker, under the RTG trolley) until their models get moving
 * parts (Tugas 35 and 37).
 */
const CARRY: Record<number, { forwardM: number; upM: number; yaw: number }> = {
  [MoverKind.truck]: { forwardM: 0, upM: TRUCK_SIZE.height, yaw: 0 },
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

interface Frame {
  data: Float32Array;
  timeMs: number; // when it arrived on the main thread
}

export interface MoverLayer {
  object: THREE.Object3D;
  push(movers: Float32Array, timeMs: number): void; // a new snapshot arrived
  update(nowMs: number): void; // once per frame
  pick(raycaster: THREE.Raycaster): number | null; // id of the nearest object hit
  /**
   * Sets out to where object id holds a container this frame (bottom
   * middle, turned with the object). False if the object is not drawn or
   * does not carry containers. Valid after update().
   */
  carryMatrix(id: number, out: THREE.Matrix4): boolean;
}

/** Shortest turn from a to b, so 359 degrees -> 1 degree goes +2, not -358. */
function lerpAngle(a: number, b: number, t: number): number {
  let d = (b - a) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d < -Math.PI) d += 2 * Math.PI;
  return a + d * t;
}

/** A box part, its geometry moved so the object's origin is at (0, baseY, 0). */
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
  baseY: number; // y of the object's origin
  parts: { geometry: THREE.BufferGeometry; material: THREE.Material; mesh: THREE.InstancedMesh }[];
  count: number; // objects of this kind in the current frame
  ids: number[]; // object id of each instance in the current frame (for pick)
}

function looks(): Map<number, KindLook> {
  const truck = [
    boxPart(
      TRUCK_SIZE.length,
      TRUCK_SIZE.height,
      TRUCK_SIZE.width,
      { x: 0, y: TRUCK_SIZE.height / 2 },
      TRUCK_COLOR,
    ),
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
  const make = (baseY: number, parts: ReturnType<typeof boxPart>[]): KindLook => ({
    baseY,
    count: 0,
    ids: [],
    parts: parts.map((p) => ({ ...p, mesh: newMesh(p.geometry, p.material, 16) })),
  });
  return new Map([
    [MoverKind.truck, make(LAND_HEIGHT_M, truck)],
    [MoverKind.tug, make(0, tug)],
    [MoverKind.reachStacker, make(LAND_HEIGHT_M, rs)],
    [MoverKind.hmc, make(LAND_HEIGHT_M, hmc)],
    [MoverKind.rtg, make(LAND_HEIGHT_M, rtg)],
    [MoverKind.externalTruck, make(LAND_HEIGHT_M, owner)],
  ]);
}

function newMesh(geometry: THREE.BufferGeometry, material: THREE.Material, size: number) {
  const mesh = new THREE.InstancedMesh(geometry, material, size);
  mesh.count = 0;
  mesh.frustumCulled = false;
  return mesh;
}

export function createMoverLayer(): MoverLayer {
  const kinds = looks();
  const group = new THREE.Group();
  group.name = 'movers';
  for (const k of kinds.values()) for (const p of k.parts) group.add(p.mesh);

  // Where each object is this frame (interpolated), for carryMatrix().
  const drawnAt = new Map<number, number>(); // id -> offset in poses
  let poses = new Float64Array(0); // x, z, heading, kind per object
  const carryPos = new THREE.Vector3();
  const carryRot = new THREE.Quaternion();

  let prev: Frame | null = null;
  let cur: Frame | null = null;
  let prevIndex = new Map<number, number>(); // id -> offset in prev.data

  const matrix = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const rot = new THREE.Quaternion();
  const one = new THREE.Vector3(1, 1, 1);
  const up = new THREE.Vector3(0, 1, 0);

  return {
    object: group,

    push(data, timeMs) {
      prev = cur;
      cur = { data, timeMs };
      prevIndex = new Map();
      if (prev) {
        for (let o = 0; o < prev.data.length; o += MOVER_STRIDE) {
          prevIndex.set(prev.data[o]!, o);
        }
      }
      const counts = new Map<number, number>();
      for (let o = 0; o < data.length; o += MOVER_STRIDE) {
        counts.set(data[o + 1]!, (counts.get(data[o + 1]!) ?? 0) + 1);
      }
      for (const [kind, k] of kinds) {
        k.count = counts.get(kind) ?? 0;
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
    },

    update(nowMs) {
      if (!cur) return;
      // t goes 0 -> 1 over one snapshot interval after cur arrived.
      const interval = prev ? Math.max(1, cur.timeMs - prev.timeMs) : 1;
      const t = prev ? Math.min(1, Math.max(0, (nowMs - cur.timeMs) / interval)) : 1;
      const d = cur.data;
      const next = new Map<number, number>(); // kind -> next instance index
      drawnAt.clear();
      if (poses.length < (d.length / MOVER_STRIDE) * 4) poses = new Float64Array(d.length);
      for (let o = 0; o < d.length; o += MOVER_STRIDE) {
        const k = kinds.get(d[o + 1]!);
        if (!k) continue;
        let x = d[o + 2]!;
        let z = d[o + 3]!;
        let heading = d[o + 4]!;
        const po = prev ? prevIndex.get(d[o]!) : undefined;
        if (prev && po !== undefined) {
          const p = prev.data;
          x = p[po + 2]! + (x - p[po + 2]!) * t;
          z = p[po + 3]! + (z - p[po + 3]!) * t;
          heading = lerpAngle(p[po + 4]!, heading, t);
        }
        pos.set(x, k.baseY, z);
        rot.setFromAxisAngle(up, heading);
        matrix.compose(pos, rot, one);
        const i = next.get(d[o + 1]!) ?? 0;
        next.set(d[o + 1]!, i + 1);
        k.ids[i] = d[o]!;
        for (const part of k.parts) part.mesh.setMatrixAt(i, matrix);
        const at = drawnAt.size * 4;
        drawnAt.set(d[o]!, at);
        poses[at] = x;
        poses[at + 1] = z;
        poses[at + 2] = heading;
        poses[at + 3] = d[o + 1]!;
      }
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
      return best?.id ?? null;
    },

    carryMatrix(id, out) {
      const at = drawnAt.get(id);
      if (at === undefined) return false;
      const kind = poses[at + 3]!;
      const spot = CARRY[kind];
      const k = kinds.get(kind);
      if (!spot || !k) return false;
      const heading = poses[at + 2]!;
      // The model's +x turned by heading points to (cos, -sin) on the ground.
      carryPos.set(
        poses[at]! + Math.cos(heading) * spot.forwardM,
        k.baseY + spot.upM,
        poses[at + 1]! - Math.sin(heading) * spot.forwardM,
      );
      carryRot.setFromAxisAngle(up, heading + spot.yaw);
      out.compose(carryPos, carryRot, one);
      return true;
    },
  };
}
