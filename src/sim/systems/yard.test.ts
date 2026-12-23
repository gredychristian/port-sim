import { describe, expect, it } from 'vitest';
import { isYardPlacementValid, yardSlotCenter } from '../../shared/geometry';
import type { Container, ContainerSize, Job, YardBlock } from '../../shared/types';
import rules from '../../data/rules.json';
import { applyPlan } from '../build';
import { alongOf, halfLengthM } from '../rail';
import { stepWorld } from '../clock';
import { loadWorld, saveWorld } from '../save/serialize';
import {
  YARD,
  addUnit,
  exportTerminal,
  fetchShip,
  incomingShip,
  runUntil,
  terminal,
} from '../testing/terminal';
import { yardPath } from '../yardTraffic';
import { workSpot } from '../yardWork';
import type { World } from '../world';
import { laneSpot, stackIn, topTier, yardShapeOf } from './yard';

/** A container standing in the yard. */
function put(
  w: World,
  blockId: number,
  size: ContainerSize,
  bay: number,
  row: number,
  tier: number,
) {
  const c: Container = {
    id: w.nextId++,
    code: 'TEST',
    size,
    highCube: false,
    weightT: 10,
    flow: 'import',
    lineId: 'lembayung',
    contractId: 0,
    loc: { at: 'yard', blockId, bay, row, tier },
  };
  w.containers.set(c.id, c);
  return c;
}

function yardWithStacker() {
  const t = terminal();
  const stacker = addUnit(t.w, 'reach-stacker-45', YARD.center, {
    at: 'yard',
    blockId: t.yardId,
  });
  const block = t.w.yardBlocks.find((b) => b.id === t.yardId)!;
  return { ...t, stacker, block };
}

/** The first bay of a lane of this size. */
const laneBay = (block: YardBlock, size: ContainerSize) => block.slotSizes.indexOf(size) * 2;

describe('choosing a stack (GDD 4.3)', () => {
  it('only uses lanes of the container size, a 40 ft container on an even bay', () => {
    const { w, yardId, block } = yardWithStacker();
    for (const size of [20, 40] as const) {
      const s = stackIn(w, yardId, size)!;
      expect(isYardPlacementValid(block, s.bay, s.row, size)).toBe(true);
      expect(block.slotSizes[Math.floor(s.bay / 2)]).toBe(size);
      if (size === 40) expect(s.bay % 2).toBe(0);
    }
  });

  it('fills tier by tier, never above the top tier, then has no room', () => {
    const { w, yardId, block } = yardWithStacker();
    expect(topTier(w, yardId)).toBe(rules.yard.capacityTiers);
    const stacks = block.rows * block.slotSizes.filter((s) => s === 40).length;
    const heights = new Map<string, number>();
    for (let n = 0; n < stacks * rules.yard.capacityTiers; n++) {
      const s = stackIn(w, yardId, 40)!;
      const k = `${s.bay}:${s.row}`;
      heights.set(k, (heights.get(k) ?? 0) + 1);
      put(w, yardId, 40, s.bay, s.row, heights.get(k)!);
      // Tier by tier: once every stack has a container, no stack is two higher than another.
      if (heights.size === stacks) {
        expect(Math.max(...heights.values()) - Math.min(...heights.values())).toBeLessThanOrEqual(
          1,
        );
      }
    }
    expect(Math.max(...heights.values())).toBe(rules.yard.capacityTiers);
    expect(stackIn(w, yardId, 40)).toBeNull();
    expect(stackIn(w, yardId, 20)).not.toBeNull(); // the 20 ft lanes are still empty
  });

  it('counts containers on their way to a stack', () => {
    const { w, yardId } = yardWithStacker();
    const first = stackIn(w, yardId, 20)!;
    w.jobs.push({ id: w.nextId++, kind: 'discharge', containerId: 1, stage: 'toYard', to: first });
    expect(stackIn(w, yardId, 20)).not.toEqual(first);
  });
});

