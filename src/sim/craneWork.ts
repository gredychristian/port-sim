// How an HMC moves its hook (GDD 7.1.5, Task 35): the motions the crane
// system (systems/cranes.ts) plans, and the spots they go to.
//
// Every move of a load (a container, or a hatch cover) is two half cycles
// of the crane: pick it up, put it down. Each half has four parts
// (equipment.json cycle, shares of liftS, sim/rail.ts):
// 1. slew: the crane turns and luffs until the hook is over the spot, the
//    hook at travel height (travelY: the load clears every ship at the
//    quay, the trucks, and the cover stacks);
// 2. lower: the hook goes straight down onto the load, or puts the load
//    down;
// 3. latch: the twistlocks lock or let go. At its end the load changes
//    hands (latchAt): from its place onto the spreader, or off it;
// 4. hoist: the hook goes straight up to travel height again.
// A half that must wait (the truck is not under the crane yet, or the
// place on board does not take the load yet) swings over its spot first
// and holds there (waiting), and goes on with lower, latch, and hoist once
// it may (continueHalf). Without waiting a whole move takes exactly
// 2 x liftS game seconds (3600 / movesPerHour, faster by rules.json
// jobs.handlingSpeedFactor and the unit's upgrade).
//
// The motion is kept on the unit (saved) and sent in the snapshot as a
// whole, so the render draws the hook at any moment of it
// (shared/craneMotion.ts). The crane never drives while its hook moves.
// No random numbers here.
import { halfPhases, hookPoint, polarOf, poseAt, wrapAngle } from '../shared/craneMotion';
import { chassisSlotOffsetM } from '../shared/chassis';
import { HIGH_CUBE_HEIGHT_M, angleToDir, containerHeightM } from '../shared/geometry';
import type { CraneView } from '../shared/protocol';
import { hatchTopY, isDeckTier, shipTopM, slotXZ, stowBaseY } from '../shared/shipStowage';
import { QUAY_TOP_Y } from '../shared/levels';
import type {
  ChassisSlot,
  Container,
  ContainerSize,
  CraneCycle,
  CraneKey,
  CraneMotion,
  HmcModelSpec,
  RulesData,
  Ship,
  ShipClass,
  Unit,
  Vec2,
} from '../shared/types';
import rulesJson from '../data/rules.json';
import { EQUIPMENT, equipmentItem } from './equipment';
import { quayOf, quayOut } from './quays';
import { liftS } from './rail';
import { shipClassOf } from './systems/ships';
import type { World } from './world';

const rules: RulesData = rulesJson;

/** The highest truck deck of the catalog, meters above the ground. */
const TRUCK_DECK_M = Math.max(0, ...EQUIPMENT.map((i) => i.specs.deckHeightM ?? 0));

/** Shares of a half cycle when an item has none (an even split). */
const EVEN_CYCLE: CraneCycle = { slew: 1, lower: 1, latch: 1, hoist: 1 };

/** Where the hook goes in a half: over `at`, down to spreader height y, the spreader turned to yaw. */
export interface HookTarget {
  at: Vec2;
  y: number;
  yaw: number;
}

/** The model sizes and the outreach of an HMC (equipment.json), or null for another unit. */
export function hmcSpecOf(u: Unit): { spec: HmcModelSpec; outreachM: number } | null {
  const item = equipmentItem(u.equipmentId);
  if (item?.kind !== 'hmc' || !item.modelSpec) return null;
  return { spec: item.modelSpec, outreachM: item.specs.outreachM ?? 0 };
}

/** Height of a container, meters (high cube or standard): shared/geometry.ts. */
export { containerHeightM };

/** A point of a ship's model plan (x along, z across) on the ground. */
export function shipToWorld(ship: Ship, x: number, z: number): Vec2 {
  const c = Math.cos(ship.heading);
  const s = Math.sin(ship.heading);
  // The model is turned by the heading about the vertical (as the render turns the ship's group).
  return { x: ship.pos.x + x * c + z * s, z: ship.pos.z - x * s + z * c };
}

