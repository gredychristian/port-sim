// Render layer: vehicles, cranes, tugboats (for now: perf test trucks).
//
// Snapshots arrive about 20 times per second, the screen draws about 60.
// The layer keeps the last two snapshots and draws each object between
// them (linear interpolation), so movement looks smooth. The picture is
// about one snapshot (~50 ms) behind the sim, which nobody notices.
import * as THREE from 'three';
import { MOVER_STRIDE } from '../../shared/protocol';
import { LAND_HEIGHT_M } from './terrain';

// Stand-in truck: terminal tractor with a 40 ft chassis (GDD 7.1: yellow/orange).
// Footprint of the terminal truck in equipment.json (render may not import data/).
const TRUCK_SIZE = { length: 18, height: 3, width: 2.6 };
const TRUCK_COLOR = 0xe8a33d;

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

export function createMoverLayer(): MoverLayer {
  const geometry = new THREE.BoxGeometry(TRUCK_SIZE.length, TRUCK_SIZE.height, TRUCK_SIZE.width);
  const material = new THREE.MeshLambertMaterial({ color: TRUCK_COLOR });
  let mesh = new THREE.InstancedMesh(geometry, material, 256);
  mesh.count = 0;
  mesh.frustumCulled = false;
  const group = new THREE.Group();
  group.name = 'movers';
  group.add(mesh);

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
      const count = data.length / MOVER_STRIDE;
      if (count > mesh.instanceMatrix.count) {
        // More objects than room: replace the mesh with a bigger one.
        group.remove(mesh);
        mesh.dispose();
        mesh = new THREE.InstancedMesh(geometry, material, count * 2);
        mesh.frustumCulled = false;
        group.add(mesh);
      }
      mesh.count = count;
    },

    update(nowMs) {
      if (!cur) return;
      // t goes 0 -> 1 over one snapshot interval after cur arrived.
      const interval = prev ? Math.max(1, cur.timeMs - prev.timeMs) : 1;
      const t = prev ? Math.min(1, Math.max(0, (nowMs - cur.timeMs) / interval)) : 1;
      const d = cur.data;
      for (let i = 0, o = 0; o < d.length; i++, o += MOVER_STRIDE) {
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
        pos.set(x, LAND_HEIGHT_M + TRUCK_SIZE.height / 2, z);
        rot.setFromAxisAngle(up, heading);
        matrix.compose(pos, rot, one);
        mesh.setMatrixAt(i, matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}