describe('taking a container out', () => {
  it('moves the containers on top of it away first, then lifts it onto the truck', () => {
    const { w, yardId, block, stacker } = yardWithStacker();
    const bay = laneBay(block, 20);
    const bottom = put(w, yardId, 20, bay, 0, 1);
    const top = put(w, yardId, 20, bay, 0, 2);
    const truckPos = laneSpot(w, { blockId: yardId, bay, row: 0 }, 20)!;
    const job: Job = {
      id: w.nextId++,
      kind: 'pickup',
      containerId: bottom.id,
      stage: 'yard',
      truckId: w.nextId++,
      truckParked: true,
      truckPos,
      truckHeading: YARD.rotation,
      passedGate: true,
    };
    w.jobs.push(job);

    runUntil(w, () => job.rehandleTo !== undefined);
    expect(stacker.state).toBe('working');
    runUntil(w, () => job.rehandleTo === undefined);
    // The one on top stands on the ground of another stack of a 20 ft lane.
    expect(top.loc).toMatchObject({ at: 'yard', blockId: yardId, tier: 1 });
    if (top.loc.at === 'yard') {
      expect(isYardPlacementValid(block, top.loc.bay, top.loc.row, 20)).toBe(true);
      expect(top.loc.bay === bay && top.loc.row === 0).toBe(false);
    }
    runUntil(w, () => bottom.loc.at === 'gateTruck');
    expect(bottom.loc).toEqual({ at: 'gateTruck', truckId: job.truckId });
    expect(job.stage).toBe('out');
    expect(stacker.state).toBe('idle');
  });

  it('takes half a cycle of specs.movesPerHour for each half, standing at the stack', () => {
    const { w, yardId, block, stacker } = yardWithStacker();
    const bay = laneBay(block, 40);
    const c = put(w, yardId, 40, bay, 2, 1);
    const job: Job = {
      id: w.nextId++,
      kind: 'pickup',
      containerId: c.id,
      stage: 'yard',
      truckId: w.nextId++,
      truckParked: true,
      truckPos: laneSpot(w, { blockId: yardId, bay, row: 2 }, 40)!,
      passedGate: true,
    };
    w.jobs.push(job);
    const halves: number[] = [];
    let last = stacker.yardMotion;
    runUntil(w, () => {
      const m = stacker.yardMotion;
      if (m && m !== last) halves.push(m.endAt - m.keys[0]!.t);
      last = m;
      return c.loc.at === 'gateTruck';
    });
    // reach-stacker-45: 20 moves per hour x 1.2 (jobs.handlingSpeedFactor) = 24:
    // 150 s a cycle, 75 s a half (it drove level with the stack first, so it
    // does not travel in a half).
    expect(halves).toEqual([75, 75]);
    stepWorld(w);
    expect(stacker.jobId).toBeUndefined();
  });
});

describe('two yard machines too close (sim/rail.ts)', () => {
  it('3 m apart with the stack between them: they move apart and the job is done', () => {
    const { w, yardId, block, stacker } = yardWithStacker();
    const other = addUnit(w, 'reach-stacker-45', YARD.center, { at: 'yard', blockId: yardId });
    const bay = laneBay(block, 20) + 2;
    const bottom = put(w, yardId, 20, bay, 0, 1);
    put(w, yardId, 20, bay, 0, 2); // on top: a rehandle first
    const at = alongOf(YARD, yardSlotCenter(block, bay, 0, 20));
    // Bodies 3 m apart (unitGapM is 4 m), the stack right between them.
    const half = halfLengthM(stacker);
    stacker.pos = workSpot(w, stacker, yardId, at - half - 1.5)!;
    other.pos = workSpot(w, other, yardId, at + half + 1.5)!;
    stacker.heading = other.heading = YARD.rotation;
    const job: Job = {
      id: w.nextId++,
      kind: 'pickup',
      containerId: bottom.id,
      stage: 'yard',
      truckId: w.nextId++,
      truckParked: true,
      truckPos: laneSpot(w, { blockId: yardId, bay, row: 0 }, 20)!,
      truckHeading: YARD.rotation,
      passedGate: true,
    };
    w.jobs.push(job);
    let closest = Infinity;
    runUntil(w, () => {
      const gap =
        Math.abs(alongOf(YARD, stacker.pos) - alongOf(YARD, other.pos)) -
        halfLengthM(stacker) -
        halfLengthM(other);
      if (w.gameTime > 60) closest = Math.min(closest, gap); // a minute to move apart
      return bottom.loc.at === 'gateTruck';
    });
    expect(job.stage).toBe('out');
    expect(closest).toBeGreaterThanOrEqual(rules.jobs.unitGapM - 1e-6);
  });
});

