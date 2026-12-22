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
// container (systems/cranes.ts): closed -> lifted (on its spreader) ->
// onQuay, and back the same way. Hatch.craneId marks the cover as taken
// from the start, so no container is planned for that bay's hold or deck
// meanwhile. A crane takes the cover moves of its own zone of the ship
// first (systems/jobs.ts, crane zones); with none left there it helps in
// another zone when its way is safe (CraneSeat.mayTake).
//
// On the quay the covers lie in the cover row (GDD 4.3, sim/quays.ts),
// turned so their length lies across the row, in stacks of up to
// rules.json quay.coverStackMax: a cover goes on top of the nearest stack
// the crane reaches that has room, or, with none, in the nearest free place
// beside them. Its place is kept from the moment a crane takes it off. A
// stack is taken down from the top only: a cover with another on it stays
// on the quay until that one is back on its hold. No random numbers here.
import { angleToDir } from '../shared/geometry';
import { maxHookRadiusM, minHookRadiusM } from '../shared/craneMotion';
import { bay40Of, bay40X, hasStowage, hatchCoverM, isDeckTier } from '../shared/shipStowage';
import { GROUND_M } from '../shared/terrain/heightmap';
import type { ContainerSize, Hatch, RulesData, Ship, ShipClass, Unit, Vec2 } from '../shared/types';
import rulesJson from '../data/rules.json';
import { hmcSpecOf, travelY } from './craneWork';
import { laneLayout, quayOf, quayPoint, straightHalfM, type Quay } from './quays';
import { shipClassOf } from './systems/ships';
import { alongOf, halfLengthM, stretchOf, type Stretch } from './rail';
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

/** Where a cover lies (or will lie) on the quay: the middle of its stack, its heading, its level. */
export interface CoverSpot {
  pos: Vec2;
  heading: number;
  level: number;
}

/** A cover with a place on a quay: on it, on its way there, or kept for it. */
interface QuayCover {
  ship: Ship;
  p: number;
  along: number; // its middle, along the quay
  halfM: number; // half of its length along the quay (the cover's width)
  level: number;
}

/** The covers that have a place on a quay now. */
function quayCovers(w: World, quay: Quay): QuayCover[] {
  const out: QuayCover[] = [];
  for (const ship of w.ships) {
    if (ship.berthId !== quay.id || !ship.hatches) continue;
    const cls = shipClassOf(ship.classId);
    if (!cls) continue;
    const halfM = hatchCoverM(cls.stowage).widthM / 2;
    ship.hatches.forEach((h, p) => {
      if (!h.pos) return;
      out.push({ ship, p, along: alongOf(quay, h.pos), halfM, level: h.level ?? 0 });
    });
  }
  return out;
}

/** Two places along a quay that are the same stack. */
const SAME_STACK_M = 0.5;

/**
 * A place in the cover row of a ship's quay for the cover of 40 ft bay p,
 * which `crane` takes off standing level with the bay: on top of the
 * nearest stack of the same covers with room, else the nearest free place
 * in the row. Places are on a grid along the straight part of the quay
 * (not where the trucks turn at its ends, sim/quays.ts straightHalfM), one
 * cover width and rules.json quay.coverGapM apart; only those the crane
 * reaches with its hook at travel height. null = the row has no room it
 * reaches.
 */
export function quayCoverSpot(w: World, ship: Ship, p: number, crane: Unit): CoverSpot | null {
  const cls = shipClassOf(ship.classId);
  const quay = quayOf(w, ship.berthId);
  const hmc = hmcSpecOf(crane);
  if (!cls || !quay || !hmc) return null;
  const cover = hatchCoverM(cls.stowage);
  if (cover.lengthM > rules.quay.coverRowM) return null; // the row is too narrow for it
  const gap = rules.quay.coverGapM;
  const pitch = cover.widthM + gap;
  const half = straightHalfM(quay);
  if (2 * half < cover.widthM) return null;
  const count = Math.floor((2 * half - cover.widthM) / pitch) + 1;
  const lanes = laneLayout(quay);
  const covers = quayCovers(w, quay);
  // Where the crane stands to take the cover off, and how far its hook reaches.
  const from = alongOf(quay, craneAt(w, quay, crane, bayCenter(ship, cls, p)));
  const across = lanes.coverM - lanes.craneM;
  const hookHeight = travelY(w, quay.id) - GROUND_M;
  const reach = maxHookRadiusM(hmc.spec, hmc.outreachM, hookHeight);
  const near = minHookRadiusM(hmc.spec, hmc.outreachM);
  let best: { along: number; level: number; d: number; stack: boolean } | null = null;
  for (let k = 0; k < count; k++) {
    const along = -half + cover.widthM / 2 + k * pitch;
    const d = Math.abs(along - from);
    const r = Math.hypot(d, across);
    if (r > reach || r < near) continue;
    let level = 0;
    let free = true;
    for (const o of covers) {
      if (Math.abs(o.along - along) < SAME_STACK_M && o.halfM === cover.widthM / 2) {
        if (o.ship.classId !== ship.classId) free = false; // another size: not on top of it
        level = Math.max(level, o.level + 1);
      } else if (Math.abs(o.along - along) < o.halfM + cover.widthM / 2 + gap - 1e-6) {
        free = false; // a cover lying across this place
      }
    }
    if (!free || level >= rules.quay.coverStackMax) continue;
    const stack = level > 0;
    // A stack with room first (the covers go up), then the nearest.
    const better = !best || (stack && !best.stack) || (stack === best.stack && d < best.d - 1e-9);
    if (better) best = { along, level, d, stack };
  }
  if (!best) return null;
  return {
    pos: quayPoint(w, quay, best.along, lanes.coverM),
    heading: quay.rotation + Math.PI / 2, // its length across the row
    level: best.level,
  };
}

