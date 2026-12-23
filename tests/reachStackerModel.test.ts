// The reach stacker model (render/models/reachStacker.ts, Task 37): its
// size from its item, the moving parts, two LODs, a boom that luffs and
// extends to put the spreader where the sim's spreader is (over the
// truck, onto the rows), and the movers layer drawing its motion.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import equipmentJson from '../src/data/equipment.json';
import rulesJson from '../src/data/rules.json';
import { createMoverLayer } from '../src/render/layers/movers';
import { triangleCount } from '../src/render/models/build';
import {
  buildReachStackerModel,
  hasReachStackerModel,
  poseReachStacker,
  reachStackerBoom,
} from '../src/render/models/reachStacker';
import { CONTAINER_HEIGHT_M, yardSlotCenter } from '../src/shared/geometry';
import { MOVER_STRIDE, MoverKind } from '../src/shared/protocol';
import type { Container, EquipmentData, RulesData } from '../src/shared/types';
import { acrossOf, reachStackerAcross, truckAcross } from '../src/shared/yardMachines';
import { laneSpot } from '../src/sim/systems/yard';
import { YARD, addUnit, runUntil, terminal } from '../src/sim/testing/terminal';
import { yardMachineView, yardTierBaseY } from '../src/sim/yardWork';

const equipment = equipmentJson as EquipmentData;
const rules = rulesJson as RulesData;
const item = equipment.items.find((i) => i.id === 'reach-stacker-45')!;
if (!hasReachStackerModel(item)) throw new Error('the reach stacker has no model spec');
const spec = item.reachStackerModel;

/** World position of a part's local point. */
const world = (o: THREE.Object3D, x = 0, y = 0, z = 0) => {
  o.updateWorldMatrix(true, false);
  return new THREE.Vector3(x, y, z).applyMatrix4(o.matrixWorld);
};

describe('reach stacker in its block (shared/yardMachines.ts)', () => {
  it('works from the drive lane beside the truck, its front clear of the truck', () => {
    const shape = { center: { x: 0, z: 0 }, rotation: 0, lengthM: 100, widthM: 40 };
    const block = { origin: { x: -50, z: -2.5 }, rows: 6 };
    const middle = reachStackerAcross(shape, block, rules.yard, spec);
    const truck = truckAcross(shape, block, rules.yard);
    expect(middle + spec.frontM + spec.truckClearM).toBeCloseTo(truck.side, 9);
    // In the drive lane: inside the block, on the lane's side of the rows.
    expect(middle - spec.chassis.rearM).toBeGreaterThan(-shape.widthM / 2);
    expect(middle).toBeLessThan(acrossOf(shape, block.origin));
  });
});

describe('reach stacker model', () => {
  const model = buildReachStackerModel(item);
  const parts = model.parts!;

  it('stands on the ground, as long and wide as its chassis', () => {
    for (const g of [model.lod0, model.lod1]) {
      const b = g.boundingBox!;
      expect(b.min.y).toBeCloseTo(0, 6);
      expect(b.min.x).toBeCloseTo(-spec.chassis.rearM, 6);
      expect(b.max.x).toBeCloseTo(spec.frontM, 6);
      expect(b.max.z - b.min.z).toBeGreaterThanOrEqual(spec.chassis.widthM - 1e-6);
      expect(b.max.z - b.min.z).toBeLessThan(spec.chassis.widthM + 0.2);
    }
  });

  it('has the moving parts, each with two LODs; LOD1 lighter, all low-poly', () => {
    expect(Object.keys(parts).sort()).toEqual([
      'boom',
      'boomInner',
      'cylinder',
      'head',
      'spreader',
    ]);
    expect(parts.boomInner!.parent).toBe(parts.boom);
    for (const p of Object.values(parts)) {
      expect(p.children.map((c) => c.name).filter((n) => n.startsWith('lod'))).toEqual([
        'lod0',
        'lod1',
      ]);
    }
    const lodTris = (lod: 0 | 1) => {
      let n = triangleCount(lod === 0 ? model.lod0 : model.lod1);
      for (const p of Object.values(parts)) {
        if (p.parent !== null) continue;
        p.traverse((o) => {
          if (!(o instanceof THREE.Mesh)) return;
          for (let q: THREE.Object3D | null = o; q; q = q.parent) {
            if (q.name === `lod${1 - lod}`) return;
            if (q.name === `lod${lod}`) break;
          }
          n += triangleCount(o.geometry);
        });
      }
      return n;
    };
    expect(lodTris(1)).toBeLessThan(lodTris(0) * 0.6);
    expect(lodTris(0)).toBeLessThan(3000);
  });

  it('luffs and extends the boom to hang the spreader where the pose says', () => {
    for (const pose of [
      { reach: 9, hookY: 3, yaw: Math.PI / 2, size: 40 as const },
      { reach: 16, hookY: 11, yaw: 1.4, size: 20 as const },
    ]) {
      const b = poseReachStacker(parts, item, pose);
      expect(b.tipX).toBeCloseTo(pose.reach, 6);
      const s = world(parts.spreader!);
      expect(s.x).toBeCloseTo(pose.reach, 6);
      expect(s.y).toBeCloseTo(pose.hookY, 6);
      expect(parts.spreader!.rotation.y).toBeCloseTo(pose.yaw, 9);
      // The inner section's tip is the head's pin, the head hangs straight down from it.
      const tip = world(parts.boomInner!);
      const head = world(parts.head!);
      expect(tip.x).toBeCloseTo(head.x, 6);
      expect(tip.y).toBeCloseTo(head.y, 6);
      expect(head.y - spec.head.dropM - spec.spreader.heightM).toBeCloseTo(pose.hookY, 6);
      // The cylinders reach from the frame to under the boom, boomAtM from the pin.
      const end = world(parts.cylinder!, 1, 0, 0);
      const under = world(parts.boom!, spec.cylinder.boomAtM, -spec.boom.depthM / 2, 0);
      expect(end.distanceTo(under)).toBeLessThan(1e-6);
    }
  });

  it('keeps the boom all in when the spreader is close, and extends it beyond its stroke if it must', () => {
    const near = reachStackerBoom(spec, { reach: 0, hookY: 0.5, yaw: 0, size: 40 });
    expect(near.extension).toBe(0);
    const far = reachStackerBoom(spec, { reach: 30, hookY: 3, yaw: 0, size: 40 });
    expect(far.extension).toBeGreaterThan(spec.boom.maxExtensionM);
    expect(far.tipX).toBeCloseTo(30, 6);
  });
});

