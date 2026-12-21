// System: harbour mobile cranes (HMC) at work (GDD 3.5 and 3.7, Tasks 18
// and 19).
//
// An HMC posted to a quay unloads the ships berthed there. The job queue
// (systems/jobs.ts) gives it a container on top of a stack on board,
// together with a terminal truck. Then the crane:
// 1. moves along the quay (straight, off the road, at specs.maxSpeedKmh)
//    until it is level with the container's bay;
// 2. lifts the container off the ship (half a cycle of
//    specs.movesPerHour) and holds it until the truck stands under it;
// 3. puts it on the truck (the other half). The truck drives to the yard
//    (stage toYard) and the crane is free for the next container.
//
// Loading (Task 19): the job queue gives each crane a few load jobs at a
// time (rules.json jobs.loadsPerCrane), each with its place on board
// (toShip) and a terminal truck that fetches the container from the yard.
// A free crane takes the first of its jobs whose truck stands under the
// crane (lowest job id); with none there yet, it moves to the bay of its
// first job and waits. Then it lifts the container off the truck (the
// truck is free again), and puts it on board on top of its stack.
//
// Hatch covers (Task 34, sim/hatches.ts): a free crane first takes a cover
// move its ships need (the job queue hands them out before containers),
// and a load is put on board only when its hold is open or its deck's
// cover is on. The time spent on covers counts as crane work (KPI), the
// cover moves are not container moves.
//
// Each move and the time a crane works for a ship count toward the KPI
// (sim/kpi.ts). Cranes on one quay keep their distance and never pass each
// other (sim/rail.ts). No random numbers here.
//
// Wind over the safe limit (systems/weather.ts, rules.json weather
// craneMaxWindMs): a crane finishes the lift under way and puts down a
// container it holds, but starts nothing else and does not move along the
// quay until the wind drops. That time is not counted as crane work (KPI).
//
// Runs after the job queue, before the vehicles drive (docs/architecture.md section 6).
import { angleToDir } from '../../shared/geometry';
import type { Container, ContainerSize, Job, Unit, Vec2 } from '../../shared/types';
import { bay40Of, slotX } from '../../shared/shipStowage';
import { moveContainer, topTierOf } from '../cargo';
import { equipmentItem } from '../equipment';
import {
  bayCenter,
  deckOpen,
  finishOrphanMove,
  hatchOfCrane,
  hatchStep,
  holdOpen,
} from '../hatches';
import { addCraneTime, countMove } from '../kpi';
import { earnStevedoring } from './economy';
import {
  alongOf,
  atAlong,
  freeUnit,
  halfLengthM,
  lift,
  liftS,
  moveToward,
  speedMs,
  stretchOf,
  takeUnit,
  type Stretch,
} from '../rail';
import type { World } from '../world';
import { isDown } from './maintenance';
import { shipClassOf } from './ships';
import { quayFrame, quayOf, type Quay } from './tugs';
import { cranesStopped } from './weather';

/** Room between a crane and the truck it serves, meters. */
const TRUCK_GAP_M = 1;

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

/** Where a crane stands to work at a point: level with it on the quay, keeping its place across. */
export function cranePoint(quay: Quay, crane: Unit, at: Vec2): Vec2 {
  const room = Math.max(0, quay.lengthM / 2 - halfLengthM(crane));
  const along = Math.max(-room, Math.min(room, alongOf(quay, at)));
  return atAlong(quay, crane.pos, along);
}

/** Where the crane of a job goes: level with the container's bay; null = nowhere (no ship). */
export function craneGoal(w: World, crane: Unit, job: Job): Vec2 | null {
  const quay = crane.post?.at === 'quay' ? quayOf(w, crane.post.quayId) : undefined;
  const c = w.containers.get(job.containerId);
  if (!quay || !c) return null;
  if (job.kind === 'load') {
    // Level with its place on board; it stays there while it lifts.
    const p = loadPoint(w, job);
    return p ? cranePoint(quay, crane, p) : null;
  }
  if (job.liftUntil === undefined && c.loc.at === 'ship') {
    const p = bayPoint(w, c);
    return p ? cranePoint(quay, crane, p) : null;
  }
  return { ...crane.pos }; // lifting or holding: it stays
}

/** Where a crane moving a hatch cover stands: level with the cover's bay. */
function hatchGoal(w: World, crane: Unit): Vec2 | null {
  const quay = crane.post?.at === 'quay' ? quayOf(w, crane.post.quayId) : undefined;
  const move = hatchOfCrane(w, crane);
  const cls = move && shipClassOf(move.ship.classId);
  if (!quay || !move || !cls) return null;
  return cranePoint(quay, crane, bayCenter(move.ship, cls, move.p));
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
    if (p) at.push(alongOf(quay, cranePoint(quay, crane, p)));
  }
  return stretchOf(crane, Math.min(...at), Math.max(...at));
}

/**
 * Where a truck stands under a crane: beside it on the land side of the
 * quay, kept inside the quay. Heading = the quay's. `at` = where the crane
 * stands (or will stand) to serve it.
 */
