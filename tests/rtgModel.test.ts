// The RTG model (render/models/rtg.ts, Task 37): built as wide as its
// block needs (over the truck and the rows), the moving parts, two LODs,
// and a pose that hangs the spreader where the sim's spreader is. And the
// movers layer drawing a yard machine's motion from the sim: the
// container hangs under the spreader, which is on the container's spot
// at the latch, and nothing changes hands before the snapshot does.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import equipmentJson from '../src/data/equipment.json';
import rulesJson from '../src/data/rules.json';
import { createMoverLayer } from '../src/render/layers/movers';
import { triangleCount } from '../src/render/models/build';
import { buildRtgModel, hasRtgModel, poseRtg } from '../src/render/models/rtg';
import { CONTAINER_HEIGHT_M, YARD_ROW_WIDTH_M, yardSlotCenter } from '../src/shared/geometry';
import { MOVER_STRIDE, MoverKind } from '../src/shared/protocol';
import type { Container, EquipmentData, RulesData } from '../src/shared/types';
import {
  rowsAcross,
  rtgFrame,
  rtgSpanM,
  truckAcross,
  wheelTracks,
} from '../src/shared/yardMachines';
import { stepWorld } from '../src/sim/clock';
import { laneSpot } from '../src/sim/systems/yard';
import { YARD, addUnit, runUntil, terminal } from '../src/sim/testing/terminal';
import { yardMachineView, yardTierBaseY } from '../src/sim/yardWork';

const equipment = equipmentJson as EquipmentData;
const rules = rulesJson as RulesData;
const item = equipment.items.find((i) => i.id === 'rtg-6-1')!;
if (!hasRtgModel(item)) throw new Error('the RTG has no model spec');
const spec = item.rtgModel;

/** All triangles of the meshes of one LOD in a part. */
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

describe('RTG span over a block (shared/yardMachines.ts)', () => {
  it('spans about 23 m over a truck and 6 rows', () => {
    const span = rtgSpanM(6, rules.yard, spec);
    expect(span).toBeGreaterThan(22);
    expect(span).toBeLessThan(24.5);
  });

  it('stands its legs clear of the truck and of the rows, for any number of rows', () => {
    for (const rows of [3, 6, 8]) {
      const shape = { center: { x: 0, z: 0 }, rotation: 0.4, lengthM: 100, widthM: 40 };
      const block = { origin: { x: 3, z: -5 }, rows };
      const f = rtgFrame(shape, block, rules.yard, spec);
      const r = rowsAcross(shape, block);
      const truck = truckAcross(shape, block, rules.yard);
      expect(f.spanM).toBeCloseTo(rtgSpanM(rows, rules.yard, spec), 9);
      expect(r.end - r.start).toBeCloseTo(rows * YARD_ROW_WIDTH_M, 9);
      // Near leg's inner side outside the truck's outer side; far leg's past the last row.
      expect(f.near + spec.leg.widthM / 2).toBeLessThan(truck.side);
      expect(f.far - spec.leg.widthM / 2).toBeGreaterThan(r.end);
      // The truck stands between its outer side and the rows.
      expect(truck.side).toBeLessThan(truck.line);
      expect(truck.line).toBeLessThan(r.start);
    }
  });
});

