// System: the container yard at work (GDD 4.3, docs/architecture.md
// section 9.3, Tasks 18 and 19): RTGs and reach stackers stack containers
// in the yard blocks they are posted to, and lift them onto trucks.
//
// Stacking rules (GDD 4.3), checked when a stack is chosen and again when
// the container is put down:
// - A container goes only in a slot lane of its size (YardBlock.slotSizes):
//   20 ft and 40 ft are never mixed in one lane. A 40 ft container stands
//   on an even bay (a whole slot), a 20 ft one on either bay of its slot.
// - A container is put on top of its stack (tier = height + 1), so none
//   floats, and never above the block's top tier: rules.json
//   yard.capacityTiers, or less when the machines posted there cannot
//   stack that high (specs.stackTiers).
// - The stacks fill tier by tier: the lowest stack first (then the lowest
//   bay, then the row nearest the drive lane), so the block fills evenly.
// A container taken out must be on top: the ones above it are moved
// (rehandled) to another stack of the block first, one whole cycle each.
//
// The work, for a job whose truck stands in the block's drive lane (stage
// yard, systems/jobs.ts; close to the rows, shared/yardMachines.ts): the
// nearest free machine posted to the block (whose way there is clear,
// sim/rail.ts) moves along the block to the stack, on its own line across
// the block (an RTG straddling the truck and the rows, a reach stacker in
// the lane beside the truck), then works in half cycles (sim/yardWork.ts:
// traverse, lower, latch, hoist; the container changes hands at the
// latch, so it is always on the truck, on the spreader, or on a stack):
// - discharge: lifts the container off the terminal truck (the truck is
//   free again once its load is empty: two 20 ft for this block come off
//   one by one) and puts it on the stack. The container now waits for
//   its owner: a pickup job, due after rules.json imports.dwellH.
// - receive (export): lifts the container off its shipper's truck and puts
//   it on the stack; then the empty truck drives out (stage out). The
//   container now waits for its ship: a load job.
// - pickup: moves the containers above it away, lifts it, and puts it on
//   the cargo owner's truck, which drives out (stage out).
// - load: the same, onto a terminal truck (in its half of the chassis when
//   it fetches two 20 ft here), which drives to the crane at the quay once
//   its whole load is on (stage quay, systems/cranes.ts).
//
// Runs after the vehicles drive (docs/architecture.md section 6).
import { BAYS_PER_SLOT, isYardPlacementValid, yardSlotCenter } from '../../shared/geometry';
import { SECONDS_PER_HOUR } from '../../shared/time';
import type {
  Container,
  ContainerFlow,
  ContainerSize,
  Job,
  RulesData,
  Structure,
  Unit,
  Vec2,
  YardBlock,
  YardBlockShape,
  YardStack,
} from '../../shared/types';
import rulesJson from '../../data/rules.json';
import { moveContainer } from '../cargo';
import { earnStorage } from './economy';
import { isDown, takesWork } from './maintenance';
import { equipmentItem } from '../equipment';
import {
  alongOf,
  atAlong,
  freeUnit,
  halfLengthM,
  moveToward,
  releaseTruck,
  speedMs,
  stretchClear,
  stretchOf,
  takeUnit,
  type Stretch,
} from '../rail';
import { extraYardTiers } from '../upgrades';
import type { World } from '../world';
import { areaPoint, truckAcross } from '../../shared/yardMachines';
import {
  followYardMotion,
  jobTruckTarget,
  machineAcross,
  stackTarget,
  startYardHalf,
  yardBusy,
  yardLatchNow,
  yardModelOf,
} from '../yardWork';

const rules: RulesData = rulesJson;

export type YardShape = Structure & YardBlockShape;

/** A stack key: bay and row in one number. */
const key = (bay: number, row: number) => bay * 100_000 + row;

/** True for the machines that work in a yard block (RTG, reach stacker). */
export function isYardMachine(u: Unit): boolean {
  const kind = equipmentItem(u.equipmentId)?.kind;
  return kind === 'rtg' || kind === 'reachStacker';
}

export function yardShapeOf(w: World, blockId: number): YardShape | undefined {
  const s = w.structures.find((x) => x.id === blockId);
  return s?.type === 'yardBlock' ? s : undefined;
}

function blockOf(w: World, blockId: number): YardBlock | undefined {
  return w.yardBlocks.find((b) => b.id === blockId);
}

/**
 * Yard machines posted to a block that have arrived there (working or not,
 * broken or being serviced too: they still stand in the block, and the
 * others cannot pass them).
 */
