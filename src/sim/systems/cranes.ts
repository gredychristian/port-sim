// System: harbour mobile cranes (HMC) at work (GDD 3.5 and 3.7, Task 18).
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
// Cranes on one quay keep their distance and never pass each other
// (sim/rail.ts). No random numbers here.
//
// Runs after the job queue, before the vehicles drive (docs/architecture.md section 6).
import { angleToDir } from '../../shared/geometry';
import type { Container, Job, Unit, Vec2 } from '../../shared/types';
import { moveContainer, shipBayAlongM } from '../cargo';
import { equipmentItem } from '../equipment';
import { alongOf, atAlong, freeUnit, halfLengthM, lift, liftS, moveToward, speedMs } from '../rail';
import type { World } from '../world';
import { shipClassOf } from './ships';
import { quayFrame, quayOf, type Quay } from './tugs';

/** Room between a crane and the truck it serves, meters. */
const TRUCK_GAP_M = 1;

export function isCrane(u: Unit): boolean {
  return equipmentItem(u.equipmentId)?.kind === 'hmc';
}

/** HMCs posted to a quay that have arrived there (working or not). */
export function cranesOn(w: World, quayId: number): Unit[] {
  return w.units.filter(
    (u) =>
      isCrane(u) &&
      u.post?.at === 'quay' &&
      u.post.quayId === quayId &&
      (u.state === 'idle' || u.state === 'working'),
  );
}

/** Where a container on board a berthed ship is, on the ground (its bay, the ship's middle across). */
export function bayPoint(w: World, c: Container): Vec2 | null {
  if (c.loc.at !== 'ship') return null;
  const shipId = c.loc.shipId;
  const ship = w.ships.find((s) => s.id === shipId);
  const cls = ship && shipClassOf(ship.classId);
  if (!ship || !cls) return null;
  const d = angleToDir(ship.heading);
  const k = shipBayAlongM(cls, c.loc.bay, c.size);
  return { x: ship.pos.x + d.x * k, z: ship.pos.z + d.z * k };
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
  if (job.liftUntil === undefined && c.loc.at === 'ship') {
    const p = bayPoint(w, c);
    return p ? cranePoint(quay, crane, p) : null;
  }
  return { ...crane.pos }; // lifting or holding: it stays
}

/**
 * Where a truck stands under a crane: beside it on the land side of the
 * quay, kept inside the quay. Heading = the quay's.
 */
export function truckSpotAt(w: World, quay: Quay, crane: Unit, truck: Unit): Vec2 {
  const out = w.map ? quayFrame(quay, w.map).out : angleToDir(quay.rotation + Math.PI / 2);
  const craneW = equipmentItem(crane.equipmentId)?.footprint.widthM ?? 0;
  const t = equipmentItem(truck.equipmentId)?.footprint ?? { lengthM: 0, widthM: 0 };
  const back = craneW / 2 + TRUCK_GAP_M + t.widthM / 2;
  const p = { x: crane.pos.x - out.x * back, z: crane.pos.z - out.z * back };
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

/** One step of the crane system. */
export function cranes(w: World, dt: number): void {
  for (const job of w.jobs) {
    if (job.stage !== 'quay' || job.craneId === undefined) continue;
    const crane = w.units.find((u) => u.id === job.craneId);
    const c = w.containers.get(job.containerId);
    if (!crane || !c) continue;
    const goal = craneGoal(w, crane, job);
    if (!goal || !moveToward(crane, goal, speedMs(crane) * dt)) continue;
    const half = liftS(crane);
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
      delete job.craneId;
      delete job.truckParked;
      job.stage = 'toYard';
    }
  }
}