describe('a 6-row container yard across (GDD 4.3.3)', () => {
  const { w, yardId } = terminal();
  const shape = w.structures.find((s) => s.id === yardId)! as typeof YARD;
  const block = w.yardBlocks.find((b) => b.id === yardId)!;
  const r = rowsAcross(shape, block);
  const truck = truckAcross(shape, block, rules.yard);
  const f = rtgFrame(shape, block, rules.yard, spec);
  const tracks = wheelTracks(rules.yard, spec);
  // The widest truck that comes to a yard: a terminal truck or a cargo owner's.
  const truckWidths = [
    ...equipment.items.flatMap((i) =>
      i.truckModel ? [i.truckModel.tractor.widthM, i.truckModel.chassis.widthM] : [],
    ),
    rules.gateTrucks.truckModel.tractor.widthM,
    rules.gateTrucks.truckModel.chassis.widthM,
  ];
  const half = Math.max(...truckWidths) / 2;

  it('is 6 rows, the truck lane, and the wheel tracks: rows x 2.84 + 8.4 m wide', () => {
    expect(block.rows).toBe(6);
    expect(shape.widthM).toBeCloseTo(6 * YARD_ROW_WIDTH_M + 8.4, 9);
    // The first row 6.0 m in from the truck lane's edge, the far edge 2.4 m beyond the last row.
    expect(r.start - -shape.widthM / 2).toBeCloseTo(rules.yard.nearEdgeM, 9);
    expect(shape.widthM / 2 - r.end).toBeCloseTo(rules.yard.farEdgeM, 9);
  });

  it('the truck touches neither the first container nor the RTG leg, in its 4 m lane', () => {
    expect(truck.line).toBeCloseTo(r.start - 2.2, 9);
    // Inner side clear of the first row.
    expect(truck.line + half).toBeLessThan(r.start);
    // Outer side clear of the near leg's inner face.
    expect(truck.line - half).toBeGreaterThan(f.near + spec.leg.widthM / 2);
    // Inside the truck lane (0 to 4 m from the first row).
    expect(truck.line - half).toBeGreaterThan(r.start - rules.yard.truckLaneM);
  });

  it('the wheel tracks lie under the legs, on both sides', () => {
    // 4.1 to 5.7 m out from the first row; 0.5 to 2.1 m beyond the last.
    expect(tracks.near.from).toBeCloseTo(4.1, 6);
    expect(tracks.near.to).toBeCloseTo(5.7, 6);
    expect(tracks.far.from).toBeCloseTo(0.5, 6);
    expect(tracks.far.to).toBeCloseTo(2.1, 6);
    const nearLeg = r.start - f.near;
    const farLeg = f.far - r.end;
    expect(nearLeg).toBeGreaterThan(tracks.near.from);
    expect(nearLeg).toBeLessThan(tracks.near.to);
    expect(farLeg).toBeGreaterThan(tracks.far.from);
    expect(farLeg).toBeLessThan(tracks.far.to);
    // And both tracks on the block.
    expect(r.start - tracks.near.to).toBeGreaterThan(-shape.widthM / 2);
    expect(r.end + tracks.far.to).toBeLessThan(shape.widthM / 2);
  });
});