describe('movers layer: a reach stacker at work (motion from the sim)', () => {
  it('puts the spreader on the container on its stack at the latch, reaching over the truck', () => {
    const t = terminal();
    const rs = addUnit(t.w, 'reach-stacker-45', YARD.center, { at: 'yard', blockId: t.yardId });
    const block = t.w.yardBlocks.find((b) => b.id === t.yardId)!;
    const bay = block.slotSizes.indexOf(40) * 2;
    const c: Container = {
      id: t.w.nextId++,
      code: 'TEST',
      size: 40,
      highCube: false,
      weightT: 10,
      flow: 'import',
      lineId: 'lembayung',
      contractId: 0,
      loc: { at: 'yard', blockId: t.yardId, bay, row: 1, tier: 1 },
    };
    t.w.containers.set(c.id, c);
    t.w.jobs.push({
      id: t.w.nextId++,
      kind: 'pickup',
      containerId: c.id,
      stage: 'yard',
      truckId: t.w.nextId++,
      truckParked: true,
      truckPos: laneSpot(t.w, { blockId: t.yardId, bay, row: 1 }, 40)!,
      truckHeading: YARD.rotation,
      passedGate: true,
    });
    runUntil(t.w, () => rs.yardMotion?.half === 'pick');
    const view = yardMachineView(t.w, rs);
    const m = view.motion;
    // Drawn at the latch (the drawing clock's times, render/renderClock.ts).
    const l = createMoverLayer(undefined, { craneTime: m.latchAt!, moverTime: m.latchAt! });
    l.setEquipment(equipment.items);
    const movers = new Float32Array(MOVER_STRIDE);
    movers.set([rs.id, MoverKind.reachStacker, rs.pos.x, rs.pos.z, rs.heading, 0]);
    l.push(movers, 0);
    l.pushCranes([], m.latchAt!);
    l.pushYardMachines([view]);
    l.update();
    const s = new THREE.Matrix4();
    expect(l.spreaderMatrix(rs.id, s)).toBe(true);
    const p = new THREE.Vector3().setFromMatrixPosition(s);
    const slot = yardSlotCenter(block, bay, 1, 40);
    expect(p.x).toBeCloseTo(slot.x, 4);
    expect(p.z).toBeCloseTo(slot.z, 4);
    expect(p.y).toBeCloseTo(yardTierBaseY([], 1) + CONTAINER_HEIGHT_M, 4);
    // At work it faces the rows, the spreader across it (along the block, either way round:
    // it turns the least way, GDD 3.6.10).
    const key = m.keys[m.keys.length - 2]!;
    expect(Math.cos(key.heading - (YARD.rotation + Math.PI / 2))).toBeCloseTo(1, 6);
    expect(Math.abs(Math.sin(key.yaw - YARD.rotation))).toBeLessThan(1e-6);
    // Its front clear of the truck: it reaches over it.
    expect(key.x).toBeGreaterThan(spec.frontM + spec.truckClearM);
  });
});
