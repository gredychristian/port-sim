import { describe, expect, it } from 'vitest';
import { halfPhases } from '../shared/craneMotion';
import { CONTAINER_HEIGHT_M, HIGH_CUBE_HEIGHT_M, yardSlotCenter } from '../shared/geometry';
import type { Container, ContainerLoc, Job, Unit, YardMotion } from '../shared/types';
import { bodyAt, spreaderAt, yardPoseAt } from '../shared/yardMachines';
import { stepWorld } from './clock';
import { equipmentItem } from './equipment';
import { liftS } from './rail';
import { stackIn, laneSpot } from './systems/yard';
import { YARD, addUnit, terminal } from './testing/terminal';
import type { World } from './world';
import { YARD_TOP_Y } from '../shared/levels';
import {
  jobTruckTarget,
  nearestYaw,
  stackTarget,
  yardTierBaseY,
  type YardTarget,
} from './yardWork';
import { containerHeightM } from './craneWork';

/** A container standing in the yard. */
function put(w: World, blockId: number, size: 20 | 40, bay: number, row: number, tier: number) {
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

function yardWith(equipmentId: string) {
  const t = terminal();
  const machine = addUnit(t.w, equipmentId, YARD.center, { at: 'yard', blockId: t.yardId });
  machine.heading = YARD.rotation;
  const block = t.w.yardBlocks.find((b) => b.id === t.yardId)!;
  return { ...t, machine, block };
}

const laneBay = (slotSizes: number[], size: number) => slotSizes.indexOf(size) * 2;

/** Where a container stands, as text (for the order it went through). */
function where(l: ContainerLoc): string {
  if (l.at === 'yard') return `yard ${l.bay}:${l.row}:${l.tier}`;
  if (l.at === 'unit') return `unit ${l.unitId}${l.slot ? ` ${l.slot}` : ''}`;
  if (l.at === 'gateTruck') return `gateTruck ${l.truckId}`;
  return l.at;
}

interface Change {
  from: string;
  to: string;
  t: number;
  motion: YardMotion;
}

/**
 * Steps until done(), noting every motion the machine starts and every
 * change of hands of the containers watched (with the motion it happened in).
 */
function watch(w: World, u: Unit, cs: Container[], done: () => boolean, limit = 20_000) {
  const motions: YardMotion[] = [];
  const changes = new Map<number, Change[]>(cs.map((c) => [c.id, []]));
  let last = u.yardMotion;
  for (let n = 0; n < limit && !done(); n++) {
    const before = cs.map((c) => where(c.loc));
    const m = u.yardMotion ? structuredClone(u.yardMotion) : undefined;
    stepWorld(w);
    if (u.yardMotion && u.yardMotion !== last) motions.push(structuredClone(u.yardMotion));
    last = u.yardMotion;
    cs.forEach((c, i) => {
      const now = where(c.loc);
      if (now !== before[i]) {
        changes.get(c.id)!.push({ from: before[i]!, to: now, t: w.gameTime, motion: m! });
      }
    });
  }
  if (!done()) throw new Error('not done');
  return { motions, changes };
}

/** The spreader's bottom middle (on the ground, and its height) at game time t. */
function spreader(m: YardMotion, t: number) {
  const k = yardPoseAt(m, t);
  return { at: spreaderAt(bodyAt(m, k), k), y: k.y, yaw: k.yaw };
}

function expectAt(m: YardMotion, t: number, target: YardTarget) {
  const s = spreader(m, t);
  expect(s.at.x).toBeCloseTo(target.at.x, 6);
  expect(s.at.z).toBeCloseTo(target.at.z, 6);
  expect(s.y).toBeCloseTo(target.y, 6);
}

/** Checks a half cycle: traverse, lower, latch, hoist, in that order, as long as the cycle says. */
function expectHalf(u: Unit, m: YardMotion) {
  const item = equipmentItem(u.equipmentId)!;
  const ph = halfPhases(liftS(u), item.cycle!);
  const keys = m.keys;
  for (let i = 1; i < keys.length; i++) expect(keys[i]!.t).toBeGreaterThan(keys[i - 1]!.t);
  const [over, down, locked, lifted] = keys.slice(-4) as [
    (typeof keys)[0],
    (typeof keys)[0],
    (typeof keys)[0],
    (typeof keys)[0],
  ];
  // 1. traverse: at least the cycle's share; 2. lower; 3. latch; 4. hoist.
  expect(over.t - keys[0]!.t).toBeGreaterThanOrEqual(ph.slew);
  expect(down.t - over.t).toBe(ph.lower);
  expect(locked.t - down.t).toBe(ph.latch);
  expect(lifted.t - locked.t).toBe(ph.hoist);
  expect(m.latchAt === null || m.latchAt === locked.t).toBe(true);
  expect(m.endAt).toBe(lifted.t);
  // Straight down and up over the spot: only the height changes.
  for (const k of [down, locked, lifted]) {
    expect(k.body).toBe(over.body);
    expect(k.x).toBe(over.x);
    expect(k.z).toBe(over.z);
    expect(k.yaw).toBe(over.yaw);
  }
  expect(down.y).toBeLessThan(over.y);
  expect(locked.y).toBe(down.y);
  expect(lifted.y).toBe(over.y);
}

/** A cargo owner's truck parked in the lane at a stack, for a pickup of c. */
function pickupJob(w: World, yardId: number, c: Container): Job {
  if (c.loc.at !== 'yard') throw new Error('not in the yard');
  const job: Job = {
    id: w.nextId++,
    kind: 'pickup',
    containerId: c.id,
    stage: 'yard',
    truckId: w.nextId++,
    truckParked: true,
    truckPos: laneSpot(w, { blockId: yardId, bay: c.loc.bay, row: c.loc.row }, c.size)!,
    truckHeading: YARD.rotation,
    passedGate: true,
  };
  w.jobs.push(job);
  return job;
}

describe('yard machines move containers in half cycles (GDD 7.1.5)', () => {
  for (const equipmentId of ['reach-stacker-45', 'rtg-6-1']) {
    it(`${equipmentId}: stack -> spreader -> truck, phases in order, never lost`, () => {
      const { w, yardId, block, machine } = yardWith(equipmentId);
      const bay = laneBay(block.slotSizes, 40);
      const c = put(w, yardId, 40, bay, 2, 1);
      const job = pickupJob(w, yardId, c);
      const truck = jobTruckTarget(w, job, c)!;
      const { motions, changes } = watch(w, machine, [c], () => c.loc.at === 'gateTruck');

      expect(motions.map((m) => m.half)).toEqual(['pick', 'place']);
      for (const m of motions) expectHalf(machine, m);
      // It went from its stack onto the spreader, then onto the truck: always somewhere.
      const list = changes.get(c.id)!;
      expect(list.map((x) => [x.from, x.to])).toEqual([
        [`yard ${bay}:2:1`, `unit ${machine.id}`],
        [`unit ${machine.id}`, `gateTruck ${job.truckId}`],
      ]);
      // Each change happened at the latch, with the spreader on the container.
      const slot = {
        at: yardSlotCenter(block, bay, 2, 40),
        y: yardTierBaseY([], 1) + containerHeightM(c),
        yaw: 0,
      };
      const [picked, placed] = list as [Change, Change];
      const pickAt = picked.motion.keys[picked.motion.keys.length - 2]!.t;
      expect(picked.t - pickAt).toBeGreaterThanOrEqual(0);
      expect(picked.t - pickAt).toBeLessThanOrEqual(1);
      expectAt(picked.motion, pickAt, slot);
      const placeAt = placed.motion.keys[placed.motion.keys.length - 2]!.t;
      expect(placed.t - placeAt).toBeGreaterThanOrEqual(0);
      expect(placed.t - placeAt).toBeLessThanOrEqual(1);
      expectAt(placed.motion, placeAt, truck);
      // The second half starts where the first ended (no jump of the spreader).
      const [a, b] = motions as [YardMotion, YardMotion];
      const end = spreader(a, a.endAt);
      const start = spreader(b, b.keys[0]!.t);
      expect(start.at.x).toBeCloseTo(end.at.x, 6);
      expect(start.at.z).toBeCloseTo(end.at.z, 6);
      expect(start.y).toBeCloseTo(end.y, 6);
      // The machine is free once the container is on the truck.
      stepWorld(w);
      expect(machine.state).toBe('idle');
    });
  }

  it('rtg-6-1: a truck facing against the block, the spreader never turns (GDD 3.6.10)', () => {
    const { w, yardId, block, machine } = yardWith('rtg-6-1');
    const bay = laneBay(block.slotSizes, 40);
    const c = put(w, yardId, 40, bay, 2, 1);
    const job = pickupJob(w, yardId, c);
    job.truckHeading = YARD.rotation + Math.PI; // in the lane the other way round
    const { motions } = watch(w, machine, [c], () => c.loc.at === 'gateTruck');
    expect(motions.map((m) => m.half)).toEqual(['pick', 'place']);
    const yaws = motions.flatMap((m) => m.keys.map((k) => k.yaw - k.heading));
    // Stack and truck both lie along the block: the spreader keeps its yaw throughout.
    for (const y of yaws) expect(Math.abs(Math.sin(y - yaws[0]!))).toBeLessThan(1e-9);
    for (const y of yaws) expect(Math.cos(y - yaws[0]!)).toBeCloseTo(1, 9);
  });

  it('nearestYaw: the target or it turned by pi, whichever is nearer (at most 90 degrees)', () => {
    expect(nearestYaw(0, 0.1)).toBeCloseTo(0, 12);
    expect(nearestYaw(Math.PI, 0)).toBeCloseTo(0, 12);
    expect(nearestYaw(Math.PI / 2, 0)).toBeCloseTo(Math.PI / 2, 12);
    expect(nearestYaw(-Math.PI / 2, 3)).toBeCloseTo(Math.PI / 2, 12);
    for (const [target, from] of [
      [0.3, 5],
      [-2, 1],
      [4, -4],
    ] as const) {
      const y = nearestYaw(target, from);
      expect(Math.abs(y - from)).toBeLessThanOrEqual(Math.PI / 2 + 1e-12);
      expect(Math.abs(Math.sin(y - target))).toBeLessThan(1e-12);
    }
  });

  it('stacks on the real heights of the containers under it (a high cube is taller)', () => {
    const { w, yardId, block } = yardWith('rtg-6-1');
    const bay = laneBay(block.slotSizes, 40);
    const low = put(w, yardId, 40, bay, 1, 1);
    low.highCube = true;
    const mid = put(w, yardId, 40, bay, 1, 2);
    const stack = { blockId: yardId, bay, row: 1 };
    // Picking the standard one: its top is on the high cube under it.
    expect(stackTarget(w, stack, mid, false)!.y).toBeCloseTo(
      YARD_TOP_Y + HIGH_CUBE_HEIGHT_M + CONTAINER_HEIGHT_M,
      6,
    );
    // A high cube put on top: on both, at their own heights.
    const next = put(w, yardId, 40, bay, 3, 1);
    next.highCube = true;
    expect(stackTarget(w, stack, next, true)!.y).toBeCloseTo(
      YARD_TOP_Y + HIGH_CUBE_HEIGHT_M + CONTAINER_HEIGHT_M + HIGH_CUBE_HEIGHT_M,
      6,
    );
  });

  it('the load clears the stacks in between at travel height', () => {
    const { w, yardId, block, machine } = yardWith('rtg-6-1');
    const bay = laneBay(block.slotSizes, 40);
    // A stack of three between the truck and the container (rows 0 and 1).
    const between: Container[] = [];
    for (const row of [0, 1]) {
      for (const tier of [1, 2, 3]) between.push(put(w, yardId, 40, bay, row, tier));
    }
    const c = put(w, yardId, 40, bay, 2, 1);
    pickupJob(w, yardId, c);
    const { motions } = watch(w, machine, [c], () => c.loc.at === 'gateTruck');
    const row0 = between.slice(0, 3);
    const top = yardTierBaseY(row0, 3) + containerHeightM(row0[2]!);
    const place = motions.find((m) => m.half === 'place')!;
    const travel = place.keys[place.keys.length - 1]!.y;
    expect(travel - containerHeightM(c)).toBeGreaterThan(top);
  });

  it('two 20 ft from one terminal truck go to two stacks, one by one', () => {
    const { w, yardId, machine } = yardWith('reach-stacker-45');
    const first = stackIn(w, yardId, 20)!;
    const truck = addUnit(w, 'terminal-truck', laneSpot(w, first, 20)!);
    truck.heading = YARD.rotation;
    truck.state = 'working';
    const cs: Container[] = [];
    const jobs: Job[] = [];
    for (const slot of ['fore', 'aft'] as const) {
      const c: Container = {
        id: w.nextId++,
        code: 'TEST',
        size: 20,
        highCube: false,
        weightT: 10,
        flow: 'import',
        lineId: 'lembayung',
        contractId: 0,
        loc: { at: 'unit', unitId: truck.id, slot },
      };
      w.containers.set(c.id, c);
      const job: Job = {
        id: w.nextId++,
        kind: 'discharge',
        containerId: c.id,
        stage: 'yard',
        to: stackIn(w, yardId, 20)!,
        truckId: truck.id,
        truckSlot: slot,
        truckParked: true,
      };
      w.jobs.push(job);
      cs.push(c);
      jobs.push(job);
    }
    truck.truckJobs = jobs.map((j) => j.id);
    const targets = cs.map((c, i) => jobTruckTarget(w, jobs[i]!, c)!);
    const stacks = jobs.map((j) => j.to!);
    const slots = jobs.map((j) => j.truckSlot); // released with the truck
    expect(stacks[0]).not.toEqual(stacks[1]);
    const { motions, changes } = watch(w, machine, cs, () => cs.every((c) => c.loc.at === 'yard'));
    expect(motions.map((m) => m.half)).toEqual(['pick', 'place', 'pick', 'place']);
    for (const m of motions) expectHalf(machine, m);
    cs.forEach((c, i) => {
      const list = changes.get(c.id)!;
      const slot = slots[i];
      const s = stacks[i]!;
      expect(list.map((x) => [x.from, x.to])).toEqual([
        [`unit ${truck.id} ${slot}`, `unit ${machine.id}`],
        [`unit ${machine.id}`, `yard ${s.bay}:${s.row}:1`],
      ]);
      // Picked off its own half of the chassis.
      const m = list[0]!.motion;
      expectAt(m, m.keys[m.keys.length - 2]!.t, targets[i]!);
    });
    // The two halves of the chassis are 20 ft apart.
    const d = Math.hypot(targets[0]!.at.x - targets[1]!.at.x, targets[0]!.at.z - targets[1]!.at.z);
    expect(d).toBeGreaterThan(6);
    expect(truck.state).toBe('idle');
  });
});
