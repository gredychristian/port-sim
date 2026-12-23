// How an RTG or a reach stacker moves its spreader (GDD 7.1.5, Task 37):
// the motions the yard system (systems/yard.ts) plans, and the spots they
// go to. The same idea as an HMC's hook (sim/craneWork.ts).
//
// Every move of a container is two half cycles: pick it up, put it down.
// Each half has four parts (equipment.json cycle, shares of liftS,
// sim/rail.ts):
// 1. traverse: the machine moves along its block until the spreader is
//    level with the spot (an RTG drives its gantry; a reach stacker drives
//    along the lane), and the trolley (RTG) or the boom (reach stacker)
//    brings the spreader over the spot, at travel height: the load clears
//    the trucks and the stacks in between by rules.json jobs.hookClearanceM.
//    A reach stacker also turns to face the rows. The part takes longer
//    when the machine has farther to go than its speed allows;
// 2. lower: straight down onto the container, or putting it down;
// 3. latch: the twistlocks lock or let go. At its end the container
//    changes hands (latchAt): from the truck or the stack onto the
//    spreader, or off it;
// 4. hoist: straight up to travel height again.
// Where the spreader goes: on a container on a truck (its half of the
// chassis when the truck carries two 20 ft, the chassis deck of a cargo
// owner's truck), or on top of a stack in the yard.
//
// The motion is kept on the unit (saved) and sent in the snapshot as a
// whole (Snapshot.yardMachines), so the render draws the machine and its
// spreader at any moment of it, at any game speed. While a motion runs the
// unit's position and heading follow it. No random numbers here.
import { halfPhases } from '../shared/craneMotion';
import {
  CONTAINER_LENGTH_M,
  CONTAINER_WIDTH_M,
  HIGH_CUBE_HEIGHT_M,
  angleToDir,
  containerHeightM,
  stackHeightM,
  yardSlotCenter,
} from '../shared/geometry';
import type { YardMachineView } from '../shared/protocol';
import { YARD_TOP_Y } from '../shared/levels';
import { isLegacyYard } from '../shared/yard';
import type {
  Container,
  CraneCycle,
  Job,
  ReachStackerModelSpec,
  RtgModelSpec,
  RulesData,
  Structure,
  Unit,
  Vec2,
  YardBlock,
  YardBlockShape,
  YardKey,
  YardMotion,
  YardStack,
} from '../shared/types';
import {
  acrossOf,
  areaPoint,
  bodyAt,
  localOf,
  reachStackerAcross,
  rtgFrame,
  rtgSpanM,
  spreaderAt,
  truckAcross,
  yardPoseAt,
} from '../shared/yardMachines';
import rulesJson from '../data/rules.json';
import { truckTarget } from './craneWork';
import { EQUIPMENT, equipmentItem } from './equipment';
import { alongOf, liftS, speedMs } from './rail';
import type { World } from './world';

const rules: RulesData = rulesJson;

/** Shares of a half cycle when an item has none (an even split). */
const EVEN_CYCLE: CraneCycle = { slew: 1, lower: 1, latch: 1, hoist: 1 };

/** The highest truck deck there is: the catalog's trucks and the cargo owners'. */
const TRUCK_DECK_M = Math.max(
  rules.gateTrucks.deckHeightM,
  ...EQUIPMENT.map((i) => i.specs.deckHeightM ?? 0),
);

type Shape = Structure & YardBlockShape;

/** The model sizes of a yard machine (equipment.json), or null for another unit. */
export type YardModel =
  { kind: 'rtg'; spec: RtgModelSpec } | { kind: 'reachStacker'; spec: ReachStackerModelSpec };

export function yardModelOf(u: Unit): YardModel | null {
  const item = equipmentItem(u.equipmentId);
  if (item?.kind === 'rtg' && item.rtgModel) return { kind: 'rtg', spec: item.rtgModel };
  if (item?.kind === 'reachStacker' && item.reachStackerModel) {
    return { kind: 'reachStacker', spec: item.reachStackerModel };
  }
  return null;
}

/** Where a spreader goes in a half: over `at`, its bottom down to height y, turned to yaw. */
export interface YardTarget {
  at: Vec2;
  y: number;
  yaw: number;
}

function shapeOf(w: World, blockId: number): Shape | undefined {
  const s = w.structures.find((x) => x.id === blockId);
  return s?.type === 'yardBlock' ? s : undefined;
}

