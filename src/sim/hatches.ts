// Hatch covers of the ships at the quay (GDD 7.1.6, docs/architecture.md
// "Model 3D prosedural" 7, Task 34).
//
// Every 40 ft bay of a ship has a hold under a hatch cover, and deck
// stacks on top of the cover (shared/shipStowage.ts). A ship comes with
// all its covers closed. The order of the work per bay, as in real ports:
// - Discharge: the deck containers on the cover first; then an HMC lifts
//   the cover off and puts it on the quay beside the ship; then the hold
//   containers, top tier first.
// - Load: the hold containers first, bottom tier first; then the cover
//   goes back on; then the deck containers on top of it.
// - A bay with nothing to take out of or put in its hold keeps its cover
//   closed. A ship leaves only with every cover closed (cargo.ts shipsAtWork).
//
// Which part of the exports goes in the hold: the class's stowage
// deckShare. While the hold part of a ship's exports is not reached yet
// (holdQuotaReached), loads go in the holds, in bays already open first;
// after that on deck. So a cover stays open while more exports will go in
// its hold, and closes once none will.
//
// A cover move is crane work without a container: the crane takes it when
// free (startHatchMoves, before it takes containers), moves along the quay
// to the bay, and lifts the cover in two halves of its cycle, like a
// container: closed -> lifted (on its spreader) -> onQuay, and back the
// same way. Hatch.craneId marks the cover as taken from the start, so no
// container is planned for that bay's hold or deck meanwhile. No random
// numbers here.
import { angleToDir } from '../shared/geometry';
import { bay40Of, bay40X, hasStowage, hatchCoverM, isDeckTier } from '../shared/shipStowage';
import type { ContainerSize, Hatch, RulesData, Ship, ShipClass, Unit, Vec2 } from '../shared/types';
import rulesJson from '../data/rules.json';
import { addCraneTime } from './kpi';
import { quayFrame, quayOf, type Quay } from './quays';
import { shipClassOf } from './systems/ships';
import { alongOf, freeUnit, liftS, moveToward, speedMs, stretchClear, stretchOf } from './rail';
import type { World } from './world';

const rules: RulesData = rulesJson;

/** The covers of a new ship of this class: all closed (none for a class without holds). */
export function newHatches(cls: ShipClass): Hatch[] | undefined {
  if (!hasStowage(cls.stowage)) return undefined;
  return Array.from({ length: cls.stowage.bays40 }, () => ({ state: 'closed' as const }));
}

/** What is in and on each 40 ft bay of a ship, and what is on its way there. */
export interface BayLoads {
  deck: number[]; // containers on deck (on the cover), per 40 ft bay
  holdImports: number[]; // import containers in the hold, still to come off
  toDeck: number[]; // load jobs planned for the deck, not on board yet
  toHold: number[]; // load jobs planned for the hold, not on board yet
}

/** Counts the containers of a ship per 40 ft bay (BayLoads). */
export function bayLoads(w: World, ship: Ship, cls: ShipClass): BayLoads {
  const n = cls.stowage.bays40;
  const zero = () => new Array<number>(n).fill(0);
  const out: BayLoads = { deck: zero(), holdImports: zero(), toDeck: zero(), toHold: zero() };
  for (const c of w.containers.values()) {
    if (c.loc.at !== 'ship' || c.loc.shipId !== ship.id) continue;
    const p = bay40Of(c.loc.bay);
    if (p >= n) continue;
    if (isDeckTier(cls.stowage, c.loc.tier)) out.deck[p]! += 1;
    else if (c.flow === 'import') out.holdImports[p]! += 1;
  }
  for (const j of w.jobs) {
    if (j.kind !== 'load' || j.shipId !== ship.id || !j.toShip) continue;
    const c = w.containers.get(j.containerId);
    if (!c || c.loc.at === 'ship') continue;
    const p = bay40Of(j.toShip.bay);
    if (p >= n) continue;
    if (j.toShip.deck) out.toDeck[p]! += 1;
    else out.toHold[p]! += 1;
  }
  return out;
}

/** The ship's exports still to load: those without a place on board yet, and the hold quota. */
export interface ExportPlan {
  /** Sizes of the exports with no place on board yet (still to come in, or waiting in the yard). */
  unplaced: Set<ContainerSize>;
  /** The hold already has (or will have) its part of the exports: the rest go on deck. */
  holdQuotaReached: boolean;
}

