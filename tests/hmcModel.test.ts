// The HMC model (render/models/hmc.ts, Task 35): the footprint of its
// item, the moving parts, two LODs, and a pose that hangs the spreader
// where the sim's hook is. And the movers layer drawing a crane's motion:
// the load hangs under the spreader, and never changes hands before the
// snapshot that moves it (at 1200x too).
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import equipmentJson from '../src/data/equipment.json';
import { createMoverLayer } from '../src/render/layers/movers';
import { LAND_HEIGHT_M } from '../src/render/layers/terrain';
import { triangleCount } from '../src/render/models/build';
import { buildHmcModel, hasHmcModel, poseHmc } from '../src/render/models/hmc';
import { boomFor, boomLengthM } from '../src/shared/craneMotion';
import { easeSegment } from '../src/shared/easing';
import { MOVER_STRIDE, MoverKind, type CraneView } from '../src/shared/protocol';
import type { CraneMotion, EquipmentData } from '../src/shared/types';

const equipment = equipmentJson as EquipmentData;
const item = equipment.items.find((i) => i.id === 'hmc-lhm-420')!;
if (!hasHmcModel(item)) throw new Error('the HMC has no model spec');

/** All triangles of the meshes of one LOD in a part tree. */
function partTriangles(root: THREE.Object3D, lod: 0 | 1): number {
  let n = 0;
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    for (let p: THREE.Object3D | null = o; p; p = p.parent) {
      if (p.name === `lod${1 - lod}`) return;
      if (p.name === `lod${lod}`) break;
    }
    n += triangleCount(o.geometry);
  });
  return n;
}

describe('HMC model', () => {
  const model = buildHmcModel(item);
  const parts = model.parts!;

  it('stands on the ground within its footprint, outriggers at the corners', () => {
    for (const g of [model.lod0, model.lod1]) {
      const b = g.boundingBox!;
      expect(b.min.y).toBeCloseTo(0, 6);
      expect(b.max.x - b.min.x).toBeCloseTo(item.footprint.lengthM, 6);
      expect(b.max.z - b.min.z).toBeCloseTo(item.footprint.widthM, 6);
    }
  });

  it('has the moving parts, slew holding the others, each with two LODs', () => {
    expect(Object.keys(parts).sort()).toEqual(['boom', 'hoist', 'slew', 'spreader', 'stay']);
    expect(parts.slew!.parent).toBeNull();
    for (const name of ['boom', 'stay', 'hoist', 'spreader'])
      expect(parts[name]!.parent).toBe(parts.slew);
    for (const p of Object.values(parts)) {
      expect(p.children.map((c) => c.name).filter((n) => n.startsWith('lod'))).toEqual([
        'lod0',
        'lod1',
      ]);
    }
    // LOD1 is the silhouette: far fewer triangles; the whole crane stays low-poly.
    const near = triangleCount(model.lod0) + partTriangles(parts.slew!, 0);
    const far = triangleCount(model.lod1) + partTriangles(parts.slew!, 1);
    expect(far).toBeLessThan(near / 3);
    expect(near).toBeLessThan(5000);
  });

  it('is about 30 m tall with a boom of 45 to 50 m', () => {
    const top = new THREE.Box3().setFromObject(
      parts.slew!.children.find((c) => c.name === 'lod0')!,
    );
    expect(top.max.y).toBeGreaterThan(28);
    expect(top.max.y).toBeLessThan(33);
    const len = boomLengthM(item.modelSpec, item.specs.outreachM!);
    expect(len).toBeGreaterThanOrEqual(45);
    expect(len).toBeLessThanOrEqual(50);
  });

  it('poses the spreader under the boom tip at the hook height, turned to its yaw', () => {
    const pose = { slew: 0.7, radius: 30, hookY: 6, yaw: 0.3, size: 20 as const };
    const { tipX } = poseHmc(parts, item, pose);
    expect(tipX).toBeCloseTo(30, 6);
    expect(parts.slew!.rotation.y).toBe(0.7);
    const b = boomFor(item.modelSpec, item.specs.outreachM!, 30);
    expect(parts.boom!.rotation.z).toBeCloseTo(b.luff, 9);
    const s = parts.spreader!;
    expect(s.position.x).toBeCloseTo(30, 6);
    expect(s.position.y).toBeCloseTo(6, 6);
    expect(s.rotation.y).toBe(0.3);
    // The ropes reach from the tip down to the headblock.
    const h = parts.hoist!;
    expect(h.position.y).toBeCloseTo(b.tipY, 6);
    const sp = item.modelSpec.spreader;
    expect(h.position.y - h.scale.y).toBeCloseTo(6 + sp.heightM + sp.headblockM, 6);
    // A 20 ft spreader is shorter than a 40 ft one.
    const ends = () => {
      const xs: number[] = [];
      s.traverse((o) => {
        if (o.name === 'spreaderEnd') xs.push(o.position.x);
      });
      return xs;
    };
    expect(ends()).toEqual([-6.058 / 2, 6.058 / 2]);
    poseHmc(parts, item, { ...pose, size: 40 });
    expect(ends()).toEqual([-12.192 / 2, 12.192 / 2]);
  });
});