/**
 * True when nothing lies on the cover of 40 ft bay p on the quay (and no
 * cover is on its way onto it): it may be taken back to its hold.
 */
export function coverOnTop(w: World, ship: Ship, p: number): boolean {
  const h = ship.hatches?.[p];
  const quay = quayOf(w, ship.berthId);
  if (!h?.pos || !quay) return true;
  const along = alongOf(quay, h.pos);
  const level = h.level ?? 0;
  return quayCovers(w, quay).every(
    (o) =>
      (o.ship === ship && o.p === p) ||
      Math.abs(o.along - along) >= SAME_STACK_M ||
      o.level < level,
  );
}

/** Where an HMC works at a point: level with it on the quay, in the HMC lane. */
export function craneAt(w: World, quay: Quay, crane: Unit, at: Vec2): Vec2 {
  const room = Math.max(0, quay.lengthM / 2 - halfLengthM(crane));
  const along = Math.max(-room, Math.min(room, alongOf(quay, at)));
  return quayPoint(w, quay, along, craneLaneM(quay));
}

/** The HMC lane of a quay, from its front (inside the quay, even an old narrow one). */
export function craneLaneM(quay: Quay): number {
  return laneLayout(quay).craneM;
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
  /**
   * True when the crane may cover stretch s of its quay (sim/rail.ts
   * canClaim: idle cranes make way); helping = for work outside its zone.
   */
  mayTake(s: Stretch, helping: boolean): boolean;
  /** True when 40 ft bay p of the ship is in the crane's zone (systems/jobs.ts). */
  inZone(ship: Ship, p: number): boolean;
}

/**
 * The cover moves of the berthed ships of a quay, and which one a free
 * crane takes: one in its own zone while its zone has any, else (helping)
 * one in another zone; the nearest along the quay whose way it may take
 * (seat.mayTake), and that can be done now (a cover taken off needs a
 * place on the quay, kept for it from now on; one put back must be on top
 * of its stack). True when it took one (the crane is working from now on).
 */
export function takeHatchMove(
  w: World,
  seat: CraneSeat,
  ships: readonly Ship[],
  wanted: (ship: Ship) => { p: number; op: 'open' | 'close' }[],
): boolean {
  const { crane, quay } = seat;
  const from = alongOf(quay, crane.pos);
  const all: {
    ship: Ship;
    p: number;
    op: 'open' | 'close';
    d: number;
    mine: boolean;
    to: number;
  }[] = [];
  for (const ship of ships) {
    const cls = shipClassOf(ship.classId);
    if (!cls || !ship.hatches) continue;
    for (const { p, op } of wanted(ship)) {
      const to = seat.alongAt(bayCenter(ship, cls, p));
      all.push({ ship, p, op, d: Math.abs(to - from), mine: seat.inZone(ship, p), to });
    }
  }
  const own = all.some((o) => o.mine);
  const options = all.filter(
    (o) => (o.mine || !own) && seat.mayTake(stretchOf(crane, from, o.to), !o.mine),
  );
  options.sort((a, b) => a.d - b.d);
  for (const { ship, p, op } of options) {
    const h = ship.hatches![p]!;
    if (op === 'close' && !coverOnTop(w, ship, p)) continue;
    const spot =
      op === 'open'
        ? quayCoverSpot(w, ship, p, crane)
        : h.pos && { pos: h.pos, heading: h.heading ?? 0, level: h.level ?? 0 };
    if (!spot) continue; // no room on the quay it reaches
    // A new object, its fields in the order of the type (a save loads back to the same JSON).
    ship.hatches![p] = {
      state: h.state,
      craneId: crane.id,
      move: op,
      pos: spot.pos,
      heading: spot.heading,
      level: spot.level,
    };
    crane.state = 'working';
    return true;
  }
  return false;
}

/** The cover is down at the end of a move: on the quay (open) or on its hold (close). */
export function coverDown(h: Hatch): void {
  if (h.move === 'open') {
    h.state = 'onQuay';
  } else {
    h.state = 'closed';
    delete h.pos;
    delete h.heading;
    delete h.level;
  }
  delete h.craneId;
  delete h.move;
}

/**
 * A cover whose crane is gone (sold, or a save from before): the move is
 * ended at once, so no cover hangs in the air. One not lifted yet stays
 * where it is; one on the spreader goes where it was going.
 */
export function finishOrphanMove(ship: Ship, p: number): void {
  const h = ship.hatches![p]!;
  if (h.state === 'lifted') {
    coverDown(h);
    return;
  }
  if (h.state === 'closed') {
    delete h.pos;
    delete h.heading;
    delete h.level;
  }
  delete h.craneId;
  delete h.move;
}
