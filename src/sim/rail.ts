// Cranes and yard machines at work (systems/cranes.ts, systems/yard.ts).
//
// While it works, an HMC moves along its quay, and an RTG or reach stacker
// along its yard block, in a straight line off the road (like a crane on
// rails, hence the name). Two machines on one quay or in one block keep
// rules.json jobs.unitGapM apart and never pass each other: a machine
// takes a job only when the stretch it covers on the way is clear of the
// stretches the busy and broken machines cover (where they stand and where
// they go). An idle machine (no job, nothing in hand, its hook or spreader
// still) does not block: it is pushed along the rail out of the way, and
// pushes the idle machine beyond it in turn (canClaim, railTargets), as
// long as they fit before the next busy machine or the rail's end. A
// machine moves only as far as the bodies around it allow (railLimits), so
// none ever runs into another, and machines that stand too close already
// (an old save) may only move apart.
//
// A lift takes half of the machine's cycle (3600 / specs.movesPerHour
// game seconds, divided by rules.json jobs.handlingSpeedFactor: every
// lifting machine handles 1.2x its catalog rate, GDD 3.5.2.1): one half to
// pick the container up, one half to put it down (sim/craneWork.ts and
// sim/yardWork.ts plan the motions). The factor is used here only, so the
// motions and the sim go faster together; driving speeds stay real. A unit
// upgrade (sim/upgrades.ts) makes both the moves and the lifts faster. No
// random numbers here.
import { angleToDir } from '../shared/geometry';
import type { ChassisSlot, Job, RectShape, RulesData, Unit, Vec2 } from '../shared/types';
import rulesJson from '../data/rules.json';
import { kmhToMs } from '../shared/units';
import { equipmentItem } from './equipment';
import { unitSpeedFactor } from './upgrades';

const rules: RulesData = rulesJson;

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

/** One machine on a rail (a quay or a yard block), as the rail rules see it. */
export interface RailMachine {
  id: number;
  at: number; // its middle along the rail
  half: number; // half of its length
  room: number; // how far from the rail's middle its middle may go (either way)
  /** What it covers (its body included) while it is busy or broken; null = idle: it makes way. */
  claim: Stretch | null;
}

const EPS = 1e-6;

/** Rail order: along, then id (two machines never swap places). */
function railOrder(a: RailMachine, b: RailMachine): number {
  return a.at - b.at || a.id - b.id;
}

function bodyOf(m: RailMachine): Stretch {
  return { lo: m.at - m.half, hi: m.at + m.half };
}

/** True when two stretches come closer than gapM. */
function tooNear(a: Stretch, b: Stretch, gapM: number): boolean {
  return a.hi + gapM > b.lo + EPS && b.hi + gapM > a.lo + EPS;
}

/**
 * True when machine `me` may take work covering `want` (its body included):
 * the part of `want` beyond its body now keeps gapM clear of what the busy
 * and broken machines cover, and the idle machines in the way can be
 * pushed ahead along the rail, one after the other, without passing a busy
 * one or leaving the rail. A machine still standing in what a busy one
 * covers (it is being pushed out) takes nothing new until it is out.
 * With push false the idle machines count as standing where they are: the
 * way is clear now (for a machine at work, which may only move apart from
 * one too close, never nearer).
 */