/** The export plan of a ship (ExportPlan). */
export function exportPlan(w: World, ship: Ship, cls: ShipClass): ExportPlan {
  const teu = (size: ContainerSize) => size / 20;
  let total = 0;
  let inHold = 0;
  const unplaced = new Set<ContainerSize>();
  const counted = new Set<number>();
  for (const c of w.containers.values()) {
    if (c.flow !== 'export' || c.loc.at !== 'ship' || c.loc.shipId !== ship.id) continue;
    counted.add(c.id);
    total += teu(c.size);
    if (!isDeckTier(cls.stowage, c.loc.tier)) inHold += teu(c.size);
  }
  for (const j of w.jobs) {
    if (j.shipId !== ship.id || (j.kind !== 'load' && j.kind !== 'receive')) continue;
    const c = w.containers.get(j.containerId);
    if (!c || counted.has(c.id)) continue;
    counted.add(c.id);
    total += teu(c.size);
    if (j.kind === 'load' && j.toShip) {
      if (!j.toShip.deck) inHold += teu(c.size);
    } else {
      unplaced.add(c.size);
    }
  }
  const quota = Math.round((1 - cls.stowage.deckShare) * total);
  return { unplaced, holdQuotaReached: inHold >= quota };
}

/** True when the hold under this cover takes work now: the cover is on the quay, and no crane is taking it. */
export function holdOpen(h: Hatch | undefined): boolean {
  return h?.state === 'onQuay' && h.craneId === undefined;
}

/** True when the deck on this cover takes work now: the cover is on its hold, and no crane is taking it. */
export function deckOpen(h: Hatch | undefined): boolean {
  return h?.state === 'closed' && h.craneId === undefined;
}

/**
 * A cover move a ship needs now: open (lift the cover to the quay) or
 * close (put it back), for 40 ft bay p. holdRoom(p) tells whether the hold
 * of bay p takes one more container of one of the unplaced sizes.
 */
export function hatchMoveWanted(
  h: Hatch,
  p: number,
  loads: BayLoads,
  plan: ExportPlan,
  holdRoom: (p: number, sizes: Set<ContainerSize>) => boolean,
): 'open' | 'close' | null {
  if (h.craneId !== undefined) return null;
  if (h.state === 'closed') {
    const deckClear = loads.deck[p] === 0 && loads.toDeck[p] === 0;
    const holdWork = loads.holdImports[p]! > 0 || loads.toHold[p]! > 0;
    return deckClear && holdWork ? 'open' : null;
  }
  if (h.state === 'onQuay') {
    if (loads.holdImports[p]! > 0 || loads.toHold[p]! > 0) return null;
    const moreForHold =
      plan.unplaced.size > 0 && !plan.holdQuotaReached && holdRoom(p, plan.unplaced);
    return moreForHold ? null : 'close';
  }
  return null;
}

/** Where on the ground the middle of 40 ft bay p of a ship is (on its center line). */
export function bayCenter(ship: Ship, cls: ShipClass, p: number): Vec2 {
  const d = angleToDir(ship.heading);
  const k = bay40X(cls, p);
  return { x: ship.pos.x + d.x * k, z: ship.pos.z + d.z * k };
}

/** Direction from the quay out to sea, across its front. */
function quayOut(w: World, quay: Quay): Vec2 {
  return w.map ? quayFrame(quay, w.map).out : angleToDir(quay.rotation + Math.PI / 2);
}

/**
 * Where the cover of 40 ft bay p is put down on the quay: level with its
 * bay, just inside the quay front (rules.json ships.hatchQuayGapM), turned
 * like the ship. A cover is shorter than a bay's pitch, so the covers of
 * neighbouring bays never lie on each other.
 */
export function hatchQuaySpot(
  w: World,
  ship: Ship,
  cls: ShipClass,
  p: number,
): { pos: Vec2; heading: number } {
  const c = bayCenter(ship, cls, p);
  const quay = quayOf(w, ship.berthId);
  const out = quay ? quayOut(w, quay) : angleToDir(ship.heading + Math.PI / 2);
  const back =
    cls.beamM / 2 +
    rules.ships.berthGapM +
    hatchCoverM(cls.stowage).widthM / 2 +
    rules.ships.hatchQuayGapM;
  return { pos: { x: c.x - out.x * back, z: c.z - out.z * back }, heading: ship.heading };
}