describe('movers layer: an HMC at work', () => {
  /** A crane at (100, -50) heading east, picking a container 25 m north and putting it down. */
  const motion: CraneMotion = {
    center: { x: 100, z: -50 },
    heading: 0,
    keys: [
      { t: 0, angle: 0, radius: 20, y: 30, yaw: 0 },
      { t: 29, angle: Math.PI / 2, radius: 25, y: 30, yaw: Math.PI / 2 },
      { t: 47, angle: Math.PI / 2, radius: 25, y: 10, yaw: Math.PI / 2 },
      { t: 54, angle: Math.PI / 2, radius: 25, y: 10, yaw: Math.PI / 2 },
      { t: 72, angle: Math.PI / 2, radius: 25, y: 30, yaw: Math.PI / 2 },
    ],
    latchAt: 54,
    endAt: 72,
    spreader: 40,
    half: 'pick',
  };
  const crane = 7;
  const movers = new Float32Array(MOVER_STRIDE);
  movers.set([crane, MoverKind.hmc, 100, -50, 0, 0]);

  // The drawing clock's times, set by each test (render/renderClock.ts).
  const times = { craneTime: 0, moverTime: 0 };
  const setTimes = (crane: number, mover = crane) => {
    times.craneTime = crane;
    times.moverTime = mover;
  };
  function layer() {
    const l = createMoverLayer(undefined, times);
    l.setEquipment(equipment.items);
    return l;
  }
  const at = (l: ReturnType<typeof layer>) => {
    const m = new THREE.Matrix4();
    expect(l.spreaderMatrix(crane, m)).toBe(true);
    return new THREE.Vector3().setFromMatrixPosition(m);
  };

  it('draws the hook where the motion is, and the container hangs under the spreader', () => {
    const l = layer();
    l.push(movers, 0);
    l.pushCranes([{ id: crane, motion } satisfies CraneView], 61); // after the latch
    setTimes(60);
    l.update();
    const p = at(l);
    // 25 m north of the crane (z - 25), the spreader's bottom 10 m up... then up at 30 by
    // t 72, starting softly (shared/easing.ts).
    expect(p.x).toBeCloseTo(100, 4);
    expect(p.z).toBeCloseTo(-75, 4);
    expect(p.y).toBeCloseTo(10 + (30 - 10) * easeSegment(6 / 18), 4);
    const c = new THREE.Matrix4();
    expect(l.carryMatrix(crane, c, 2.59)).toBe(true);
    expect(new THREE.Vector3().setFromMatrixPosition(c).y).toBeCloseTo(p.y - 2.59, 6);
    // The crane's body stands where the motion was planned, on the ground.
    const root = l.object.children.find((o) => o.userData.unitId === crane)!;
    expect(root.position.y).toBe(LAND_HEIGHT_M);
  });

  it('at 1200x waits at the latch until the snapshot shows the load changed hands', () => {
    const l = layer();
    l.push(movers, 0);
    l.pushCranes([{ id: crane, motion }], 40);
    setTimes(64); // past the latch (54), but the sim has not latched yet
    l.update();
    expect(at(l).y).toBeCloseTo(10, 6);
    // The next snapshot: latched (latchAt null), the hook goes on.
    l.pushCranes([{ id: crane, motion: { ...motion, latchAt: null } }], 70);
    l.update();
    expect(at(l).y).toBeCloseTo(10 + (30 - 10) * easeSegment(10 / 18), 4);
    setTimes(500);
    l.update();
    expect(at(l).y).toBeCloseTo(30, 6); // done: up at travel height
  });

  it('its body follows the mover time: it drives in, then stands where the motion was planned', () => {
    const l = layer();
    const driving = new Float32Array(MOVER_STRIDE);
    driving.set([crane, MoverKind.hmc, 90, -50, 0, 0]);
    l.push(driving, -3);
    l.push(movers, 0);
    l.pushCranes([{ id: crane, motion }], 2);
    const root = () => l.object.children.find((o) => o.userData.unitId === crane)!;
    // The hook already moves (crane time 1), the body is still on its way (mover time -1.5).
    setTimes(1, -1.5);
    l.update();
    expect(root().position.x).toBeCloseTo(95, 6);
    setTimes(4, 0.5);
    l.update();
    expect(root().position.x).toBe(100);
  });
});
