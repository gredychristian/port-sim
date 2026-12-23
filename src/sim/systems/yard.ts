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
//   In a new yard (save version 31) "lowest bay" counts from the truck
//   lane's exit end, so the first trucks in its one-way lane drive in deep
//   and those behind them stop on the way (sim/yardTraffic.ts).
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
// The machines of a block share one rail (sim/rail.ts): they never pass
// or come closer than rules.json jobs.unitGapM. A truly idle machine (no
// job, nothing on its spreader) does not block: it moves aside (makeWay)
// and pushes the next idle one too. A broken or serviced one still
// blocks. The distance is kept for every move: to the stack, to a rehandle
// stack, to the second container of one truck, and after a lift. Two
// machines already too close (an old save) only move apart.
// When a rehandle finds no stack with room (the block is full), the
// machine lets go of the job (letGo) and does other work first, such as
// containers that can leave right away; the job waits until room comes.
// A load in a new yard that cannot be dug out at all now (digStuck: every
// machine of the block idle, none with a stack it may take the one on top
// to) goes back to the load queue (giveBackLoad, GDD 4.3): its truck goes
// on with what it has, so the trucks behind it in the one-way lane are not
// held up for good. The container is fetched again later.
//
// Runs after the vehicles drive (docs/architecture.md section 6).
import {
  BAYS_PER_SLOT,
  YARD_SLOT_LENGTH_M,
  isYardPlacementValid,
  yardSlotCenter,
} from '../../shared/geometry';
import { TRUCK_LENGTH_M } from '../quays';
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
import { stackKey, type BlockStacks } from '../containerStore';
import { earnStorage } from './economy';
import { isDown, takesWork } from './maintenance';
import { equipmentItem } from '../equipment';
import {
  alongOf,
  atAlong,
  canClaim,
  freeUnit,
  halfLengthM,
  moveToward,
  railLimits,
  railTargets,
  releaseTruck,
  speedMs,
  stretchOf,
  takeUnit,
  type RailMachine,
  type Stretch,
} from '../rail';
import { extraYardTiers } from '../upgrades';
import type { World } from '../world';
import { areaPoint, truckAcross } from '../../shared/yardMachines';
import { isLegacyYard } from '../../shared/yard';
import { yardPath } from '../yardTraffic';
import {
  followYardMotion,
  jobTruckTarget,
  machineAcross,
  stackTarget,
  startYardHalf,
  yardBusy,
  yardLatchNow,
  yardModelOf,
  type YardTarget,
} from '../yardWork';

const rules: RulesData = rulesJson;

export type YardShape = Structure & YardBlockShape;

/** A stack key: bay and row in one number. */
const key = stackKey;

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

/**
 * Containers standing in a block, per stack (bottom first): the yard stack
 * index of the world (sim/containerStore.ts), kept up to date as containers
 * move. Read only.
 */
