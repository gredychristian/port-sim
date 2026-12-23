// System: harbour mobile cranes (HMC) at work (GDD 3.5 and 3.7, Tasks 18,
// 19, 34, and 35).
//
// An HMC posted to a quay stands in the quay's HMC lane (GDD 4.3,
// sim/quays.ts) and unloads the ships berthed there. The job queue
// (systems/jobs.ts) gives it a container on top of a stack on board,
// together with a terminal truck. Then the crane:
// 1. moves along the quay (straight, in its lane, at specs.maxSpeedKmh)
//    until it is level with the container's bay;
// 2. picks the container up: it swings the hook over it, lowers it onto
//    the container (into the hold, down to its tier, when it is there),
//    locks on (the container is on the spreader from now on), and hoists
//    it up (liftS, half a cycle, sim/rail.ts and sim/craneWork.ts);
// 3. puts it on the truck: it swings over the truck lane beside it and
//    waits there until the truck stands under it, lowers the container
//    onto the truck's chassis, lets go (the truck drives to the yard), and
//    hoists the empty spreader up again (the other half).
//
// Loading (Task 19): the job queue gives each crane a few loads at a
// time (rules.json jobs.loadsPerCrane, counted per truck), each with its place on board
// (toShip) and a terminal truck that fetches the container from the yard.
// A free crane takes the first of its jobs whose truck stands under the
// crane (lowest job id); with none there yet, it moves to the bay of its
// first job and waits. Then it picks the container off the truck (the
// truck is free once the hook is up), swings over its place on board (and
// waits there while the place does not take it yet), and puts it on top
// of its stack.
//
// Hatch covers (Task 34, sim/hatches.ts): a free crane first takes a cover
// move its ships need (the job queue hands them out before containers),
// with the same two halves: off its hold onto the quay's cover row, or
// back. A load is put on board only when its hold is open or its deck's
// cover is on. The time spent on covers counts as crane work (KPI), the
// cover moves are not container moves.
//
// The crane is free again once its hook is up after the last half. Each
// move and the time a crane works for a ship count toward the KPI
// (sim/kpi.ts). Cranes on one quay keep their distance and never pass each
// other (sim/rail.ts). An idle crane makes way: it moves along the quay
// out of what the busy cranes cover (makeWay), and a crane moves only as
// far as the cranes beside it allow (moveOnQuay). No random numbers here.
//
// Wind over the safe limit (systems/weather.ts, rules.json weather
// craneMaxWindMs): a crane finishes the motion under way and puts down a
// load it holds, but starts nothing else and does not move along the quay
// until the wind drops. That time is not counted as crane work (KPI).
//
// Runs after the job queue, before the vehicles drive (docs/architecture.md section 6).
import { angleToDir } from '../../shared/geometry';
import { QUAY_TOP_Y } from '../../shared/levels';
import type {
  Container,
  ContainerSize,
  Job,
  RulesData,
  Ship,
  ShipClass,
  Unit,
  Vec2,
} from '../../shared/types';
import { bay40Of, slotX } from '../../shared/shipStowage';
import { moveContainer, topTierOf } from '../cargo';
import {
  continueHalf,
  coverOnHoldTarget,
  coverOnQuayTarget,
  halfDone,
  hookBusy,
  latchNow,
  shipPickTarget,
  shipPlaceTarget,
  startHalf,
  truckTarget,
  type HookTarget,
} from '../craneWork';
import { equipmentItem } from '../equipment';
import {
  bayCenter,
  coverDown,
  craneAt,
  deckOpen,
  finishOrphanMove,
  hatchOfCrane,
  holdOpen,
} from '../hatches';
import { addCraneTime, countMove } from '../kpi';
import { laneLayout, quayPoint, straightHalfM } from '../quays';
import { earnStevedoring } from './economy';
import {
  alongOf,
  atAlong,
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
import rulesJson from '../../data/rules.json';
import type { World } from '../world';
import { isDown } from './maintenance';
import { shipClassOf } from './ships';
import { quayOf, type Quay } from './tugs';
import { cranesStopped } from './weather';

const rules: RulesData = rulesJson;

export function isCrane(u: Unit): boolean {
  return equipmentItem(u.equipmentId)?.kind === 'hmc';
}

/**
 * HMCs posted to a quay that have arrived there (working or not, broken or
 * being serviced too: they still stand on the quay, and the others cannot pass them).
 */
export function cranesOn(w: World, quayId: number): Unit[] {
  return w.units.filter(
    (u) =>
      isCrane(u) &&
      u.post?.at === 'quay' &&
      u.post.quayId === quayId &&
      (u.state === 'idle' || u.state === 'working' || isDown(u)),
  );
}

/** A bay of a ship on the ground (the ship's middle across), for a container of this size. */
export function shipBayPoint(
  w: World,
  shipId: number | undefined,
  bay: number,
  size: ContainerSize,
): Vec2 | null {
  const ship = w.ships.find((s) => s.id === shipId);
  const cls = ship && shipClassOf(ship.classId);
  if (!ship || !cls) return null;
  const d = angleToDir(ship.heading);
  const k = slotX(cls, bay, size);
  return { x: ship.pos.x + d.x * k, z: ship.pos.z + d.z * k };
}

/** Where a container on board a berthed ship is, on the ground (its bay, the ship's middle across). */
export function bayPoint(w: World, c: Container): Vec2 | null {
  if (c.loc.at !== 'ship') return null;
  return shipBayPoint(w, c.loc.shipId, c.loc.bay, c.size);
}

/** Where a load job's container goes on board, on the ground. */
function loadPoint(w: World, job: Job): Vec2 | null {
  const c = w.containers.get(job.containerId);
  if (!c || !job.toShip) return null;
  return shipBayPoint(w, job.shipId, job.toShip.bay, c.size);
}

/** Where a crane stands to work at a point: level with it on the quay, in the HMC lane. */
export function cranePoint(w: World, quay: Quay, crane: Unit, at: Vec2): Vec2 {
  return craneAt(w, quay, crane, at);
}

/** Where the crane of a job goes: level with the container's bay; null = nowhere (no ship). */
export function craneGoal(w: World, crane: Unit, job: Job): Vec2 | null {
  const quay = crane.post?.at === 'quay' ? quayOf(w, crane.post.quayId) : undefined;
  const c = w.containers.get(job.containerId);
  if (!quay || !c) return null;
  if (job.kind === 'load') {
    // Level with its place on board; it stays there while it lifts.
    const p = loadPoint(w, job);
    return p ? cranePoint(w, quay, crane, p) : null;
  }
  if (c.loc.at === 'ship') {
    const p = bayPoint(w, c);
    return p ? cranePoint(w, quay, crane, p) : null;
  }
  return { ...crane.pos }; // holding it: it stays
}

/** Where a crane moving a hatch cover stands: level with the cover's bay. */
function hatchGoal(w: World, crane: Unit): Vec2 | null {
  const quay = crane.post?.at === 'quay' ? quayOf(w, crane.post.quayId) : undefined;
  const move = hatchOfCrane(w, crane);
  const cls = move && shipClassOf(move.ship.classId);
  if (!quay || !move || !cls) return null;
  return cranePoint(w, quay, crane, bayCenter(move.ship, cls, move.p));
}

/**
 * True when the place on board of a load job takes the container now: its
 * hold with the cover off, or its deck with the cover on (sim/hatches.ts).
 */
export function loadPlaceOpen(w: World, job: Job): boolean {
  if (!job.toShip) return false;
  const ship = w.ships.find((s) => s.id === job.shipId);
  if (!ship?.hatches) return true; // no holds: nothing to open
  const h = ship.hatches[bay40Of(job.toShip.bay)];
  return job.toShip.deck ? deckOpen(h) : holdOpen(h);
}

/** The load jobs given to a crane that it has not finished, in id order. */
export function loadsOf(w: World, crane: Unit): Job[] {
  return w.jobs.filter((j) => j.kind === 'load' && j.craneId === crane.id);
}

/**
 * The loads a crane has under way, counted per truck (rules.json
 * jobs.loadsPerCrane): the trucks bringing its loads. Two 20 ft on one
 * truck are one load; one the crane already took off its truck no longer counts.
 */
export function loadTrucksOf(w: World, crane: Unit): number {
  const trucks = new Set<number>();
  for (const j of loadsOf(w, crane)) if (j.truckId !== undefined) trucks.add(j.truckId);
  return trucks.size;
}

/**
 * A discharge kept for a crane that it has not started: the second 20 ft
 * for the truck under it (systems/jobs.ts startDischarges). The crane
 * takes it as soon as it is free, before any other work.
 */
export function keptDischarge(w: World, crane: Unit): Job | undefined {
  return w.jobs.find(
    (j) =>
      j.kind === 'discharge' &&
      j.stage === 'quay' &&
      j.craneId === crane.id &&
      j.id !== crane.jobId,
  );
}

/**
 * What a crane of a quay covers now: where it stands, where its job takes
 * it, and the bays of the load jobs it has been given.
 */
export function craneStretch(w: World, quay: Quay, crane: Unit): Stretch {
  const at = [alongOf(quay, crane.pos)];
  const job = crane.jobId !== undefined ? w.jobs.find((j) => j.id === crane.jobId) : undefined;
  const goal = job ? craneGoal(w, crane, job) : hatchGoal(w, crane);
  if (goal) at.push(alongOf(quay, goal));
  for (const j of loadsOf(w, crane)) {
    const p = loadPoint(w, j);
    if (p) at.push(alongOf(quay, cranePoint(w, quay, crane, p)));
  }
  const kept = keptDischarge(w, crane);
  const c = kept && w.containers.get(kept.containerId);
  const p = c ? bayPoint(w, c) : null;
  if (p) at.push(alongOf(quay, cranePoint(w, quay, crane, p)));
  return stretchOf(crane, Math.min(...at), Math.max(...at));
}

/**
 * True for a crane with nothing to do now: no job, no load given to it, no
 * discharge kept for it, no cover, its hook still. Such a crane makes way
 * for the others (sim/rail.ts).
 */
export function craneIdle(w: World, crane: Unit): boolean {
  return (
    crane.state === 'idle' &&
    crane.jobId === undefined &&
    !hookBusy(w, crane) &&
    !keptDischarge(w, crane) &&
    loadsOf(w, crane).length === 0 &&
    !hatchOfCrane(w, crane)
  );
}

/**
 * One crane of a quay as the rail rules see it: a broken or serviced crane
 * covers its body, a busy one its craneStretch, an idle one nothing (it
 * makes way), unless `fixed` says it stays (then its body). Without
 * claims every crane is only its body (for railLimits).
 */
export function craneOnRail(
  w: World,
  quay: Quay,
  u: Unit,
  claims = true,
  fixed?: (u: Unit) => boolean,
): RailMachine {
  const at = alongOf(quay, u.pos);
  const half = halfLengthM(u);
  const room = Math.max(0, quay.lengthM / 2 - half);
  let claim: Stretch | null = null;
  if (claims) {
    if (isDown(u) || (fixed?.(u) && craneIdle(w, u))) claim = stretchOf(u, at, at);
    else if (!craneIdle(w, u)) claim = craneStretch(w, quay, u);
  }
  return { id: u.id, at, half, room, claim };
}

/** The other cranes of a quay on the rail (craneOnRail). */
export function quayRail(
  w: World,
  quay: Quay,
  me: Unit | null,
  claims = true,
  fixed?: (u: Unit) => boolean,
): RailMachine[] {
  return cranesOn(w, quay.id)
    .filter((u) => u !== me)
    .map((u) => craneOnRail(w, quay, u, claims, fixed));
}

/**
 * Moves a crane up to distM toward goal along its quay, but only as far as
 * the cranes beside it allow (sim/rail.ts railLimits). True once it is there.
 */
function moveOnQuay(w: World, crane: Unit, goal: Vec2, distM: number): boolean {
  const quay = crane.post?.at === 'quay' ? quayOf(w, crane.post.quayId) : undefined;
  if (!quay) return moveToward(crane, goal, distM);
  const me = craneOnRail(w, quay, crane, false);
  const lim = railLimits(me, quayRail(w, quay, crane, false), rules.jobs.unitGapM);
  const want = alongOf(quay, goal);
  const along = Math.max(lim.lo, Math.min(lim.hi, want));
  if (along === want) return moveToward(crane, goal, distM);
  moveToward(crane, atAlong(quay, goal, along), distM);
  return false;
}

/**
 * Idle cranes make way: each moves along its quay toward where it is clear
 * of what the busy cranes cover and of the other idle ones (sim/rail.ts
 * railTargets). Not in wind over the cranes' limit (nothing moves then).
 */
function makeWay(w: World, dt: number): void {
  for (const s of w.structures) {
    if (s.type !== 'quay') continue;
    const list = cranesOn(w, s.id);
    if (list.length < 2) continue;
    const quay = s as Quay;
    const targets = railTargets(
      list.map((u) => craneOnRail(w, quay, u)),
      rules.jobs.unitGapM,
    );
    for (const u of list) {
      const t = targets.get(u.id);
      if (t === undefined || Math.abs(t - alongOf(quay, u.pos)) < 1e-6) continue;
      moveOnQuay(w, u, atAlong(quay, u.pos, t), speedMs(u) * dt);
    }
  }
}

/**
 * Where a truck stands under a crane: in the truck lane of the quay, level
 * with the crane, kept inside the quay. Heading = the quay's. `at` = where
 * the crane stands (or will stand) to serve it.
 */
export function truckSpotAt(
  w: World,
  quay: Quay,
  crane: Unit,
  truck: Unit,
  at: Vec2 = crane.pos,
): Vec2 {
  const t = equipmentItem(truck.equipmentId)?.footprint ?? { lengthM: 0, widthM: 0 };
  // On the straight part of the truck lane (sim/quayTraffic.ts), not in a turn.
  const roomA = Math.max(0, straightHalfM(quay) - t.lengthM / 2);
  const along = Math.max(-roomA, Math.min(roomA, alongOf(quay, at)));
  return quayPoint(w, quay, along, laneLayout(quay).truckM);
}

/** Where the truck of a discharge job stands at the quay: under the crane at the container's bay. */
export function dischargeTruckSpot(w: World, quay: Quay, crane: Unit, truck: Unit, job: Job): Vec2 {
  const c = w.containers.get(job.containerId);
  const p = c?.loc.at === 'ship' ? bayPoint(w, c) : null;
  return truckSpotAt(w, quay, crane, truck, p ? cranePoint(w, quay, crane, p) : crane.pos);
}

/** Where the truck of a load job stands at the quay: under the crane at its place on board. */
export function loadTruckSpot(w: World, quay: Quay, crane: Unit, truck: Unit, job: Job): Vec2 {
  const p = loadPoint(w, job);
  return truckSpotAt(w, quay, crane, truck, p ? cranePoint(w, quay, crane, p) : crane.pos);
}

/**
 * Free cranes take the discharge kept for them (the second 20 ft for the
 * truck under them). Free cranes with load jobs: each takes the first
 * whose truck stands under it, or, with none there yet, moves to the bay
 * of its first one.
 */
function takeLoads(w: World, dt: number): void {
  for (const crane of w.units) {
    if (!isCrane(crane) || crane.state !== 'idle' || crane.jobId !== undefined) continue;
    const kept = keptDischarge(w, crane);
    if (kept) {
      takeUnit(crane, kept);
      continue;
    }
    const loads = loadsOf(w, crane);
    if (loads.length === 0) continue;
    // Its place on board must take it now: else the crane stays free for the cover.
    const ready = loads.find((j) => j.stage === 'quay' && j.truckParked && loadPlaceOpen(w, j));
    if (ready) {
      takeUnit(crane, ready);
      continue;
    }
    const goal = craneGoal(w, crane, loads[0]!);
    if (goal) moveOnQuay(w, crane, goal, speedMs(crane) * dt);
  }
}

/** One step of the crane system. */
export function cranes(w: World, dt: number): void {
  const stopped = cranesStopped(w);
  const counted = new Set<number>(); // cranes whose work time this step is counted
  const work = (shipId: number | undefined, crane: Unit) => {
    if (counted.has(crane.id)) return;
    counted.add(crane.id);
    addCraneTime(w, shipId, crane.id, dt);
  };
  if (!stopped) makeWay(w, dt);
  hatchMoves(w, dt, stopped, work);
  if (!stopped) takeLoads(w, dt);
  let done: Job[] | null = null;
  for (const job of w.jobs) {
    if (job.stage !== 'quay' || job.craneId === undefined) continue;
    const crane = w.units.find((u) => u.id === job.craneId);
    const c = w.containers.get(job.containerId);
    if (!crane || !c) continue;
    if (crane.jobId !== job.id) continue; // a load waiting for its turn
    const holding = c.loc.at === 'unit' && c.loc.unitId === crane.id;
    if (stopped && !holding && !hookBusy(w, crane)) continue; // stands still in the wind
    work(job.shipId, crane);
    if (job.kind === 'load') {
      if (loadStep(w, job, crane, c, dt)) (done ??= []).push(job);
    } else {
      dischargeStep(w, job, crane, c, dt);
    }
  }
  if (done) {
    const gone = done;
    w.jobs = w.jobs.filter((j) => !gone.includes(j));
  }
  // A crane whose load is down works until its hook is up again; then it is free.
  for (const crane of w.units) {
    if (!isCrane(crane) || crane.state !== 'working' || crane.jobId !== undefined) continue;
    if (hatchOfCrane(w, crane)) continue;
    if (hookBusy(w, crane)) work(crane.motion?.shipId, crane);
    else freeUnit(crane);
  }
}

/**
 * Moves the crane to its spot for a job (only while its hook is still, and
 * only as far as the cranes beside it allow). True once it stands there.
 */
function goTo(w: World, crane: Unit, goal: Vec2 | null, dt: number): boolean {
  return goal !== null && moveOnQuay(w, crane, goal, speedMs(crane) * dt);
}

/**
 * One step of a discharge at the crane: down onto the container on board,
 * up with it, over the truck lane, down onto the truck once it stands
 * there, and up again.
 */
function dischargeStep(w: World, job: Job, crane: Unit, c: Container, dt: number): void {
  const quay = crane.post?.at === 'quay' ? quayOf(w, crane.post.quayId) : undefined;
  const truck = w.units.find((u) => u.id === job.truckId);
  if (latchNow(w, crane)) {
    if (c.loc.at === 'ship') {
      moveContainer(w, c, { at: 'unit', unitId: crane.id }); // on the spreader
    } else if (truck) {
      // On the truck, in its half of the chassis if it carries two 20 ft.
      const slot = job.truckSlot;
      moveContainer(
        w,
        c,
        slot ? { at: 'unit', unitId: truck.id, slot } : { at: 'unit', unitId: truck.id },
      );
      countMove(w, job.shipId, crane.id, 'discharge');
      earnStevedoring(w, c);
      delete job.craneId;
      delete job.truckParked;
      delete crane.jobId; // working until its hook is up
      job.stage = 'toYard';
      return;
    }
  }
  if (hookBusy(w, crane)) return;
  const ship = w.ships.find((s) => s.id === job.shipId);
  if (c.loc.at === 'ship') {
    if (!ship || !goTo(w, crane, craneGoal(w, crane, job), dt)) return;
    const target = shipPickTarget(w, ship, c);
    if (target) startHalf(w, crane, 'pick', target, opts(job, c.size));
    return;
  }
  if (c.loc.at !== 'unit' || c.loc.unitId !== crane.id || !truck || !quay) return;
  // Over the truck where it stands, or (still coming) where it will stand.
  const target = job.truckParked
    ? truckTarget(truck, truck.pos, truck.heading, c, job.truckSlot, QUAY_TOP_Y)
    : truckTarget(
        truck,
        dischargeTruckSpot(w, quay, crane, truck, job),
        quay.rotation,
        c,
        job.truckSlot,
        QUAY_TOP_Y,
      );
  placeHalf(w, crane, target, job.truckParked === true, opts(job, c.size));
}

/**
 * The put-down half of a load the crane holds: swing over the target
 * (and wait there while `ready` is false), then down, let go, and up.
 */
function placeHalf(
  w: World,
  crane: Unit,
  target: HookTarget,
  ready: boolean,
  o: ReturnType<typeof opts>,
): void {
  const m = crane.motion;
  if (m?.half === 'place' && m.waiting) {
    if (ready) continueHalf(w, crane, target);
    return;
  }
  // The pick half is over (or a save from before had none): swing over the spot.
  if (m?.half !== 'place') startHalf(w, crane, 'place', target, { ...o, wait: !ready });
}

/** The options of a half cycle for a job's container. */
function opts(job: Job, size: ContainerSize) {
  return { wait: false, shipId: job.shipId, spreader: size };
}

/**
 * One step of a load at the crane, which stands at its place: off the
 * truck (the truck is free once the hook is up), then on board. True when
 * it is on board.
 */
function loadStep(w: World, job: Job, crane: Unit, c: Container, dt: number): boolean {
  const ship = w.ships.find((s) => s.id === job.shipId);
  const truck = w.units.find((u) => u.id === job.truckId);
  const holding = c.loc.at === 'unit' && c.loc.unitId === crane.id;
  if (latchNow(w, crane)) {
    if (!holding && truck && c.loc.at === 'unit' && c.loc.unitId === truck.id) {
      moveContainer(w, c, { at: 'unit', unitId: crane.id }); // on the spreader
    } else if (holding && ship && job.toShip) {
      const { bay, row } = job.toShip;
      const tier = topTierOf(w, ship, job.toShip);
      moveContainer(w, c, { at: 'ship', shipId: ship.id, bay, row, tier });
      countMove(w, job.shipId, crane.id, 'load');
      earnStevedoring(w, c);
      delete crane.jobId; // working until its hook is up
      return true;
    }
  }
  if (hookBusy(w, crane)) return false;
  if (truck && c.loc.at === 'unit' && c.loc.unitId === truck.id) {
    if (!goTo(w, crane, craneGoal(w, crane, job), dt)) return false;
    const target = truckTarget(truck, truck.pos, truck.heading, c, job.truckSlot, QUAY_TOP_Y);
    startHalf(w, crane, 'pick', target, opts(job, c.size));
    return false;
  }
  if (!holding || !ship || !job.toShip) return false;
  // The hook is up with it: off the truck's load (free again once it is empty).
  if (truck) releaseTruck(truck, job);
  const target = shipPlaceTarget(w, ship, c, job.toShip);
  if (target) placeHalf(w, crane, target, loadPlaceOpen(w, job), opts(job, c.size));
  return false;
}

/** One step of each hatch cover move under way (sim/hatches.ts). */
function hatchMoves(
  w: World,
  dt: number,
  stopped: boolean,
  work: (shipId: number | undefined, crane: Unit) => void,
): void {
  for (const ship of w.ships) {
    const hs = ship.hatches;
    if (!hs) continue;
    const cls = shipClassOf(ship.classId);
    for (let p = 0; p < hs.length; p++) {
      const craneId = hs[p]!.craneId;
      if (craneId === undefined || !cls) continue;
      const crane = w.units.find((u) => u.id === craneId);
      const goal = crane && hatchGoal(w, crane);
      if (!crane || !goal) {
        finishOrphanMove(ship, p);
        if (crane?.state === 'working' && crane.jobId === undefined && !hookBusy(w, crane)) {
          freeUnit(crane);
        }
        continue;
      }
      const h = hs[p]!;
      if (stopped && h.state !== 'lifted' && !hookBusy(w, crane)) continue; // still in the wind
      work(ship.id, crane);
      coverStep(w, ship, cls, p, crane, goal, dt);
    }
  }
}

/**
 * One step of a cover move by its crane: along the quay to the bay, then
 * the two halves: off its hold (or the quay), and onto the quay (or its
 * hold). `goal` = where the crane stands for the bay.
 */
function coverStep(
  w: World,
  ship: Ship,
  cls: ShipClass,
  p: number,
  crane: Unit,
  goal: Vec2,
  dt: number,
): void {
  const h = ship.hatches![p]!;
  if (latchNow(w, crane)) {
    if (h.state !== 'lifted') {
      h.state = 'lifted'; // on the spreader
    } else {
      coverDown(h); // the crane works until its hook is up
      return;
    }
  }
  if (hookBusy(w, crane)) return;
  const onHold = coverOnHoldTarget(ship, cls, bayCenter(ship, cls, p));
  const spot =
    h.pos && h.heading !== undefined
      ? { pos: h.pos, heading: h.heading, level: h.level ?? 0 }
      : null;
  const onQuay = spot ? coverOnQuayTarget(cls, spot) : null;
  const o = { wait: false, shipId: ship.id, spreader: 40 as const };
  if (h.state !== 'lifted') {
    const from = h.move === 'close' ? onQuay : onHold;
    if (!from || !goTo(w, crane, goal, dt)) return;
    startHalf(w, crane, 'pick', from, o);
    return;
  }
  const to = h.move === 'close' ? onHold : onQuay;
  if (!to) {
    coverDown(h); // no place kept (a save from before): it goes back on its hold
    return;
  }
  if (!halfDone(w, crane, 'place')) startHalf(w, crane, 'place', to, o);
}