export function truckSpotAt(
  w: World,
  quay: Quay,
  crane: Unit,
  truck: Unit,
  at: Vec2 = crane.pos,
): Vec2 {
  const out = w.map ? quayFrame(quay, w.map).out : angleToDir(quay.rotation + Math.PI / 2);
  const craneW = equipmentItem(crane.equipmentId)?.footprint.widthM ?? 0;
  const t = equipmentItem(truck.equipmentId)?.footprint ?? { lengthM: 0, widthM: 0 };
  const back = craneW / 2 + TRUCK_GAP_M + t.widthM / 2;
  const p = { x: at.x - out.x * back, z: at.z - out.z * back };
  // Inside the quay: along by the truck's length, across by its width.
  const left = angleToDir(quay.rotation + Math.PI / 2);
  const roomA = Math.max(0, quay.lengthM / 2 - t.lengthM / 2 - TRUCK_GAP_M);
  const roomC = Math.max(0, quay.widthM / 2 - t.widthM / 2 - TRUCK_GAP_M);
  const a = Math.max(-roomA, Math.min(roomA, alongOf(quay, p)));
  const c = (p.x - quay.center.x) * left.x + (p.z - quay.center.z) * left.z;
  const cc = Math.max(-roomC, Math.min(roomC, c));
  const along = angleToDir(quay.rotation);
  return {
    x: quay.center.x + along.x * a + left.x * cc,
    z: quay.center.z + along.z * a + left.z * cc,
  };
}

/** Where the truck of a load job stands at the quay: under the crane at its place on board. */
export function loadTruckSpot(w: World, quay: Quay, crane: Unit, truck: Unit, job: Job): Vec2 {
  const p = loadPoint(w, job);
  return truckSpotAt(w, quay, crane, truck, p ? cranePoint(quay, crane, p) : crane.pos);
}

/**
 * Free cranes with load jobs: each takes the first whose truck stands
 * under it, or, with none there yet, moves to the bay of its first one.
 */
function takeLoads(w: World, dt: number): void {
  for (const crane of w.units) {
    if (!isCrane(crane) || crane.state !== 'idle' || crane.jobId !== undefined) continue;
    const loads = loadsOf(w, crane);
    if (loads.length === 0) continue;
    // Its place on board must take it now: else the crane stays free for the cover.
    const ready = loads.find((j) => j.stage === 'quay' && j.truckParked && loadPlaceOpen(w, j));
    if (ready) {
      takeUnit(crane, ready);
      continue;
    }
    const goal = craneGoal(w, crane, loads[0]!);
    if (goal) moveToward(crane, goal, speedMs(crane) * dt);
  }
}

/** One step of the crane system. */
export function cranes(w: World, dt: number): void {
  const stopped = cranesStopped(w);
  hatchMoves(w, dt, stopped);
  if (!stopped) takeLoads(w, dt);
  let done: Job[] | null = null;
  for (const job of w.jobs) {
    if (job.stage !== 'quay' || job.craneId === undefined) continue;
    const crane = w.units.find((u) => u.id === job.craneId);
    const c = w.containers.get(job.containerId);
    if (!crane || !c) continue;
    if (crane.jobId !== job.id) continue; // a load waiting for its turn
    const holding = c.loc.at === 'unit' && c.loc.unitId === crane.id;
    if (stopped && job.liftUntil === undefined && !holding) continue; // stands still in the wind
    addCraneTime(w, job.shipId, crane.id, dt);
    const goal = craneGoal(w, crane, job);
    if (!goal || !moveToward(crane, goal, speedMs(crane) * dt)) continue;
    const half = liftS(crane);
    if (job.kind === 'load') {
      if (loadStep(w, job, crane, c, half)) (done ??= []).push(job);
      continue;
    }
    if (c.loc.at === 'ship') {
      if (lift(w, job, crane, half)) moveContainer(w, c, { at: 'unit', unitId: crane.id });
      continue;
    }
    // Holding it: put it down once the truck stands under the crane.
    if (c.loc.at !== 'unit' || c.loc.unitId !== crane.id) continue;
    if (!job.truckParked || job.truckId === undefined) continue;
    if (lift(w, job, crane, half)) {
      moveContainer(w, c, { at: 'unit', unitId: job.truckId });
      freeUnit(crane);
      countMove(w, job.shipId, crane.id, 'discharge');
      earnStevedoring(w, c);
      delete job.craneId;
      delete job.truckParked;
      job.stage = 'toYard';
    }
  }
  if (done) {
    const gone = done;
    w.jobs = w.jobs.filter((j) => !gone.includes(j));
  }
}

/** One step of each hatch cover move under way (sim/hatches.ts). */
function hatchMoves(w: World, dt: number, stopped: boolean): void {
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
        finishOrphanMove(w, ship, cls, p);
        if (crane?.state === 'working' && crane.jobId === undefined) freeUnit(crane);
        continue;
      }
      hatchStep(w, ship, cls, p, crane, goal, dt, stopped);
    }
  }
}

/**
 * One step of a load at the crane, which stands at its place: off the
 * truck (the truck is free again), then on board. True when it is on board.
 */
function loadStep(w: World, job: Job, crane: Unit, c: Container, half: number): boolean {
  if (c.loc.at === 'unit' && c.loc.unitId === job.truckId) {
    if (lift(w, job, crane, half)) {
      moveContainer(w, c, { at: 'unit', unitId: crane.id });
      freeUnit(w.units.find((u) => u.id === job.truckId));
      delete job.truckId;
      delete job.truckParked;
    }
    return false;
  }
  if (c.loc.at !== 'unit' || c.loc.unitId !== crane.id || !job.toShip) return false;
  // Holds it until its place takes it (the planning keeps covers still while loads go their way).
  if (job.liftUntil === undefined && !loadPlaceOpen(w, job)) return false;
  if (!lift(w, job, crane, half)) return false;
  const ship = w.ships.find((s) => s.id === job.shipId);
  if (!ship) return false;
  const { bay, row } = job.toShip;
  const tier = topTierOf(w, ship, job.toShip);
  moveContainer(w, c, { at: 'ship', shipId: ship.id, bay, row, tier });
  freeUnit(crane);
  countMove(w, job.shipId, crane.id, 'load');
  earnStevedoring(w, c);
  return true;
}