export function machinesIn(w: World, blockId: number): Unit[] {
  return w.units.filter(
    (u) =>
      isYardMachine(u) &&
      u.post?.at === 'yard' &&
      u.post.blockId === blockId &&
      (u.state === 'idle' || u.state === 'working' || isDown(u)),
  );
}

/** The highest tier a block may be stacked to now (see the rules at the top). */
export function topTier(w: World, blockId: number): number {
  let best = 0;
  for (const u of machinesIn(w, blockId)) {
    best = Math.max(best, equipmentItem(u.equipmentId)?.specs.stackTiers ?? 0);
  }
  // An upgrade (sim/upgrades.ts) adds tiers on top.
  return Math.min(rules.yard.capacityTiers, best || rules.yard.capacityTiers) + extraYardTiers(w);
}

/** Containers standing in a block, per stack (bottom first). */
export function stacksOf(w: World, blockId: number): Map<number, Container[]> {
  const out = new Map<number, Container[]>();
  for (const c of w.containers.values()) {
    if (c.loc.at !== 'yard' || c.loc.blockId !== blockId) continue;
    const k = key(c.loc.bay, c.loc.row);
    const list = out.get(k);
    if (list) list.push(c);
    else out.set(k, [c]);
  }
  for (const list of out.values()) {
    list.sort((a, b) => (a.loc.at === 'yard' && b.loc.at === 'yard' ? a.loc.tier - b.loc.tier : 0));
  }
  return out;
}

/** Room kept on stacks of a block by jobs: containers on their way there. */
function keptOn(w: World, blockId: number): Map<number, number> {
  const out = new Map<number, number>();
  const add = (s: YardStack | undefined) => {
    if (s?.blockId === blockId) out.set(key(s.bay, s.row), (out.get(key(s.bay, s.row)) ?? 0) + 1);
  };
  for (const j of w.jobs) {
    add(j.to);
    add(j.rehandleTo);
  }
  return out;
}

/**
 * The stack in a block where a container of this size goes now: the
 * lowest (counting containers on their way) below the top tier, then the
 * lowest bay, then the row nearest the drive lane. null = the block is
 * full for this size. `except` is never chosen.
 */
export function stackIn(
  w: World,
  blockId: number,
  size: ContainerSize,
  except?: { bay: number; row: number },
): YardStack | null {
  const block = blockOf(w, blockId);
  if (!block) return null;
  const top = topTier(w, blockId);
  const stacks = stacksOf(w, blockId);
  const kept = keptOn(w, blockId);
  let best: { stack: YardStack; h: number } | null = null;
  for (let bay = 0; bay < block.bays; bay++) {
    if (size === 40 && bay % BAYS_PER_SLOT !== 0) continue;
    for (let row = 0; row < block.rows; row++) {
      if (!isYardPlacementValid(block, bay, row, size)) break; // the lane holds the other size
      if (except && except.bay === bay && except.row === row) continue;
      const k = key(bay, row);
      const h = (stacks.get(k)?.length ?? 0) + (kept.get(k) ?? 0);
      if (h >= top) continue;
      if (!best || h < best.h) best = { stack: { blockId, bay, row }, h };
    }
  }
  return best?.stack ?? null;
}

/** True when trucks can reach the block and a yard machine posted there is not broken or serviced. */
export function blockWorks(w: World, blockId: number): boolean {
  return (
    !w.pathWarnings.some((x) => x.targetId === blockId) &&
    machinesIn(w, blockId).some((u) => !isDown(u))
  );
}

/** Blocks of a use (import or export) that work (blockWorks), nearest to p first. */
export function blocksFor(w: World, use: ContainerFlow, p: Vec2): YardShape[] {
  const d = (s: YardShape) => Math.hypot(s.center.x - p.x, s.center.z - p.z);
  return w.structures
    .filter((s): s is YardShape => s.type === 'yardBlock' && s.use === use && blockWorks(w, s.id))
    .sort((a, b) => d(a) - d(b) || a.id - b.id);
}

/**
 * Where a container coming from p goes: a stack in the nearest block of
 * the use (import from a ship, export from the gate) with room.
 */
export function chooseStack(
  w: World,
  size: ContainerSize,
  p: Vec2,
  use: ContainerFlow = 'import',
): YardStack | null {
  for (const s of blocksFor(w, use, p)) {
    const stack = stackIn(w, s.id, size);
    if (stack) return stack;
  }
  return null;
}