describe('RTG model', () => {
  const span = rtgSpanM(6, rules.yard, spec);
  const model = buildRtgModel(item, span);
  const parts = model.parts!;
  const l = model.layout;

  it('stands on the ground, as long as its footprint, as wide as its span', () => {
    for (const g of [model.lod0, model.lod1]) {
      const b = g.boundingBox!;
      expect(b.min.y).toBeCloseTo(0, 6);
      expect(b.max.x - b.min.x).toBeCloseTo(item.footprint.lengthM, 6);
      expect(b.min.z).toBeGreaterThanOrEqual(l.minZ - 1e-6);
      expect(b.max.z).toBeLessThanOrEqual(l.maxZ + 1e-6);
    }
    const near = model.lod0.boundingBox!;
    expect(near.min.z).toBeCloseTo(l.minZ, 5);
    expect(near.max.z).toBeCloseTo(l.maxZ, 5);
    expect(l.maxZ - l.minZ).toBeGreaterThan(span);
    // A wider block, a wider RTG.
    const wide = buildRtgModel(item, rtgSpanM(8, rules.yard, spec)).layout;
    expect(wide.maxZ - wide.minZ).toBeGreaterThan(l.maxZ - l.minZ + 5);
  });

  it('has the moving parts, each with two LODs; LOD1 far lighter, all low-poly', () => {
    expect(Object.keys(parts).sort()).toEqual(['hoist', 'spreader', 'trolley']);
    for (const p of Object.values(parts)) {
      expect(p.children.map((c) => c.name).filter((n) => n.startsWith('lod'))).toEqual([
        'lod0',
        'lod1',
      ]);
    }
    const sum = (lod: 0 | 1) =>
      triangleCount(lod === 0 ? model.lod0 : model.lod1) +
      Object.values(parts).reduce((n, p) => n + partTriangles(p, lod), 0);
    expect(sum(1)).toBeLessThan(sum(0) / 3);
    expect(sum(0)).toBeLessThan(5000);
  });

  it('lifts a container over a stack of its full height, under the girders', () => {
    // 1 over 5: a container clears five standing on each other.
    expect(spec.liftHeightM).toBeGreaterThan(5 * CONTAINER_HEIGHT_M + CONTAINER_HEIGHT_M);
    expect(spec.liftHeightM + spec.spreader.heightM + spec.spreader.headblockM).toBeLessThan(
      l.girderY0,
    );
    expect(l.heightM).toBeGreaterThan(20);
    expect(l.heightM).toBeLessThan(28);
  });

  it('poses the trolley across, the spreader at the hook height under it, turned and sized', () => {
    poseRtg(parts, item, l, { trolleyZ: -6, hookY: 7.5, yaw: 0.2, size: 20 });
    expect(parts.trolley!.position.z).toBe(-6);
    expect(parts.spreader!.position.toArray()).toEqual([0, 7.5, -6]);
    expect(parts.spreader!.rotation.y).toBeCloseTo(0.2, 9);
    // The ropes from the trolley down to the headblock.
    const top = 7.5 + spec.spreader.heightM + spec.spreader.headblockM;
    expect(parts.hoist!.position.y).toBeCloseTo(l.trolleyY, 9);
    expect(parts.hoist!.scale.y).toBeCloseTo(l.trolleyY - top, 9);
    const ends = () => {
      const xs: number[] = [];
      parts.spreader!.traverse((o) => {
        if (o.name === 'spreaderEnd') xs.push(o.position.x);
      });
      return xs.sort((a, b) => a - b);
    };
    expect(ends()).toEqual([-6.058 / 2, 6.058 / 2]);
    poseRtg(parts, item, l, { trolleyZ: 0, hookY: 7.5, yaw: 0, size: 40 });
    expect(ends()).toEqual([-12.192 / 2, 12.192 / 2]);
  });
});