/** World height of a ship's keel: the ship floats with its waterline at the sea surface (y = 0). */
function keelY(cls: ShipClass): number {
  return -cls.draftM;
}

/** Height of a ship's top above the sea (shared/shipStowage.ts shipTopM). */
function shipTopY(cls: ShipClass): number {
  return keelY(cls) + shipTopM(cls);
}

/** Thickness of a ship's hatch covers, meters (0 without a model). */
export function coverThicknessM(cls: ShipClass): number {
  return cls.model?.hatchCoverM ?? 0;
}

/** The terminal truck's deck: where a container stands on it, world height, the truck on groundY. */
export function truckDeckY(truck: Unit, groundY: number): number {
  return groundY + (equipmentItem(truck.equipmentId)?.specs.deckHeightM ?? 0);
}

/**
 * World height of the hook while it swings on a quay: a high cube on the
 * spreader clears the ships berthed there (or towed to it), the trucks, and
 * full cover stacks, by rules.json jobs.hookClearanceM.
 */
export function travelY(w: World, quayId: number | undefined): number {
  let top = QUAY_TOP_Y + TRUCK_DECK_M + HIGH_CUBE_HEIGHT_M; // a loaded truck
  for (const ship of w.ships) {
    if (ship.berthId !== quayId) continue;
    const cls = shipClassOf(ship.classId);
    if (!cls) continue;
    top = Math.max(
      top,
      shipTopY(cls),
      QUAY_TOP_Y + rules.quay.coverStackMax * coverThicknessM(cls),
    );
  }
  return top + HIGH_CUBE_HEIGHT_M + rules.jobs.hookClearanceM;
}

/**
 * The containers of one column on board (the same 20 ft bay, row, and
 * zone), bottom up. A 40 ft stack has one column; a 20 ft stack two.
 */
function column(w: World, ship: Ship, cls: ShipClass, bay: number, row: number, deck: boolean) {
  const out: Container[] = [];
  for (const c of w.containers.values()) {
    const l = c.loc;
    if (l.at !== 'ship' || l.shipId !== ship.id || l.bay !== bay || l.row !== row) continue;
    if (isDeckTier(cls.stowage, l.tier) !== deck) continue;
    out.push(c);
  }
  return out.sort((a, b) =>
    a.loc.at === 'ship' && b.loc.at === 'ship' ? a.loc.tier - b.loc.tier : 0,
  );
}

/** World height of the bottom of a column: the hold floor, or the top of the cover (the deck). */
function columnBaseY(cls: ShipClass, deck: boolean): number {
  return keelY(cls) + (stowBaseY(cls, deck) ?? 0);
}

/**
 * Where the spreader locks onto a container on board: over its slot, on
 * its top (the stack is built up from the bottom, so a high cube lifts the
 * ones above it, as the render draws it).
 */
export function shipPickTarget(w: World, ship: Ship, c: Container): HookTarget | null {
  const cls = shipClassOf(ship.classId);
  if (!cls || c.loc.at !== 'ship') return null;
  const { bay, row, tier } = c.loc;
  const deck = isDeckTier(cls.stowage, tier);
  let y = columnBaseY(cls, deck);
  for (const o of column(w, ship, cls, bay, row, deck)) {
    if (o.loc.at === 'ship' && o.loc.tier > tier) break;
    y += containerHeightM(o);
  }
  const p = slotXZ(cls, bay, row, tier, c.size);
  return { at: shipToWorld(ship, p.x, p.z), y, yaw: ship.heading };
}

/** Where the spreader lets go of a container put on top of a column on board. */
export function shipPlaceTarget(
  w: World,
  ship: Ship,
  c: Container,
  place: { bay: number; row: number; deck: boolean },
): HookTarget | null {
  const cls = shipClassOf(ship.classId);
  if (!cls) return null;
  let y = columnBaseY(cls, place.deck);
  for (const o of column(w, ship, cls, place.bay, place.row, place.deck)) y += containerHeightM(o);
  y += containerHeightM(c);
  const first = place.deck ? cls.stowage.hold.tiers + 1 : 1;
  const p = slotXZ(cls, place.bay, place.row, first, c.size);
  return { at: shipToWorld(ship, p.x, p.z), y, yaw: ship.heading };
}