function blockOf(w: World, blockId: number): YardBlock | undefined {
  return w.yardBlocks.find((b) => b.id === blockId);
}

/** The block a unit is posted to, with its slot grid. */
function postedBlock(w: World, u: Unit): { shape: Shape; block: YardBlock } | null {
  if (u.post?.at !== 'yard') return null;
  const shape = shapeOf(w, u.post.blockId);
  const block = blockOf(w, u.post.blockId);
  return shape && block ? { shape, block } : null;
}

/**
 * Across its block, where a yard machine stands to work (meters from the
 * block's center to its left): an RTG straddling the truck and the rows, a
 * reach stacker in the lane beside the truck. null without a model.
 */
export function machineAcross(w: World, u: Unit, blockId: number): number | null {
  const shape = shapeOf(w, blockId);
  const block = blockOf(w, blockId);
  const model = yardModelOf(u);
  if (!shape || !block || !model) return null;
  return model.kind === 'rtg'
    ? rtgFrame(shape, block, rules.yard, model.spec).center
    : reachStackerAcross(shape, block, rules.yard, model.spec);
}

/** A machine's heading while it works: an RTG along its block, a reach stacker facing the rows. */
export function workHeading(u: Unit, rotation: number): number {
  return yardModelOf(u)?.kind === 'reachStacker' ? rotation + Math.PI / 2 : rotation;
}

/**
 * World height of the bottom of a yard tier on a stack: the containers
 * under it at their own heights (a high cube is taller), as the render
 * stacks them (shared/geometry.ts stackHeightM).
 */
export function yardTierBaseY(stack: readonly Container[], tier: number): number {
  return YARD_TOP_Y + stackHeightM(stack.filter((o) => o.loc.at === 'yard' && o.loc.tier < tier));
}

/** Containers of a stack, bottom first. */
function stackList(w: World, s: YardStack): Container[] {
  const out: Container[] = [];
  for (const c of w.containers.values()) {
    const l = c.loc;
    if (l.at === 'yard' && l.blockId === s.blockId && l.bay === s.bay && l.row === s.row) {
      out.push(c);
    }
  }
  return out.sort((a, b) =>
    a.loc.at === 'yard' && b.loc.at === 'yard' ? a.loc.tier - b.loc.tier : 0,
  );
}

/**
 * Where the spreader locks onto a container on its stack (pick), or lets
 * go of one put on top of a stack (put): over the slot, on the container's
 * top.
 */
export function stackTarget(w: World, s: YardStack, c: Container, put: boolean): YardTarget | null {
  const block = blockOf(w, s.blockId);
  if (!block) return null;
  const list = stackList(w, s);
  const tier = put ? list.length + 1 : c.loc.at === 'yard' ? c.loc.tier : 1;
  return {
    at: yardSlotCenter(block, s.bay, s.row, c.size),
    y: yardTierBaseY(list, tier) + containerHeightM(c),
    yaw: block.rotation,
  };
}

/**
 * Where the spreader is when a container stands on the job's truck: a
 * terminal truck (over its half of the chassis with two 20 ft), or a cargo
 * owner's truck (its chassis deck lies loadForwardM ahead of its middle).
 */
export function jobTruckTarget(w: World, job: Job, c: Container): YardTarget | null {
  if (job.truckId === undefined) return null;
  const truck = w.units.find((u) => u.id === job.truckId);
  if (truck) return truckTarget(truck, truck.pos, truck.heading, c, job.truckSlot, YARD_TOP_Y);
  if (!job.truckPos) return null;
  const heading = job.truckHeading ?? 0;
  const d = angleToDir(heading);
  const off = rules.gateTrucks.truckModel.loadForwardM;
  return {
    at: { x: job.truckPos.x + d.x * off, z: job.truckPos.z + d.z * off },
    y: YARD_TOP_Y + rules.gateTrucks.deckHeightM + containerHeightM(c),
    yaw: heading,
  };
}

/**
 * The highest thing under a stretch of a block (along a0..a1, across
 * c0..c1): the stacks there, and a loaded truck if the stretch crosses
 * the truck line.
 */