describe('movers layer: an RTG at work (motion from the sim)', () => {
  /** An RTG picking a container off a stack (row 2) for a cargo owner's truck. */
  function atWork() {
    const t = terminal();
    const rtg = addUnit(t.w, 'rtg-6-1', YARD.center, { at: 'yard', blockId: t.yardId });
    rtg.heading = YARD.rotation;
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
      loc: { at: 'yard', blockId: t.yardId, bay, row: 2, tier: 1 },
    };
    t.w.containers.set(c.id, c);
    t.w.jobs.push({
      id: t.w.nextId++,
      kind: 'pickup',
      containerId: c.id,
      stage: 'yard',
      truckId: t.w.nextId++,
      truckParked: true,
      truckPos: laneSpot(t.w, { blockId: t.yardId, bay, row: 2 }, 40)!,
      truckHeading: YARD.rotation,
      passedGate: true,
    });
    runUntil(t.w, () => rtg.yardMotion?.half === 'pick');
    const slot = yardSlotCenter(block, bay, 2, 40);
    return { ...t, rtg, c, slot };
  }

  // The drawing clock's times, set by each test (render/renderClock.ts).
  const times = { craneTime: 0, moverTime: 0 };
  const setTimes = (t: number) => {
    times.craneTime = t;
    times.moverTime = t;
  };
  const layerFor = (w: ReturnType<typeof terminal>['w'], id: number) => {
    const l = createMoverLayer(undefined, times);
    l.setEquipment(equipment.items);
    const u = w.units.find((x) => x.id === id)!;
    const movers = new Float32Array(MOVER_STRIDE);
    movers.set([id, MoverKind.rtg, u.pos.x, u.pos.z, u.heading, 0]);
    l.push(movers, 0);
    return l;
  };
  const spreader = (l: ReturnType<typeof createMoverLayer>, id: number) => {
    const m = new THREE.Matrix4();
    expect(l.spreaderMatrix(id, m)).toBe(true);
    return new THREE.Vector3().setFromMatrixPosition(m);
  };

  it('puts the spreader on the container at the latch, and hangs it under the spreader after', () => {
    const { w, rtg, c, slot } = atWork();
    const view = yardMachineView(w, rtg);
    const latchAt = view.motion.latchAt!;
    const l = layerFor(w, rtg.id);
    l.pushCranes([], latchAt);
    setTimes(latchAt); // drawn at the latch
    l.pushYardMachines([view]);
    l.update();
    const p = spreader(l, rtg.id);
    expect(p.x).toBeCloseTo(slot.x, 4);
    expect(p.z).toBeCloseTo(slot.z, 4);
    expect(p.y).toBeCloseTo(yardTierBaseY([], 1) + CONTAINER_HEIGHT_M, 4);
    // The sim latches: the container is on the RTG, under its spreader.
    while (c.loc.at === 'yard') stepWorld(w);
    expect(c.loc).toEqual({ at: 'unit', unitId: rtg.id });
    const after = yardMachineView(w, rtg);
    l.pushCranes([], w.gameTime);
    setTimes(w.gameTime);
    l.pushYardMachines([after]);
    l.update();
    const q = spreader(l, rtg.id);
    const m = new THREE.Matrix4();
    expect(l.carryMatrix(rtg.id, m, CONTAINER_HEIGHT_M)).toBe(true);
    const at = new THREE.Vector3().setFromMatrixPosition(m);
    expect(at.x).toBeCloseTo(q.x, 6);
    expect(at.z).toBeCloseTo(q.z, 6);
    expect(at.y).toBeCloseTo(q.y - CONTAINER_HEIGHT_M, 6);
  });

  it('at 1200x waits at the latch until the snapshot shows the container changed hands', () => {
    const { w, rtg } = atWork();
    const view = yardMachineView(w, rtg);
    const latchAt = view.motion.latchAt!;
    const l = layerFor(w, rtg.id);
    l.pushCranes([], latchAt - 2);
    setTimes(latchAt + 40); // well past the latch, but the sim has not latched yet
    l.pushYardMachines([view]);
    l.update();
    const down = view.motion.keys[view.motion.keys.length - 2]!.y;
    expect(spreader(l, rtg.id).y).toBeCloseTo(down, 6);
    // The next snapshot: latched (latchAt null), the clock runs on and the spreader rises.
    l.pushCranes([], latchAt + 1);
    setTimes(latchAt + 5000);
    l.pushYardMachines([{ ...view, motion: { ...view.motion, latchAt: null } }]);
    l.update();
    expect(spreader(l, rtg.id).y).toBeCloseTo(view.motion.keys.at(-1)!.y, 6);
  });

  it('draws the RTG as wide as its block needs, standing where the sim says', () => {
    const { w, rtg } = atWork();
    const view = yardMachineView(w, rtg);
    expect(view.spanM).not.toBeNull();
    const l = layerFor(w, rtg.id);
    l.pushCranes([], w.gameTime);
    setTimes(w.gameTime);
    l.pushYardMachines([view]);
    l.update();
    const root = l.object.children.find((o) => o.userData.unitId === rtg.id)!;
    expect(root.position.x).toBeCloseTo(rtg.pos.x, 4);
    expect(root.position.z).toBeCloseTo(rtg.pos.z, 4);
    const lod0 = root.children.find((o) => o.name === 'lod0') as THREE.Mesh;
    const b = lod0.geometry.boundingBox!;
    expect(b.max.z - b.min.z).toBeGreaterThan(view.spanM!);
  });
});
