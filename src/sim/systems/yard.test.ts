import { describe, expect, it } from 'vitest';
import { isYardPlacementValid } from '../../shared/geometry';
import type { Container, ContainerSize, Job, YardBlock } from '../../shared/types';
import rules from '../../data/rules.json';
import { applyPlan } from '../build';
import { stepWorld } from '../clock';
import { YARD, addUnit, runUntil, terminal } from '../testing/terminal';
import type { World } from '../world';
import { laneSpot, stackIn, topTier } from './yard';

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
    // reach-stacker-45: 20 moves per hour = 180 s a cycle, 90 s a half
    // (it drove level with the stack first, so it does not travel in a half).
    expect(halves).toEqual([90, 90]);
    stepWorld(w);
    expect(stacker.jobId).toBeUndefined();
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