/** Where a truck stands in the block's drive lane to be served at a stack. Heading = the block's. */
export function laneSpot(w: World, stack: YardStack, size: ContainerSize): Vec2 | null {
  const shape = yardShapeOf(w, stack.blockId);
  const block = blockOf(w, stack.blockId);
  if (!shape || !block) return null;
  const slot = yardSlotCenter(block, stack.bay, 0, size);
  // The lane runs along the right side; the truck stands in it close to the first row.
  const across = truckAcross(shape, block, rules.yard).line;
  return areaPoint(shape, alongOf(shape, slot), across);
}

/** The stack a job's yard machine works at: where the container goes, or where it stands. */
export function jobStack(w: World, job: Job): YardStack | null {
  if (job.kind === 'discharge' || job.kind === 'receive') return job.to ?? null;
  const c = w.containers.get(job.containerId);
  if (c?.loc.at !== 'yard') return null;
  return { blockId: c.loc.blockId, bay: c.loc.bay, row: c.loc.row };
}

/**
 * Where a yard machine stands to work at a stack: level with it, on its
 * line across the block (sim/yardWork.ts; without a model, where it is
 * across).
 */
function workPoint(w: World, u: Unit, stack: YardStack, size: ContainerSize): Vec2 | null {
  const shape = yardShapeOf(w, stack.blockId);
  const block = blockOf(w, stack.blockId);
  if (!shape || !block) return null;
  const at = alongOf(shape, yardSlotCenter(block, stack.bay, 0, size));
  const room = Math.max(0, shape.lengthM / 2 - halfLengthM(u));
  const along = Math.max(-room, Math.min(room, at));
  const across = machineAcross(w, u, stack.blockId);
  return across === null ? atAlong(shape, u.pos, along) : areaPoint(shape, along, across);
}

/** What a machine of a block covers now: where it stands and where its job takes it. */
function stretchesIn(w: World, shape: YardShape, except: Unit): Stretch[] {
  const out: Stretch[] = [];
  for (const u of machinesIn(w, shape.id)) {
    if (u === except) continue;
    const here = alongOf(shape, u.pos);
    const job = u.jobId !== undefined ? w.jobs.find((j) => j.id === u.jobId) : undefined;
    const stack = job && jobStack(w, job);
    const c = job && w.containers.get(job.containerId);
    const goal = stack && c ? workPoint(w, u, stack, c.size) : null;
    out.push(stretchOf(u, here, goal ? alongOf(shape, goal) : here));
  }
  return out;
}

/** A free machine of the block for a job at a stack: the nearest whose way there is clear. */
function freeMachine(w: World, stack: YardStack, size: ContainerSize): Unit | undefined {
  const shape = yardShapeOf(w, stack.blockId);
  if (!shape) return undefined;
  const free = machinesIn(w, stack.blockId).filter(
    (u) => u.state === 'idle' && !u.jobId && takesWork(u) && !yardBusy(w, u),
  );
  const options = free
    .map((u) => {
      const goal = workPoint(w, u, stack, size);
      const from = alongOf(shape, u.pos);
      const to = goal ? alongOf(shape, goal) : from;
      return { u, from, to, d: Math.abs(to - from) };
    })
    .sort((a, b) => a.d - b.d || a.u.id - b.u.id);
  for (const o of options) {
    const way = stretchOf(o.u, o.from, o.to);
    if (stretchClear(way, stretchesIn(w, shape, o.u), rules.jobs.unitGapM)) return o.u;
  }
  return undefined;
}

/** The top container of a stack, if any. */
export function topOf(w: World, s: YardStack): Container | undefined {
  const list = stacksOf(w, s.blockId).get(key(s.bay, s.row));
  return list?.[list.length - 1];
}

/** Puts a container on top of a stack. */
function putOn(w: World, c: Container, s: YardStack): void {
  const tier = (stacksOf(w, s.blockId).get(key(s.bay, s.row))?.length ?? 0) + 1;
  moveContainer(w, c, { at: 'yard', blockId: s.blockId, bay: s.bay, row: s.row, tier });
}

/** Game seconds an import container waits in the yard for its owner's truck (random). */
function dwellS(w: World): number {
  const { min, max } = rules.imports.dwellH;
  return Math.round((min + w.rng.next() * (max - min)) * SECONDS_PER_HOUR);
}

/**
 * The container is on its stack. discharge: done; the container waits for
 * its owner (a pickup job). receive: the empty truck drives out; the
 * container waits for its ship (a load job).
 */
