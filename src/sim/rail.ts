// Cranes and yard machines at work (systems/cranes.ts, systems/yard.ts).
//
// While it works, an HMC moves along its quay, and an RTG or reach stacker
// along its yard block, in a straight line off the road (like a crane on
// rails, hence the name). Two machines on one quay or in one block keep
// rules.json jobs.unitGapM apart and never pass each other: a machine
// takes a job only when the stretch it covers on the way is clear of the
// stretches the others cover (where they stand and where they go).
//
// A lift takes half of the machine's cycle (3600 / specs.movesPerHour
// game seconds): one half to pick the container up, one half to put it
// down. A unit upgrade (sim/upgrades.ts) makes both the moves and the
// lifts faster. No random numbers here.
import { angleToDir } from '../shared/geometry';
import type { ChassisSlot, Job, RectShape, Unit, Vec2 } from '../shared/types';
import { kmhToMs } from '../shared/units';
import { equipmentItem } from './equipment';
import { unitSpeedFactor } from './upgrades';
import type { World } from './world';

/** A stretch along a quay or block, meters from its center: what a machine covers. */
export interface Stretch {
  lo: number;
  hi: number;
}

/** Where p is along an area (meters from its center, in the direction of its rotation). */
export function alongOf(area: RectShape, p: Vec2): number {
  const d = angleToDir(area.rotation);
  return (p.x - area.center.x) * d.x + (p.z - area.center.z) * d.z;
}

/** p moved to `along` meters along the area, keeping its place across it. */
export function atAlong(area: RectShape, p: Vec2, along: number): Vec2 {
  const d = angleToDir(area.rotation);
  const k = along - alongOf(area, p);
  return { x: p.x + d.x * k, z: p.z + d.z * k };
}

/** Half of a unit's length (its footprint along its heading). */
export function halfLengthM(u: Unit): number {
  return (equipmentItem(u.equipmentId)?.footprint.lengthM ?? 0) / 2;
}

/** The stretch a unit covers going from `from` to `to` (both along), its body included. */
export function stretchOf(u: Unit, from: number, to: number): Stretch {
  const half = halfLengthM(u);
  return { lo: Math.min(from, to) - half, hi: Math.max(from, to) + half };
}

/** True when the stretch keeps gapM clear of all the others. */
export function stretchClear(s: Stretch, others: readonly Stretch[], gapM: number): boolean {
  return others.every((o) => s.hi + gapM <= o.lo + 1e-6 || o.hi + gapM <= s.lo + 1e-6);
}

/** Moves a unit up to distM straight toward target. True once it is there. */
export function moveToward(u: Unit, target: Vec2, distM: number): boolean {
  const dx = target.x - u.pos.x;
  const dz = target.z - u.pos.z;
  const d = Math.hypot(dx, dz);
  if (d <= distM + 1e-9) {
    u.pos = { ...target };
    return true;
  }
  u.pos = { x: u.pos.x + (dx / d) * distM, z: u.pos.z + (dz / d) * distM };
  return false;
}

/** A unit's top speed, m/s (equipment.json specs.maxSpeedKmh, x its upgrade). */
export function speedMs(u: Unit): number {
  return kmhToMs(equipmentItem(u.equipmentId)?.specs.maxSpeedKmh ?? 0) * unitSpeedFactor(u);
}

/** Game seconds of one lift (half a cycle of specs.movesPerHour, shorter with its upgrade). */
export function liftS(u: Unit): number {
  const perHour = equipmentItem(u.equipmentId)?.specs.movesPerHour ?? 0;
  return perHour > 0 ? Math.round(3600 / perHour / 2 / unitSpeedFactor(u)) : 60;
}

/**
 * Runs a lift of `seconds` for a job: starts it (and sends craneMove for
 * the sound) when none runs. True in the step it is done.
 */
export function lift(w: World, job: Job, u: Unit, seconds: number): boolean {
  if (job.liftUntil === undefined) {
    job.liftUntil = w.gameTime + seconds;
    w.events.push({ type: 'craneMove', unitId: u.id });
    return false;
  }
  if (w.gameTime < job.liftUntil) return false;
  delete job.liftUntil;
  return true;
}

/** The unit no longer works for a job: it stands idle where it is. */
export function freeUnit(u: Unit | undefined): void {
  if (!u) return;
  u.state = 'idle';
  delete u.jobId;
}

/** The unit works for a job. */
export function takeUnit(u: Unit, job: Job): void {
  u.state = 'working';
  u.jobId = job.id;
}

/**
 * A terminal truck takes a job into its load (Unit.truckJobs, at most two
 * slots): slot = its half of the chassis when it carries two 20 ft.
 */
export function takeTruck(truck: Unit, job: Job, slot?: ChassisSlot): void {
  truck.state = 'working';
  truck.truckJobs = [...(truck.truckJobs ?? []), job.id];
  job.truckId = truck.id;
  if (slot) job.truckSlot = slot;
  else delete job.truckSlot;
}

/**
 * The container of a job is off its terminal truck (or will not come):
 * the job leaves the truck's load. With nothing left the truck is free,
 * standing where it is.
 */
export function releaseTruck(truck: Unit | undefined, job: Job): void {
  delete job.truckId;
  delete job.truckParked;
  delete job.truckSlot;
  if (!truck) return;
  const left = (truck.truckJobs ?? []).filter((id) => id !== job.id);
  if (left.length > 0) {
    truck.truckJobs = left;
    return;
  }
  delete truck.truckJobs;
  truck.state = 'idle';
}