export function canClaim(
  me: RailMachine,
  want: Stretch,
  others: readonly RailMachine[],
  gapM: number,
  push = true,
): boolean {
  const body = bodyOf(me);
  if (push && others.some((o) => o.claim && tooNear(body, o.claim, gapM))) return false;
  // Only the part beyond its body: two machines too close already may still move apart.
  const up = want.hi > body.hi + EPS ? { lo: body.hi, hi: want.hi } : null;
  const down = want.lo < body.lo - EPS ? { lo: want.lo, hi: body.lo } : null;
  for (const o of others) {
    const s = o.claim ?? (push ? null : bodyOf(o));
    if (s && ((up && tooNear(up, s, gapM)) || (down && tooNear(down, s, gapM)))) return false;
  }
  if (!push) return true;
  // The idle machines on either side are pushed ahead, one after the other,
  // up to the next busy one or the rail's end. Also when it takes work
  // where it stands: it stays there then, so an idle machine squeezed
  // between it and a busy one must still fit (else nobody moves again).
  let need = Math.max(want.hi, body.hi) + gapM; // where the next body may start
  for (const o of others.filter((x) => railOrder(x, me) > 0).sort(railOrder)) {
    if (o.claim) {
      if (need > o.claim.lo + EPS) return false;
      break;
    }
    const at = need + o.half; // packed toward it: the most room it can leave beyond
    if (at > o.room + EPS) return false; // no room left at the rail's end
    need = at + o.half + gapM;
  }
  need = Math.min(want.lo, body.lo) - gapM; // where the next body may end
  for (const o of others.filter((x) => railOrder(x, me) < 0).sort((a, b) => railOrder(b, a))) {
    if (o.claim) {
      if (need < o.claim.hi - EPS) return false;
      break;
    }
    const at = need - o.half;
    if (at < -o.room - EPS) return false;
    need = at - o.half - gapM;
  }
  return true;
}

/**
 * Where the idle machines of a rail go to make way (id -> middle along):
 * clear of what the busy and broken machines cover and of each other, by
 * gapM, keeping their order; as near as that allows to where they are.
 * Only the idle ones are in the result.
 */
export function railTargets(machines: readonly RailMachine[], gapM: number): Map<number, number> {
  const list = [...machines].sort(railOrder);
  const t = list.map((m) => m.at);
  // Up: each idle machine clears all below it.
  let hi = -Infinity;
  list.forEach((m, i) => {
    if (!m.claim) t[i] = Math.max(t[i]!, hi + gapM + m.half);
    hi = Math.max(hi, m.claim ? m.claim.hi : t[i]! + m.half);
  });
  // Down: each idle machine clears all above it (this wins where both cannot hold).
  let lo = Infinity;
  for (let i = list.length - 1; i >= 0; i--) {
    const m = list[i]!;
    if (!m.claim) t[i] = Math.min(t[i]!, lo - gapM - m.half);
    lo = Math.min(lo, m.claim ? m.claim.lo : t[i]! - m.half);
  }
  const out = new Map<number, number>();
  list.forEach((m, i) => {
    if (!m.claim) out.set(m.id, Math.max(-m.room, Math.min(m.room, t[i]!)));
  });
  return out;
}

/**
 * How far along the rail a machine's middle may move now: never closer than
 * gapM to the bodies beside it (nor closer than it already is), never past them.
 */
export function railLimits(
  me: RailMachine,
  others: readonly RailMachine[],
  gapM: number,
): { lo: number; hi: number } {
  let lo = -Infinity;
  let hi = Infinity;
  for (const o of others) {
    const b = bodyOf(o);
    if (railOrder(o, me) < 0) lo = Math.max(lo, Math.min(me.at, b.hi + gapM + me.half));
    else hi = Math.min(hi, Math.max(me.at, b.lo - gapM - me.half));
  }
  return { lo, hi };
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

/**
 * Game seconds of one lift: half a cycle of specs.movesPerHour, faster by
 * rules.json jobs.handlingSpeedFactor and by the unit's upgrade.
 */
export function liftS(u: Unit): number {
  const perHour = equipmentItem(u.equipmentId)?.specs.movesPerHour ?? 0;
  const factor = rules.jobs.handlingSpeedFactor * unitSpeedFactor(u);
  return perHour > 0 ? Math.round(3600 / perHour / 2 / factor) : 60;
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
  // Its first job: a pool slot it was on its way to is dropped (systems/jobs.ts).
  if (truck.truckJobs === undefined) delete truck.parkAt;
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