function obstacleTopY(
  w: World,
  shape: Shape,
  block: YardBlock,
  a0: number,
  a1: number,
  c0: number,
  c1: number,
): number {
  let top = YARD_TOP_Y;
  const truck = truckAcross(shape, block, rules.yard);
  const halfTruck = rules.yard.truckSideM - rules.yard.truckLineM;
  if (truck.line + halfTruck >= c0 && truck.line - halfTruck <= c1) {
    top = Math.max(top, YARD_TOP_Y + TRUCK_DECK_M + HIGH_CUBE_HEIGHT_M);
  }
  const stacks = new Map<string, Container[]>();
  for (const c of w.containers.values()) {
    const l = c.loc;
    if (l.at !== 'yard' || l.blockId !== block.id) continue;
    const k = `${l.bay}:${l.row}`;
    const list = stacks.get(k);
    if (list) list.push(c);
    else stacks.set(k, [c]);
  }
  for (const list of stacks.values()) {
    let high = list[0]!;
    for (const c of list) {
      if (c.loc.at === 'yard' && high.loc.at === 'yard' && c.loc.tier > high.loc.tier) high = c;
    }
    if (high.loc.at !== 'yard') continue;
    const p = yardSlotCenter(block, high.loc.bay, high.loc.row, high.size);
    const a = alongOf(shape, p);
    const c = acrossOf(shape, p);
    const hl = CONTAINER_LENGTH_M[high.size] / 2;
    const hw = CONTAINER_WIDTH_M / 2;
    if (a + hl < a0 || a - hl > a1 || c + hw < c0 || c - hw > c1) continue;
    top = Math.max(top, YARD_TOP_Y + stackHeightM(list));
  }
  return top;
}

/** A parked machine's spreader: RTG trolley over the truck line, reach stacker boom down in front. */
function parkedKey(w: World, u: Unit): YardKey {
  const model = yardModelOf(u);
  const t = w.gameTime;
  const base = { t, body: 0, heading: u.heading };
  if (model?.kind === 'reachStacker') {
    const s = model.spec;
    return {
      ...base,
      x: s.frontM + 1.5,
      z: 0,
      y: YARD_TOP_Y + 0.6,
      yaw: u.heading + Math.PI / 2,
    };
  }
  const at = postedBlock(w, u);
  let z = 0;
  if (at && model) {
    const frame = rtgFrame(at.shape, at.block, rules.yard, model.spec);
    z = truckAcross(at.shape, at.block, rules.yard).line - frame.center;
    // The RTG faces along the block: its left is the block's left.
    if (Math.cos(u.heading - at.shape.rotation) < 0) z = -z;
  }
  const lift = model?.kind === 'rtg' ? model.spec.liftHeightM : 10;
  return { ...base, x: 0, z, y: YARD_TOP_Y + lift * 0.75, yaw: u.heading };
}

/**
 * The spreader's pose now, relative to the machine where it stands
 * (body 0): its last pose, turned with the machine (which may have moved
 * and turned since), or the parked pose.
 */
export function holdKey(w: World, u: Unit): YardKey {
  const m = u.yardMotion;
  if (!m) return parkedKey(w, u);
  const last = m.keys[m.keys.length - 1]!;
  const turn = u.heading - last.heading;
  return { ...last, t: w.gameTime, body: 0, heading: u.heading, yaw: last.yaw + turn };
}

/** True while the machine's spreader moves (it may not drive, nor start anything else). */
export function yardBusy(w: World, u: Unit): boolean {
  const m = u.yardMotion;
  return m !== undefined && (w.gameTime < m.endAt || m.latchAt !== null);
}

/**
 * The yaw a spreader turns to for a target at `target` yaw, from `from`: a
 * container is the same either way round, so the target plus the multiple
 * of pi nearest `from` (on a tie, 90 degrees either way, the one nearer the
 * target itself). It never turns more than 90 degrees (GDD 3.6.10).
 */
export function nearestYaw(target: number, from: number): number {
  const k = (from - target) / Math.PI;
  const tie = Math.abs(Math.abs(k - Math.trunc(k)) - 0.5) < 1e-9;
  return target + Math.PI * (tie ? Math.trunc(k) : Math.round(k));
}

/**
 * Starts a half cycle toward a target: traverse over it at travel height,
 * lower, latch, hoist. `c` is the container the half moves. The spreader
 * turns the least way to the target's yaw (nearestYaw).
 */