/**
 * Where the spreader is when a container stands on a truck at `at`, the
 * truck turned to yaw: over the middle of the chassis, or over its half
 * (slot) when the truck carries two 20 ft (shared/chassis.ts).
 */
export function truckTarget(
  truck: Unit,
  at: Vec2,
  yaw: number,
  c: Container,
  slot: ChassisSlot | undefined,
  groundY: number,
): HookTarget {
  const off = chassisSlotOffsetM(slot);
  const dir = angleToDir(yaw);
  return {
    at: { x: at.x + dir.x * off, z: at.z + dir.z * off },
    y: truckDeckY(truck, groundY) + containerHeightM(c),
    yaw,
  };
}

/** Where the spreader locks onto a hatch cover on its hold: on the cover's top. */
export function coverOnHoldTarget(ship: Ship, cls: ShipClass, center: Vec2): HookTarget {
  return { at: center, y: keelY(cls) + (hatchTopY(cls) ?? 0), yaw: ship.heading };
}

/** Where the spreader is when a cover lies on the quay at a stack level: on the cover's top. */
export function coverOnQuayTarget(
  cls: ShipClass,
  spot: { pos: Vec2; heading: number; level: number },
): HookTarget {
  return {
    at: spot.pos,
    y: QUAY_TOP_Y + (spot.level + 1) * coverThicknessM(cls),
    yaw: spot.heading,
  };
}

/** The pose of a crane's boom when it has never moved: raised, over the water side of its quay. */
function parkedKey(w: World, crane: Unit): CraneKey {
  const hmc = hmcSpecOf(crane);
  const quay = crane.post?.at === 'quay' ? quayOf(w, crane.post.quayId) : undefined;
  const out = quay ? quayOut(w, quay) : null;
  const angle = out ? Math.atan2(-out.z, out.x) : crane.heading;
  return {
    t: w.gameTime,
    angle,
    radius: (hmc?.outreachM ?? 0) * 0.4,
    y: QUAY_TOP_Y + (hmc?.spec.tower.heightM ?? 0), // the spreader up by the cabin
    yaw: crane.heading,
  };
}

/**
 * The hook's pose now: in its motion, or after it in the same pose
 * relative to the crane (which may have moved and turned since).
 */
export function hookNow(w: World, crane: Unit): CraneKey {
  const m = crane.motion;
  if (!m) return parkedKey(w, crane);
  if (w.gameTime < m.endAt) return poseAt(m, w.gameTime);
  const last = m.keys[m.keys.length - 1]!;
  const turn = crane.heading - m.heading;
  return {
    t: w.gameTime,
    angle: wrapAngle(last.angle + turn),
    radius: last.radius,
    y: last.y,
    yaw: wrapAngle(last.yaw + turn),
  };
}

/** True while the crane's hook moves (it may not drive, nor start anything else). */
export function hookBusy(w: World, crane: Unit): boolean {
  const m = crane.motion;
  return m !== undefined && (w.gameTime < m.endAt || m.latchAt !== null);
}

/** The parts of a half cycle of this crane, whole game seconds (they add up to liftS). */
function phasesOf(crane: Unit) {
  return halfPhases(liftS(crane), equipmentItem(crane.equipmentId)?.cycle ?? EVEN_CYCLE);
}

/**
 * Starts a half cycle toward a target: swing over it at travel height,
 * then (unless wait) down, latch, and up again. The crane stands still
 * meanwhile, its slewing center where it stands.
 */