function stacked(w: World, job: Job, c: Container): void {
  c.arrivedAt = w.gameTime;
  if (job.kind === 'receive') {
    delete job.yardUnitId;
    delete job.truckParked;
    delete job.passedGate; // out through the gate again
    job.stage = 'out';
    w.jobs.push({
      id: w.nextId++,
      kind: 'load',
      containerId: c.id,
      stage: 'waiting',
      shipId: job.shipId,
    });
    return;
  }
  w.jobs = w.jobs.filter((j) => j !== job);
  w.jobs.push({
    id: w.nextId++,
    kind: 'pickup',
    containerId: c.id,
    stage: 'waiting',
    startAt: w.gameTime + dwellS(w),
  });
}

/** True when the container stands on the truck of its job (a terminal truck, or a cargo owner's). */
function onJobTruck(job: Job, c: Container): boolean {
  if (job.truckId === undefined) return false;
  if (c.loc.at === 'unit') return c.loc.unitId === job.truckId;
  return c.loc.at === 'gateTruck' && c.loc.truckId === job.truckId;
}

/** True when a stack has room for one more container (the top tier may have dropped). */
function hasRoom(w: World, s: YardStack): boolean {
  const h = stacksOf(w, s.blockId).get(key(s.bay, s.row))?.length ?? 0;
  return h < topTier(w, s.blockId);
}

/**
 * One step of the work at a stack, once the machine stands there: the
 * container changes hands at a latch; otherwise, once the spreader is
 * still, the next half cycle starts (sim/yardWork.ts).
 */
function work(w: World, job: Job, u: Unit, c: Container): void {
  if (yardLatchNow(w, u)) {
    latched(w, job, u, c);
    return;
  }
  if (yardBusy(w, u)) return;
  // A container dug out of the way is on the spreader: onto its other stack.
  const m = u.yardMotion;
  const held = m && m.containerId !== c.id ? w.containers.get(m.containerId) : undefined;
  if (held?.loc.at === 'unit' && held.loc.unitId === u.id) {
    let to = job.rehandleTo;
    if (!to || !hasRoom(w, to)) {
      const here = c.loc.at === 'yard' ? { bay: c.loc.bay, row: c.loc.row } : undefined;
      const blockId = to?.blockId ?? (c.loc.at === 'yard' ? c.loc.blockId : undefined);
      const next = blockId === undefined ? null : stackIn(w, blockId, held.size, here);
      if (!next) return; // nowhere to put it yet
      job.rehandleTo = to = next;
    }
    const target = stackTarget(w, to, held, true);
    if (target) startYardHalf(w, u, 'place', target, held);
    return;
  }
  if (job.kind === 'discharge' || job.kind === 'receive') {
    if (onJobTruck(job, c)) {
      const target = jobTruckTarget(w, job, c);
      if (target) startYardHalf(w, u, 'pick', target, c);
      return;
    }
    if (c.loc.at !== 'unit' || c.loc.unitId !== u.id || !job.to) return;
    // Still room? (A machine that stacks lower may have come.) Else the next stack in the block.
    if (!hasRoom(w, job.to)) {
      const to = job.to;
      delete job.to;
      const next = stackIn(w, to.blockId, c.size);
      job.to = next ?? to;
      if (!next) return; // full: wait for room
    }
    const target = stackTarget(w, job.to, c, true);
    if (target) startYardHalf(w, u, 'place', target, c);
    return;
  }
  // pickup, load
  if (c.loc.at === 'yard') {
    const here: YardStack = { blockId: c.loc.blockId, bay: c.loc.bay, row: c.loc.row };
    const top = topOf(w, here);
    if (top && top !== c) {
      // Being lifted for its own truck: wait for it.
      if (w.jobs.some((j) => j.containerId === top.id && j.yardUnitId !== undefined)) return;
      // Dig it out: the one on top goes to another stack first (a whole cycle).
      const to = stackIn(w, here.blockId, top.size, here);
      if (!to) return; // nowhere to put it yet
      job.rehandleTo = to;
      const target = stackTarget(w, here, top, false);
      if (target) startYardHalf(w, u, 'pick', target, top);
      return;
    }
    const target = stackTarget(w, here, c, false);
    if (target) startYardHalf(w, u, 'pick', target, c);
    return;
  }
  if (c.loc.at === 'unit' && c.loc.unitId === u.id && job.truckId !== undefined) {
    const target = jobTruckTarget(w, job, c);
    if (target) startYardHalf(w, u, 'place', target, c);
  }
}