/** The cover a crane is moving, if any, with its ship and bay. */
export function hatchOfCrane(
  w: World,
  crane: Unit,
): { ship: Ship; p: number; hatch: Hatch } | null {
  for (const ship of w.ships) {
    const hs = ship.hatches;
    if (!hs) continue;
    for (let p = 0; p < hs.length; p++) {
      if (hs[p]!.craneId === crane.id) return { ship, p, hatch: hs[p]! };
    }
  }
  return null;
}

/** True when a ship still has a cover off its hold, or one being moved. */
export function hatchesBusy(ship: Ship): boolean {
  return (ship.hatches ?? []).some((h) => h.state !== 'closed' || h.craneId !== undefined);
}

/** Free cranes (as the job queue finds them) and what they need to place themselves. */
export interface CraneSeat {
  crane: Unit;
  quay: Quay;
  /** Where the crane stands to work at a point on the ground, along its quay. */
  alongAt(p: Vec2): number;
  /** The stretches the quay's other cranes cover. */
  others: { lo: number; hi: number }[];
}

/**
 * The cover moves of the berthed ships of a quay, and which one a free
 * crane takes: the nearest along the quay whose way is clear of the other
 * cranes. True when it took one (the crane is working from now on).
 */
export function takeHatchMove(
  seat: CraneSeat,
  ships: readonly Ship[],
  wanted: (ship: Ship) => { p: number; op: 'open' | 'close' }[],
): boolean {
  const { crane, quay } = seat;
  const from = alongOf(quay, crane.pos);
  let best: { hatch: Hatch; d: number } | null = null;
  for (const ship of ships) {
    const cls = shipClassOf(ship.classId);
    if (!cls || !ship.hatches) continue;
    for (const { p } of wanted(ship)) {
      const to = seat.alongAt(bayCenter(ship, cls, p));
      const d = Math.abs(to - from);
      if (best && d >= best.d) continue;
      if (!stretchClear(stretchOf(crane, from, to), seat.others, rules.jobs.unitGapM)) continue;
      best = { hatch: ship.hatches[p]!, d };
    }
  }
  if (!best) return false;
  best.hatch.craneId = crane.id;
  crane.state = 'working';
  return true;
}

/**
 * One step of a cover move by its crane: along the quay to the bay, then
 * the two halves of the lift. `goal` = where the crane stands for the bay.
 * When the wind stops the cranes, only a lift under way and a cover on the
 * spreader go on (it is put down); nothing new starts.
 */
export function hatchStep(
  w: World,
  ship: Ship,
  cls: ShipClass,
  p: number,
  crane: Unit,
  goal: Vec2,
  dt: number,
  stopped: boolean,
): void {
  const h = ship.hatches![p]!;
  if (stopped && h.liftUntil === undefined && h.state !== 'lifted') return;
  addCraneTime(w, ship.id, crane.id, dt);
  if (!moveToward(crane, goal, speedMs(crane) * dt)) return;
  if (h.liftUntil === undefined) {
    h.liftUntil = w.gameTime + liftS(crane);
    w.events.push({ type: 'craneMove', unitId: crane.id });
    return;
  }
  if (w.gameTime < h.liftUntil) return;
  delete h.liftUntil;
  finishHalf(w, ship, cls, p, h);
  if (h.craneId === undefined) freeUnit(crane);
}

/**
 * The end of one half of a cover lift. A cover lifted off the quay keeps
 * its place there (pos) until it is on its hold again; one lifted off the
 * hold has none yet: that is how a lifted cover knows where it goes.
 */
function finishHalf(w: World, ship: Ship, cls: ShipClass, p: number, h: Hatch): void {
  if (h.state === 'closed' || h.state === 'onQuay') {
    h.state = 'lifted';
    return;
  }
  if (h.pos) {
    // Back on its hold.
    h.state = 'closed';
    delete h.pos;
    delete h.heading;
  } else {
    const spot = hatchQuaySpot(w, ship, cls, p);
    h.state = 'onQuay';
    h.pos = spot.pos;
    h.heading = spot.heading;
  }
  delete h.craneId;
}

/**
 * A cover whose crane is gone (sold, or a save from before): the move is
 * finished at once, so no cover hangs in the air.
 */
export function finishOrphanMove(w: World, ship: Ship, cls: ShipClass, p: number): void {
  const h = ship.hatches![p]!;
  delete h.liftUntil;
  if (h.state === 'lifted') finishHalf(w, ship, cls, p, h);
  delete h.craneId;
}
