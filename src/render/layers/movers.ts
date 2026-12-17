// Render layer: vehicles, cranes, tugboats (for now: trucks and tugboats).
//
// Snapshots arrive about 20 times per second, the screen draws about 60.
// The layer keeps the last two snapshots and draws each object between
// them (linear interpolation), so movement looks smooth. The picture is
// about one snapshot (~50 ms) behind the sim, which nobody notices.
//
// Each kind (MoverKind) has its own look: one InstancedMesh per part, all
// parts of a kind sharing the same instance matrices.
import * as THREE from 'three';
import { MOVER_STRIDE, MoverKind } from '../../shared/protocol';
import { LAND_HEIGHT_M } from './terrain';

// Sizes from equipment.json footprints (render may not import data/).
// Stand-in truck: terminal tractor with a 40 ft chassis (GDD 7.1: yellow/orange).
const TRUCK_SIZE = { length: 18, height: 3, width: 2.6 };
const TRUCK_COLOR = 0xe8a33d;
// Tugboat (tug-asd-28): 28 x 10 m, red hull, white wheelhouse forward.
const TUG_SIZE = { length: 28, width: 10 };
const TUG_HULL_COLOR = 0xb3342b;
const TUG_HOUSE_COLOR = 0xf2f2f2;

interface Frame {
  data: Float32Array;
  timeMs: number; // when it arrived on the main thread
}

export interface MoverLayer {
  object: THREE.Object3D;
  push(movers: Float32Array, timeMs: number): void; // a new snapshot arrived
  update(nowMs: number): void; // once per frame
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
  at: { x: number; y: number },
  color: number,
): { geometry: THREE.BufferGeometry; material: THREE.Material } {
  const geometry = new THREE.BoxGeometry(length, height, width);
  geometry.translate(at.x, at.y, 0);
  return { geometry, material: new THREE.MeshLambertMaterial({ color }) };
}

interface KindLook {
  baseY: number; // y of the object's origin
  parts: { geometry: THREE.BufferGeometry; material: THREE.Material; mesh: THREE.InstancedMesh }[];
  count: number; // objects of this kind in the current frame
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
  const make = (baseY: number, parts: ReturnType<typeof boxPart>[]): KindLook => ({
    baseY,
    count: 0,
    parts: parts.map((p) => ({ ...p, mesh: newMesh(p.geometry, p.material, 16) })),
  });
  return new Map([
    [MoverKind.truck, make(LAND_HEIGHT_M, truck)],
    [MoverKind.tug, make(0, tug)],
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
        for (const part of k.parts) part.mesh.setMatrixAt(i, matrix);
      }
      for (const k of kinds.values()) {
        for (const part of k.parts) part.mesh.instanceMatrix.needsUpdate = true;
      }
    },
  };
}