/** The spreader's twistlocks just locked or let go: the container changes hands. */
function latched(w: World, job: Job, u: Unit, c: Container): void {
  const m = u.yardMotion;
  const moving = m ? w.containers.get(m.containerId) : undefined;
  if (!m || !moving) return;
  if (m.half === 'pick') {
    moveContainer(w, moving, { at: 'unit', unitId: u.id });
    if (moving !== c) return; // dug out of the way
    if (job.kind === 'discharge') {
      // A terminal truck is free at once; a shipper's truck drives out once it is stacked.
      releaseTruck(
        w.units.find((x) => x.id === job.truckId),
        job,
      );
    } else if (job.kind === 'pickup' || job.kind === 'load') {
      earnStorage(w, c); // off its stack for good: to its owner's truck or to its ship
    }
    return;
  }
  if (moving !== c) {
    // The one dug out stands on its other stack now.
    if (job.rehandleTo) putOn(w, moving, job.rehandleTo);
    delete job.rehandleTo;
    return;
  }
  if (job.kind === 'discharge' || job.kind === 'receive') {
    if (!job.to) return;
    putOn(w, c, job.to);
    delete job.to;
    freeUnit(u);
    stacked(w, job, c);
    return;
  }
  // pickup, load: on the truck.
  freeUnit(u);
  delete job.yardUnitId;
  delete job.truckParked;
  if (job.kind === 'load' && job.truckId !== undefined) {
    // On the terminal truck (its half of the chassis with two 20 ft), to the crane at the quay.
    const slot = job.truckSlot;
    moveContainer(
      w,
      c,
      slot ? { at: 'unit', unitId: job.truckId, slot } : { at: 'unit', unitId: job.truckId },
    );
    job.stage = 'quay';
    return;
  }
  if (job.truckId !== undefined) moveContainer(w, c, { at: 'gateTruck', truckId: job.truckId });
  delete job.passedGate; // out through the gate again
  job.stage = 'out';
}

/** A reach stacker turns this fast toward where it drives (radians per game second). */
const TURN_RAD_S = 0.6;
/** A reach stacker drives sideways for shorter moves than this, instead of turning (meters). */
const TURN_MIN_M = 6;

/**
 * Moves a machine toward its work point. A reach stacker going farther
 * turns to face its way first (an RTG drives along its block as it
 * stands). True once it is there.
 */
function driveToward(u: Unit, goal: Vec2, dt: number): boolean {
  const dx = goal.x - u.pos.x;
  const dz = goal.z - u.pos.z;
  const d = Math.hypot(dx, dz);
  if (yardModelOf(u)?.kind === 'reachStacker' && d > TURN_MIN_M) {
    // Forward or backward, whichever is nearer to its heading.
    let want = Math.atan2(-dz, dx);
    let diff = Math.atan2(Math.sin(want - u.heading), Math.cos(want - u.heading));
    if (Math.abs(diff) > Math.PI / 2) {
      want += Math.PI;
      diff = Math.atan2(Math.sin(want - u.heading), Math.cos(want - u.heading));
    }
    const step = TURN_RAD_S * dt;
    if (Math.abs(diff) > step) {
      u.heading += Math.sign(diff) * step;
      return false;
    }
    u.heading = want;
  }
  return moveToward(u, goal, speedMs(u) * dt);
}

/** One step of the yard system. */
export function yard(w: World, dt: number): void {
  // Machines whose spreader moves stand where their motion says.
  for (const u of w.units) if (u.yardMotion) followYardMotion(w, u);
  for (const job of [...w.jobs]) {
    if (job.stage !== 'yard') continue;
    // A machine starts once the truck stands there; it goes on after the truck left.
    if (job.yardUnitId === undefined && !job.truckParked) continue;
    const c = w.containers.get(job.containerId);
    if (!c) continue;
    const stack = jobStack(w, job); // null while the machine holds a container being taken out
    let u = job.yardUnitId !== undefined ? w.units.find((x) => x.id === job.yardUnitId) : undefined;
    if (!u) {
      u = stack ? freeMachine(w, stack, c.size) : undefined;
      if (!u) continue; // all busy or in the way: wait
      job.yardUnitId = u.id;
      takeUnit(u, job);
    }
    // A half cycle under way goes on where it is; otherwise to the stack first.
    if (!yardBusy(w, u)) {
      const goal = stack ? workPoint(w, u, stack, c.size) : u.pos;
      if (!goal || !driveToward(u, goal, dt)) continue;
    }
    work(w, job, u, c);
  }
}