export function stacksOf(w: World, blockId: number): BlockStacks {
  return w.containers.stacksIn(blockId);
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
 * full for this size. `except` is never chosen, nor a bay `allow` refuses
 * (a yard machine taking it there would come too near another, sim/rail.ts).
 * In a new yard see newYardStack.
 */
export function stackIn(
  w: World,
  blockId: number,
  size: ContainerSize,
  except?: { bay: number; row: number },
  allow?: (bay: number) => boolean,
  near?: YardStack,
): YardStack | null {
  const block = blockOf(w, blockId);
  if (!block) return null;
  const top = topTier(w, blockId);
  const stacks = stacksOf(w, blockId);
  const kept = keptOn(w, blockId);
  const shape = yardShapeOf(w, blockId);
  if (shape && !isLegacyYard(shape)) {
    return newYardStack(w, shape, block, size, top, stacks, kept, except, allow, near);
  }
  let best: { stack: YardStack; h: number } | null = null;
  for (let bay = 0; bay < block.bays; bay++) {
    if (size === 40 && bay % BAYS_PER_SLOT !== 0) continue;
    if (allow && !allow(bay)) continue;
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

/**
 * stackIn in a new yard (sim/yardTraffic.ts: its trucks drive one way in
 * one lane and do not pass): the lowest stack first, as everywhere; then
 * one level with `near` (the second 20 ft of a truck goes beside the
 * first); then one at least a truck and its gap along from the stacks the
 * trucks on their way there go to (so they stop one behind the other, each
 * at its own stack, and are served side by side); then the bay nearest the
 * lane's exit end (the first trucks drive in deep); then the row nearest
 * the lane.
 */
function newYardStack(
  w: World,
  shape: YardShape,
  block: YardBlock,
  size: ContainerSize,
  top: number,
  stacks: BlockStacks,
  kept: Map<number, number>,
  except: { bay: number; row: number } | undefined,
  allow: ((bay: number) => boolean) | undefined,
  near: YardStack | undefined,
): YardStack | null {
  const alongBay = (bay: number) => alongOf(shape, yardSlotCenter(block, bay, 0, 20));
  const spacing = TRUCK_LENGTH_M + rules.traffic.safeGapM;
  const going = w.jobs.flatMap((j) => (j.to?.blockId === shape.id ? [alongBay(j.to.bay)] : []));
  const nearAt = near ? alongBay(near.bay) : null;
  const fromExit = yardPath(w, shape).dir === 1;
  let best: { stack: YardStack; score: number[] } | null = null;
  for (let i = 0; i < block.bays; i++) {
    const bay = fromExit ? block.bays - 1 - i : i;
    if (size === 40 && bay % BAYS_PER_SLOT !== 0) continue;
    if (allow && !allow(bay)) continue;
    const at = alongBay(bay);
    const off = nearAt === null ? 0 : Math.round(Math.abs(at - nearAt) / YARD_SLOT_LENGTH_M);
    const crowded = nearAt === null && going.some((g) => Math.abs(g - at) < spacing) ? 1 : 0;
    for (let row = 0; row < block.rows; row++) {
      if (!isYardPlacementValid(block, bay, row, size)) break; // the lane holds the other size
      if (except && except.bay === bay && except.row === row) continue;
      const k = key(bay, row);
      const h = (stacks.get(k)?.length ?? 0) + (kept.get(k) ?? 0);
      if (h >= top) continue;
      const score = [h, off, crowded];
      if (!best || lessThan(score, best.score)) {
        best = { stack: { blockId: shape.id, bay, row }, score };
      }
    }
  }
  return best?.stack ?? null;
}

/** True when score a comes before b (the first number that differs decides). */
function lessThan(a: readonly number[], b: readonly number[]): boolean {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! < b[i]!;
  return false;
}

/**
 * How many more containers of this size a block takes now: the room left
 * on every stack of a lane of that size, below the top tier, the room kept
 * for containers on their way counted as taken.
 */
export function roomIn(w: World, blockId: number, size: ContainerSize): number {
  const block = blockOf(w, blockId);
  if (!block) return 0;
  const top = topTier(w, blockId);
  const stacks = stacksOf(w, blockId);
  const kept = keptOn(w, blockId);
  let n = 0;
  for (let bay = 0; bay < block.bays; bay++) {
    if (size === 40 && bay % BAYS_PER_SLOT !== 0) continue;
    for (let row = 0; row < block.rows; row++) {
      if (!isYardPlacementValid(block, bay, row, size)) break;
      const k = key(bay, row);
      n += Math.max(0, top - (stacks.get(k)?.length ?? 0) - (kept.get(k) ?? 0));
    }
  }
  return n;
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

/**
 * Where a truck stands in the block's truck lane to be served at a stack.
 * Heading: the block's in an old yard, the way of the lane in a new one
 * (sim/yardTraffic.ts laneHeading).
 */
export function laneSpot(w: World, stack: YardStack, size: ContainerSize): Vec2 | null {
  const shape = yardShapeOf(w, stack.blockId);
  const block = blockOf(w, stack.blockId);
  if (!shape || !block) return null;
  const slot = yardSlotCenter(block, stack.bay, 0, size);
  // The lane runs along the right side; the truck stands in it close to the first row.
  const across = truckAcross(shape, block, rules.yard).line;
  return areaPoint(shape, alongOf(shape, slot), across);
}

/** Along a block, the middle of a bay's slot for a container of this size. */
export function yardStackAlong(
  w: World,
  shape: YardShape,
  bay: number,
  size: ContainerSize,
): number | null {
  const block = blockOf(w, shape.id);
  return block ? alongOf(shape, yardSlotCenter(block, bay, 0, size)) : null;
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

/** Along the block, the middle of a stack's slot for a container of this size. */
function slotAlong(w: World, shape: YardShape, s: YardStack, size: ContainerSize): number | null {
  const block = blockOf(w, s.blockId);
  return block ? alongOf(shape, yardSlotCenter(block, s.bay, 0, size)) : null;
}

/**
 * Along the block, where the spreader takes the job's container on or off
 * its truck once the truck is parked there (sim/yardWork.ts jobTruckTarget);
 * null = not yet.
 */
function truckAlong(w: World, shape: YardShape, job: Job): number | null {
  if (job.truckId === undefined || !job.truckParked) return null;
  const c = w.containers.get(job.containerId);
  const target = c ? jobTruckTarget(w, job, c) : null;
  return target ? alongOf(shape, target.at) : null;
}

/**
 * The places along the block a machine goes to for a job: where it stands
 * at the stack, the stack's slot, the truck, and the stack a container on
 * top is moved to (rehandle). Its spreader goes to each (sim/yardWork.ts).
 */
function jobAlongs(w: World, shape: YardShape, u: Unit, job: Job): number[] {
  const out: number[] = [];
  const c = w.containers.get(job.containerId);
  const stack = jobStack(w, job);
  if (stack && c) {
    const goal = workPoint(w, u, stack, c.size);
    if (goal) out.push(alongOf(shape, goal));
    const slot = slotAlong(w, shape, stack, c.size);
    if (slot !== null) out.push(slot);
  }
  const truck = truckAlong(w, shape, job);
  if (truck !== null) out.push(truck);
  if (job.rehandleTo) {
    for (const size of [20, 40] as const) {
      const a = slotAlong(w, shape, job.rehandleTo, size);
      if (a !== null) out.push(a);
    }
  }
  return out;
}

/** True for a yard machine with nothing to do now: no job, its spreader still. It makes way. */
function machineIdle(w: World, u: Unit): boolean {
  return u.state === 'idle' && u.jobId === undefined && !yardBusy(w, u);
}

/**
 * What a busy machine covers along its block: where it stands, the whole
 * way of the spreader motion under way, and the places of its job.
 */
function machineClaim(w: World, shape: YardShape, u: Unit): Stretch {
  const at = [alongOf(shape, u.pos)];
  const m = u.yardMotion;
  if (m && w.gameTime <= m.endAt) {
    const base = alongOf(shape, m.center);
    for (const k of m.keys) at.push(base + k.body);
  }
  const job = u.jobId !== undefined ? w.jobs.find((j) => j.id === u.jobId) : undefined;
  if (job) at.push(...jobAlongs(w, shape, u, job));
  return stretchOf(u, Math.min(...at), Math.max(...at));
}

/**
 * One yard machine of a block as the rail rules see it (sim/rail.ts): a
 * broken or serviced one covers its body, a busy one its machineClaim, an
 * idle one nothing (it makes way). Without claims only its body.
 */
function machineOnRail(w: World, shape: YardShape, u: Unit, claims = true): RailMachine {
  const at = alongOf(shape, u.pos);
  const half = halfLengthM(u);
  let claim: Stretch | null = null;
  if (claims) {
    if (isDown(u)) claim = stretchOf(u, at, at);
    else if (!machineIdle(w, u)) claim = machineClaim(w, shape, u);
  }
  return { id: u.id, at, half, room: Math.max(0, shape.lengthM / 2 - half), claim };
}

/** The other machines of a block on the rail. */
function blockRail(w: World, shape: YardShape, me: Unit, claims = true): RailMachine[] {
  return machinesIn(w, shape.id)
    .filter((u) => u !== me)
    .map((u) => machineOnRail(w, shape, u, claims));
}

/**
 * True when a machine may cover `want` along its block: the busy machines
 * keep what they cover, the idle ones make way (push), or, with push
 * false, the way is clear now.
 */
function mayTake(w: World, shape: YardShape, u: Unit, want: Stretch, push = true): boolean {
  return canClaim(
    machineOnRail(w, shape, u, false),
    want,
    blockRail(w, shape, u),
    rules.jobs.unitGapM,
    push,
  );
}

/** The stretch a machine covers from where it stands to the places of a job. */
function wantFor(w: World, shape: YardShape, u: Unit, job: Job, extra: number[] = []): Stretch {
  const at = [alongOf(shape, u.pos), ...jobAlongs(w, shape, u, job), ...extra];
  return stretchOf(u, Math.min(...at), Math.max(...at));
}

/**
 * A free machine of the block for a job: the nearest that may take all
 * the places of the job (the idle machines in the way make way).
 */
function freeMachine(w: World, job: Job, stack: YardStack, size: ContainerSize): Unit | undefined {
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
      return { u, d: Math.abs(to - from) };
    })
    .sort((a, b) => a.d - b.d || a.u.id - b.u.id);
  for (const o of options) {
    if (mayTake(w, shape, o.u, wantFor(w, shape, o.u, job))) return o.u;
  }
  return undefined;
}

/**
 * Starts a half cycle of a machine (sim/yardWork.ts) once its way along the
 * block to the target is clear now (an idle machine may still be making
 * way). False when it waits.
 */
function startHalf(
  w: World,
  u: Unit,
  half: 'pick' | 'place',
  target: YardTarget,
  c: Container,
): boolean {
  const shape = u.post?.at === 'yard' ? yardShapeOf(w, u.post.blockId) : undefined;
  if (shape) {
    const here = alongOf(shape, u.pos);
    const to = alongOf(shape, target.at);
    const want = stretchOf(u, Math.min(here, to), Math.max(here, to));
    if (!mayTake(w, shape, u, want, false)) return false;
  }
  startYardHalf(w, u, half, target, c);
  return true;
}

/**
 * Bays of a block a machine may take a container to (or dig one out of
 * the way to), from where it stands with its job: the busy machines keep
 * what they cover, the idle ones make way.
 */
function bayAllowed(w: World, u: Unit, job: Job, blockId: number): (bay: number) => boolean {
  const shape = yardShapeOf(w, blockId);
  const block = blockOf(w, blockId);
  const memo = new Map<number, boolean>();
  return (bay) => {
    if (!shape || !block) return true;
    let ok = memo.get(bay);
    if (ok === undefined) {
      const a = alongOf(shape, yardSlotCenter(block, bay, 0, 20));
      ok = mayTake(w, shape, u, wantFor(w, shape, u, job, [a]));
      memo.set(bay, ok);
    }
    return ok;
  };
}

/**
 * True when a pickup or load cannot go on now: a container stands on top
 * of its own, and the block has no other stack to move it to. No machine
 * takes it then (rule 5 of the job queue: the others go first).
 */
function digBlocked(w: World, job: Job, c: Container, memo: Map<string, boolean>): boolean {
  if ((job.kind !== 'pickup' && job.kind !== 'load') || c.loc.at !== 'yard') return false;
  const here: YardStack = { blockId: c.loc.blockId, bay: c.loc.bay, row: c.loc.row };
  const top = topOf(w, here);
  if (!top || top === c) return false;
  const k = `${here.blockId}:${here.bay}:${here.row}:${top.size}`;
  let blocked = memo.get(k);
  if (blocked === undefined) {
    blocked = stackIn(w, here.blockId, top.size, here) === null;
    memo.set(k, blocked);
  }
  return blocked;
}

/**
 * True for a load whose truck stands in a new yard's one-way lane and that
 * no machine can dig out now: a container stands on top of its own, every
 * machine of the block is idle and may work (none busy, broken, or being
 * serviced: those may still free the way or come back), and none has a
 * stack it may take the one on top to (the block is full, or the only room
 * lies past another machine with no room to make way). Waiting would hold
 * up every truck behind it for good (GDD 4.3).
 */
function digStuck(w: World, job: Job, c: Container): boolean {
  if (job.kind !== 'load' || !job.truckParked || job.yardUnitId !== undefined) return false;
  if (job.rehandleTo || c.loc.at !== 'yard') return false;
  const shape = yardShapeOf(w, c.loc.blockId);
  if (!shape || isLegacyYard(shape)) return false;
  const here: YardStack = { blockId: c.loc.blockId, bay: c.loc.bay, row: c.loc.row };
  const top = topOf(w, here);
  if (!top || top === c) return false;
  const machines = machinesIn(w, here.blockId);
  if (machines.length === 0) return false;
  if (machines.some((u) => !machineIdle(w, u) || !takesWork(u))) return false;
  return machines.every(
    (u) => stackIn(w, here.blockId, top.size, here, bayAllowed(w, u, job, here.blockId)) === null,
  );
}

/**
 * Gives a load that cannot be dug out back to the load queue (stage
 * waiting): no crane, no place on board, off its truck, which goes on with
 * the rest of its load, or, empty, drives out of the lane.
 */
function giveBackLoad(w: World, job: Job): void {
  releaseTruck(
    w.units.find((u) => u.id === job.truckId),
    job,
  );
  delete job.craneId;
  delete job.toShip;
  delete job.yardUnitId;
  delete job.rehandleTo;
  job.stage = 'waiting';
}

/** A machine lets go of a job it cannot go on with now (nothing in its hands): another may come first. */
function letGo(job: Job, u: Unit): void {
  delete job.yardUnitId;
  delete job.rehandleTo;
  freeUnit(u);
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
      const here: YardStack | undefined =
        c.loc.at === 'yard'
          ? { blockId: c.loc.blockId, bay: c.loc.bay, row: c.loc.row }
          : undefined;
      const blockId = to?.blockId ?? here?.blockId;
      const allow = blockId === undefined ? undefined : bayAllowed(w, u, job, blockId);
      // Another stack it may go to; with none, back where it came from (then the job waits).
      const next =
        blockId === undefined
          ? null
          : (stackIn(w, blockId, held.size, here, allow) ??
            (here && hasRoom(w, here) ? here : null));
      if (!next) return; // nowhere to put it yet
      job.rehandleTo = to = next;
    }
    const target = stackTarget(w, to, held, true);
    if (target) startHalf(w, u, 'place', target, held);
    return;
  }
  if (job.kind === 'discharge' || job.kind === 'receive') {
    if (onJobTruck(job, c)) {
      const target = jobTruckTarget(w, job, c);
      if (target) startHalf(w, u, 'pick', target, c);
      return;
    }
    if (c.loc.at !== 'unit' || c.loc.unitId !== u.id || !job.to) return;
    // Still room? (A machine that stacks lower may have come.) Else the next stack in the block
    // that the machine may go to.
    if (!hasRoom(w, job.to)) {
      const to = job.to;
      delete job.to;
      const next = stackIn(w, to.blockId, c.size, undefined, bayAllowed(w, u, job, to.blockId));
      job.to = next ?? to;
      if (!next) return; // full: wait for room
    }
    const target = stackTarget(w, job.to, c, true);
    if (target) startHalf(w, u, 'place', target, c);
    return;
  }
  // pickup, load
  if (c.loc.at === 'yard') {
    const here: YardStack = { blockId: c.loc.blockId, bay: c.loc.bay, row: c.loc.row };
    const top = topOf(w, here);
    if (top && top !== c) {
      // Being lifted for its own truck: wait for it.
      if (w.jobs.some((j) => j.containerId === top.id && j.yardUnitId !== undefined)) return;
      // Dig it out: the one on top goes to another stack first (a whole cycle), one the
      // machine may go to. With none (the block is full), it lets the job go: the others first.
      // (One kept already, while the way there clears, stays kept.)
      const kept = job.rehandleTo && hasRoom(w, job.rehandleTo) ? job.rehandleTo : null;
      const to =
        kept ?? stackIn(w, here.blockId, top.size, here, bayAllowed(w, u, job, here.blockId));
      if (!to) {
        letGo(job, u);
        return;
      }
      job.rehandleTo = to;
      const target = stackTarget(w, here, top, false);
      if (target) startHalf(w, u, 'pick', target, top);
      return;
    }
    const target = stackTarget(w, here, c, false);
    if (target) startHalf(w, u, 'pick', target, c);
    return;
  }
  if (c.loc.at === 'unit' && c.loc.unitId === u.id && job.truckId !== undefined) {
    const target = jobTruckTarget(w, job, c);
    if (target) startHalf(w, u, 'place', target, c);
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
 * Moves a machine toward its work point, but along its block only as far
 * as the machines beside it allow (sim/rail.ts railLimits). A reach stacker
 * going farther turns to face its way first (an RTG drives along its block
 * as it stands). True once it is there.
 */
function driveToward(w: World, u: Unit, goal: Vec2, dt: number): boolean {
  const shape = u.post?.at === 'yard' ? yardShapeOf(w, u.post.blockId) : undefined;
  if (shape) {
    const lim = railLimits(
      machineOnRail(w, shape, u, false),
      blockRail(w, shape, u, false),
      rules.jobs.unitGapM,
    );
    const want = alongOf(shape, goal);
    const along = Math.max(lim.lo, Math.min(lim.hi, want));
    if (along !== want) {
      driveTo(u, atAlong(shape, goal, along), dt);
      return false;
    }
  }
  return driveTo(u, goal, dt);
}

function driveTo(u: Unit, goal: Vec2, dt: number): boolean {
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

/**
 * Idle machines make way: each moves along its block toward where it is
 * clear of what the busy machines cover and of the other idle ones
 * (sim/rail.ts railTargets). Machines standing too close (an old save)
 * move apart this way too.
 */
function makeWay(w: World, dt: number): void {
  for (const s of w.structures) {
    if (s.type !== 'yardBlock') continue;
    const list = machinesIn(w, s.id);
    if (list.length < 2) continue;
    const targets = railTargets(
      list.map((u) => machineOnRail(w, s, u)),
      rules.jobs.unitGapM,
    );
    for (const u of list) {
      const t = targets.get(u.id);
      if (t === undefined || Math.abs(t - alongOf(s, u.pos)) < 1e-6) continue;
      driveToward(w, u, atAlong(s, u.pos, t), dt);
    }
  }
}

/**
 * The jobs in the order the machines take them: as queued, but the trucks
 * in a new yard's truck lane (sim/yardTraffic.ts) front first among
 * themselves, so the one in front is served and drives on before those
 * behind it, which cannot pass it.
 */
function frontFirst(w: World): Job[] {
  const list = [...w.jobs];
  if (w.yardTrips.size === 0) return list;
  const at: number[] = [];
  const front = (j: Job) => w.yardTrips.get(j.truckId!)!.s;
  list.forEach((j, i) => {
    if (j.stage === 'yard' && j.truckId !== undefined && w.yardTrips.has(j.truckId)) at.push(i);
  });
  const sorted = at.map((i) => list[i]!).sort((a, b) => front(b) - front(a) || a.id - b.id);
  at.forEach((i, k) => (list[i] = sorted[k]!));
  return list;
}

/** One step of the yard system. */
export function yard(w: World, dt: number): void {
  // Machines whose spreader moves stand where their motion says.
  for (const u of w.units) if (u.yardMotion) followYardMotion(w, u);
  makeWay(w, dt);
  const blocked = new Map<string, boolean>(); // digBlocked, worked out once per stack this step
  for (const job of frontFirst(w)) {
    if (job.stage !== 'yard') continue;
    // A machine starts once the truck stands there; it goes on after the truck left.
    if (job.yardUnitId === undefined && !job.truckParked) continue;
    const c = w.containers.get(job.containerId);
    if (!c) continue;
    const stack = jobStack(w, job); // null while the machine holds a container being taken out
    let u = job.yardUnitId !== undefined ? w.units.find((x) => x.id === job.yardUnitId) : undefined;
    if (!u) {
      // One no machine can dig out while its truck holds up the lane: back to the queue.
      if (digStuck(w, job, c)) {
        giveBackLoad(w, job);
        continue;
      }
      // Not one that cannot go on now (no room to dig it out): the others first.
      if (digBlocked(w, job, c, blocked)) continue;
      u = stack ? freeMachine(w, job, stack, c.size) : undefined;
      if (!u) continue; // all busy or in the way: wait
      job.yardUnitId = u.id;
      takeUnit(u, job);
    }
    // A half cycle under way goes on where it is; otherwise to the stack first.
    if (!yardBusy(w, u)) {
      const goal = stack ? workPoint(w, u, stack, c.size) : u.pos;
      if (!goal || !driveToward(w, u, goal, dt)) continue;
    }
    work(w, job, u, c);
  }
}