export function startHalf(
  w: World,
  crane: Unit,
  half: 'pick' | 'place',
  target: HookTarget,
  opts: { wait: boolean; shipId: number | undefined; spreader: ContainerSize; quayId?: number },
): void {
  const now = w.gameTime;
  const ph = phasesOf(crane);
  const start = hookNow(w, crane);
  const quayId = opts.quayId ?? (crane.post?.at === 'quay' ? crane.post.quayId : undefined);
  const high = travelY(w, quayId);
  const { angle, radius } = polarOf(crane.pos, target.at);
  const over: CraneKey = { t: now + ph.slew, angle, radius, y: high, yaw: target.yaw };
  const first: CraneKey = { ...start, t: now };
  // Below travel height (a taller ship came in): up first, then the swing.
  const up: CraneKey[] =
    start.y < high - 1e-9
      ? [{ ...first, t: now + Math.max(1, Math.round(ph.slew / 3)), y: high }]
      : [];
  // Fields in the order of the type, so a save loads back to the same JSON.
  const m: CraneMotion = {
    center: { ...crane.pos },
    heading: crane.heading,
    keys: [first, ...up, over],
    latchAt: null,
    endAt: over.t,
    ...(opts.shipId !== undefined ? { shipId: opts.shipId } : {}),
    spreader: opts.spreader,
    half,
  };
  crane.motion = m;
  if (opts.wait) m.waiting = true;
  else finishHalf(crane, m, target, now + ph.slew);
  w.events.push({ type: 'craneMove', unitId: crane.id });
}

/**
 * The waiting half goes on from now: down onto the target, latch, and up.
 * A target that is not where the hook waits (the truck stopped beside the
 * truck lane, in the passing lane) gets a short swing over it first.
 */
export function continueHalf(w: World, crane: Unit, target: HookTarget): void {
  const m = crane.motion;
  if (!m?.waiting) return;
  delete m.waiting;
  let over = m.keys[m.keys.length - 1]!;
  // Still swinging: down once the swing is over. Waited: down from now.
  if (over.t < w.gameTime) {
    over = { ...over, t: w.gameTime };
    m.keys.push(over);
  }
  const { angle, radius } = polarOf(m.center, target.at);
  const here = hookPoint(m.center, over.angle, over.radius);
  if (Math.hypot(here.x - target.at.x, here.z - target.at.z) > 0.05) {
    const ph = phasesOf(crane);
    over = {
      ...over,
      t: over.t + Math.max(2, Math.round(ph.lower / 2)),
      angle,
      radius,
      yaw: target.yaw,
    };
    m.keys.push(over);
  }
  finishHalf(crane, m, target, over.t);
}

/** Adds lower, latch, and hoist from time `from`, the hook over the target. */
function finishHalf(crane: Unit, m: CraneMotion, target: HookTarget, from: number): void {
  const ph = phasesOf(crane);
  const over = m.keys[m.keys.length - 1]!;
  const down = { ...over, t: from + ph.lower, y: target.y, yaw: target.yaw };
  const locked = { ...down, t: down.t + ph.latch };
  const up = { ...locked, t: locked.t + ph.hoist, y: over.y };
  m.keys.push(down, locked, up);
  m.latchAt = locked.t;
  m.endAt = up.t;
}

/** True in the step the spreader's twistlocks lock or let go: the load changes hands now. */
export function latchNow(w: World, crane: Unit): boolean {
  const m = crane.motion;
  if (m?.latchAt === null || m?.latchAt === undefined || w.gameTime < m.latchAt) return false;
  m.latchAt = null;
  return true;
}

/** True when the half cycle (or its swing, when it waits) is over: the hook is still. */
export function halfDone(w: World, crane: Unit, half: 'pick' | 'place'): boolean {
  const m = crane.motion;
  return m?.half === half && m.latchAt === null && w.gameTime >= m.endAt;
}

/** What the render needs of an HMC's hook (Snapshot.cranes). */
export function craneView(w: World, crane: Unit): CraneView {
  const motion: CraneMotion = crane.motion ?? {
    center: { ...crane.pos },
    heading: crane.heading,
    keys: [parkedKey(w, crane)],
    latchAt: null,
    endAt: w.gameTime,
    spreader: 40,
  };
  return { id: crane.id, motion };
}