export function startYardHalf(
  w: World,
  u: Unit,
  half: 'pick' | 'place',
  target: YardTarget,
  c: Container,
): void {
  const at = postedBlock(w, u);
  if (!at) return;
  const { shape, block } = at;
  const now = w.gameTime;
  const ph = halfPhases(liftS(u), equipmentItem(u.equipmentId)?.cycle ?? EVEN_CYCLE);
  const hold = holdKey(w, u);
  const heading = workHeading(u, shape.rotation);
  // Along the block to the target's level, then the spreader in the machine's frame.
  const b = alongOf(shape, target.at) - alongOf(shape, u.pos);
  const d = angleToDir(shape.rotation);
  const body = { x: u.pos.x + d.x * b, z: u.pos.z + d.z * b };
  const local = localOf(body, heading, target.at);
  // Travel height over everything between where the spreader is and the target.
  const from = spreaderAt(u.pos, hold);
  const af = alongOf(shape, from);
  const at2 = alongOf(shape, target.at);
  const cf = acrossOf(shape, from);
  const ct = acrossOf(shape, target.at);
  const top = obstacleTopY(
    w,
    shape,
    block,
    Math.min(af, at2),
    Math.max(af, at2),
    Math.min(cf, ct),
    Math.max(cf, ct),
  );
  const high = Math.max(top + containerHeightM(c), target.y) + rules.jobs.hookClearanceM;
  const speed = speedMs(u);
  const traverse = Math.max(ph.slew, speed > 0 ? Math.ceil(Math.abs(b) / speed) : 0);
  const first: YardKey = { ...hold, t: now };
  // Below travel height: up first, then across.
  const up: YardKey[] =
    hold.y < high - 1e-9
      ? [{ ...first, t: now + Math.max(1, Math.round(ph.slew / 3)), y: high }]
      : [];
  const over: YardKey = {
    t: now + traverse,
    body: b,
    heading,
    x: local.x,
    z: local.z,
    y: high,
    yaw: nearestYaw(target.yaw, hold.yaw),
  };
  const down: YardKey = { ...over, t: over.t + ph.lower, y: target.y };
  const locked: YardKey = { ...down, t: down.t + ph.latch };
  const lifted: YardKey = { ...locked, t: locked.t + ph.hoist, y: high };
  // Fields in the order of the type, so a save loads back to the same JSON.
  u.yardMotion = {
    center: { ...u.pos },
    along: shape.rotation,
    keys: [first, ...up, over, down, locked, lifted],
    latchAt: locked.t,
    endAt: lifted.t,
    containerId: c.id,
    spreader: c.size,
    half,
  };
  w.events.push({ type: 'craneMove', unitId: u.id });
}

/** True in the step the spreader's twistlocks lock or let go: the container changes hands now. */
export function yardLatchNow(w: World, u: Unit): boolean {
  const m = u.yardMotion;
  if (m?.latchAt === null || m?.latchAt === undefined || w.gameTime < m.latchAt) return false;
  m.latchAt = null;
  return true;
}

/** While a motion runs, the unit stands where it says (the snapshot and the other systems see it). */
export function followYardMotion(w: World, u: Unit): void {
  const m = u.yardMotion;
  if (!m || w.gameTime > m.endAt) return;
  const k = yardPoseAt(m, w.gameTime);
  u.pos = bodyAt(m, k);
  u.heading = k.heading;
}

/** What the render needs of a yard machine (Snapshot.yardMachines). */
export function yardMachineView(w: World, u: Unit): YardMachineView {
  const model = yardModelOf(u);
  const at = postedBlock(w, u);
  const motion: YardMotion = u.yardMotion ?? {
    center: { ...u.pos },
    along: at?.shape.rotation ?? u.heading,
    keys: [parkedKey(w, u)],
    latchAt: null,
    endAt: w.gameTime,
    containerId: 0,
    spreader: 40,
    half: 'pick',
  };
  let spanM: number | null = null;
  if (model?.kind === 'rtg') {
    // Its own span (equipment.json spanRows); one posted to an old yard before
    // version 31 keeps the span of that yard's rows (GDD 4.3.3).
    const rows = equipmentItem(u.equipmentId)?.specs.spanRows;
    spanM =
      at && (isLegacyYard(at.shape) || rows === undefined)
        ? rtgFrame(at.shape, at.block, rules.yard, model.spec).spanM
        : rtgSpanM(rows ?? 0, rules.yard, model.spec);
  }
  return { id: u.id, equipmentId: u.equipmentId, motion, spanM };
}

/** The point where a machine stands to work at `along` in its block (its line across), or null. */
export function workSpot(w: World, u: Unit, blockId: number, along: number): Vec2 | null {
  const shape = shapeOf(w, blockId);
  const across = machineAcross(w, u, blockId);
  if (!shape || across === null) return null;
  return areaPoint(shape, along, across);
}