describe('a load no yard machine can dig out (GDD 4.3)', () => {
  it('goes back to the queue, so the truck behind it in the one-way lane is not held up', () => {
    const { w, exportYardId: blockId, exportStacker } = exportTerminal(2);
    const shape = yardShapeOf(w, blockId)!;
    const block = w.yardBlocks.find((b) => b.id === blockId)!;
    const dir = yardPath(w, shape).dir;
    // The 20 ft bays from the lane's entry end to its exit end.
    const along = (bay: number) => alongOf(shape, yardSlotCenter(block, bay, 0, 20));
    const bays = [...Array(block.bays).keys()]
      .filter((bay) => isYardPlacementValid(block, bay, 0, 20))
      .sort((a, b) => dir * (along(a) - along(b)));
    const entryBay = bays[0]!;
    const exitBay = bays[bays.length - 1]!;
    // Two reach stackers, one at each end: neither has room to make way for the other.
    const other = addUnit(w, 'reach-stacker-45', shape.center, { at: 'yard', blockId });
    for (const [u, bay] of [
      [exportStacker, exitBay],
      [other, entryBay],
    ] as const) {
      u.pos = workSpot(w, u, blockId, along(bay))!;
      u.heading = shape.rotation;
    }
    // Every 20 ft stack full. T at the exit end under one more; U on top at the entry end.
    const top = topTier(w, blockId);
    const at = new Map<string, Container>();
    for (const bay of bays) {
      for (let row = 0; row < block.rows; row++) {
        if (!isYardPlacementValid(block, bay, row, 20)) break;
        for (let tier = 1; tier <= top; tier++) {
          const c = put(w, blockId, 20, bay, row, tier);
          c.flow = 'export';
          at.set(`${bay}:${row}:${tier}`, c);
        }
      }
    }
    expect(stackIn(w, blockId, 20)).toBeNull();
    const t = at.get(`${exitBay}:0:${top - 1}`)!;
    const u = at.get(`${entryBay}:0:${top}`)!;
    const ship = incomingShip(w, 0);
    const load = (c: Container): Job => {
      const job: Job = { id: w.nextId++, kind: 'load', containerId: c.id, stage: 'waiting' };
      job.shipId = ship.id;
      w.jobs.push(job);
      return job;
    };
    const tJob = load(t);
    fetchShip(w, ship);
    // T's truck drives in deep, to the exit end; U's truck comes after it.
    runUntil(
      w,
      () => tJob.truckId !== undefined && w.yardTrips.get(tJob.truckId)?.entered === true,
    );
    const firstTruck = tJob.truckId!;
    load(u);
    let gaveBack = false;
    let saved = false;
    runUntil(
      w,
      () => {
        if (tJob.stage === 'waiting' && !gaveBack) {
          gaveBack = true;
          // Given back: no crane, no place on board, off its truck.
          expect(tJob.craneId).toBeUndefined();
          expect(tJob.toShip).toBeUndefined();
          expect(tJob.truckId).toBeUndefined();
          expect(w.units.find((x) => x.id === firstTruck)!.truckJobs).toBeUndefined();
        }
        if (gaveBack && !saved) {
          saved = true;
          const json = saveWorld(w, '2027-01-01T00:00:00.000Z');
          expect(saveWorld(loadWorld(json), '2027-01-01T00:00:00.000Z')).toBe(json);
        }
        return u.loc.at === 'ship';
      },
      50_000,
    );
    expect(gaveBack).toBe(true);
    expect(u.loc).toMatchObject({ at: 'ship', shipId: ship.id });
    // T is fetched again later: still in its block, or already in a yard machine's hands.
    if (t.loc.at === 'unit') {
      const holder = w.units.find((x) => x.id === (t.loc as { unitId: number }).unitId)!;
      expect(holder.post).toMatchObject({ at: 'yard', blockId });
    } else {
      expect(t.loc).toMatchObject({ at: 'yard', blockId });
    }
  });
});

describe('demolishing a container yard', () => {
  it('is refused while containers stand in it', () => {
    const { w, yardId, block, stacker } = yardWithStacker();
    w.units = w.units.filter((u) => u !== stacker); // no machine posted there
    put(w, yardId, 20, laneBay(block, 20), 0, 1);
    const r = applyPlan(w, { items: [{ key: 1, action: 'demolish', structureId: yardId }] });
    expect(r).toMatchObject({
      ok: false,
      reason: 'Container yard ini masih berisi container. Tunggu sampai semuanya diambil.',
    });
  });
});
