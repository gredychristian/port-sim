// System: equipment condition, service, breakdowns, and work accidents
// (GDD 1.3.2.2, 3.5, 5.2.4 and 5.5, Task 22).
//
// Condition (Unit.condition, 0..1):
// - drops every hour a unit runs (working, or on its way), faster when it
//   is old (rules.json maintenance wearPerHour, ageWearFactor);
// - drops a little every game day of age, running or not (agingPerDay).
// Age is counted in whole game days since the unit was bought, as a part
// of its life span (equipment.json lifeYears).
//
// Faults: every hour a unit runs adds to its risk (Unit.riskS). The chance
// of a breakdown or a work accident over that time climbs fast as the
// condition drops, and with age (breakdownPerHour, accidentPerHour,
// ageRiskFactor). It is drawn (w.rng) once the unit is free again: idle,
// with no job, no tugboat task, and no containers on their way to it for
// loading. So a fault never strands a container in mid-air or on a truck.
// A broken unit stops where it stands (state broken) until the player has
// it repaired. A work accident also costs the government's fine (prices.json
// maintenance accidentFine, ledger penalty). Every fault is kept in
// world.incidents (at most MAX_INCIDENTS): the data the reputation uses
// (Task 23).
//
// Service (command scheduleService):
// - a broken unit: the repair starts at once (repairH, accidentRepairH);
// - any other unit: the service is asked for. The unit takes no new work
//   (takesWork) and the service starts once it is free (serviceH).
// Either way the unit is inService, then idle again with its condition back
// to 1 - serviceAgeLoss x age / life span (old equipment never gets back to
// new). The cost is paid when the work starts (ledger maintenance or repair):
// prices.json servicePrice or repairPrice x (1 + costAgeFactor x age / life
// span). Units being serviced or broken do not run, so they pay no running cost.
//
// A broken or serviced crane or yard machine still stands on its quay or in
// its block: the others cannot pass it (cranesOn, machinesIn), but it takes
// no work (the dispatchers only pick idle units).
import type { CommandResult } from '../../shared/protocol';
import { equipmentPrice } from '../../shared/prices';
import { SECONDS_PER_DAY, SECONDS_PER_HOUR } from '../../shared/time';
import type { FaultChance, FaultKind, RulesData, Unit, UnitState } from '../../shared/types';
import { formatMoney } from '../../shared/units';
import rulesJson from '../../data/rules.json';
import { equipmentItem } from '../equipment';
import { PRICES } from '../prices';
import type { World } from '../world';
import { pay, post, spendable } from './economy';

const rules: RulesData = rulesJson;
const RULES = rules.maintenance;

/** Breakdowns and accidents kept in world.incidents (the oldest go first). */
export const MAX_INCIDENTS = 100;

const DAYS_PER_YEAR = 365;

/** Units in these states run: they wear, and their risk of a fault grows. */
const RUNNING: readonly UnitState[] = ['working', 'traveling'];

/** Units in these states are not at the terminal yet: they do not age. */
const NOT_HERE: readonly UnitState[] = ['onOrder', 'delivering'];

const no = (reason: string): CommandResult => ({ ok: false, reason });

/** Age as a part of the unit's life span, counted in whole game days (0 = new, 1 = end of life). */
export function ageRatio(u: Pick<Unit, 'equipmentId' | 'boughtAt'>, gameTime: number): number {
  const life = equipmentItem(u.equipmentId)?.lifeYears ?? 0;
  if (life <= 0) return 0;
  return ageDays(u, gameTime) / (life * DAYS_PER_YEAR);
}

/** Whole game days since the unit was bought. */
export function ageDays(u: Pick<Unit, 'boughtAt'>, gameTime: number): number {
  return Math.floor(Math.max(0, gameTime - u.boughtAt) / SECONDS_PER_DAY);
}

/** The chance of a fault per hour of running, at this condition and age. */
export function faultChancePerHour(chance: FaultChance, condition: number, age: number): number {
  const worn = 1 - Math.max(0, Math.min(1, condition));
  return (chance.new + chance.worn * worn * worn) * (1 + RULES.ageRiskFactor * age);
}

/** The chance of at least one fault over seconds of running, at perHour per hour. */
export function chanceOver(perHour: number, seconds: number): number {
  const p = Math.max(0, Math.min(1, perHour));
  return 1 - Math.pow(1 - p, Math.max(0, seconds) / SECONDS_PER_HOUR);
}

/** The condition a service or repair brings a unit of this age back to. */
export function serviceCondition(age: number): number {
  return Math.max(0, 1 - RULES.serviceAgeLoss * age);
}

/** What a service (or the repair of a broken unit) costs now: more with age, whole thousands. */
export function serviceCost(
  u: Pick<Unit, 'equipmentId' | 'boughtAt'>,
  gameTime: number,
  kind: 'service' | 'repair',
): number {
  const p = equipmentPrice(PRICES, u.equipmentId);
  const base = kind === 'service' ? p.servicePrice : p.repairPrice;
  const factor = 1 + PRICES.maintenance.costAgeFactor * ageRatio(u, gameTime);
  return Math.round((base * factor) / 1000) * 1000;
}

/** Broken, or being serviced or repaired: it stands there, but does no work. */
export function isDown(u: Unit): boolean {
  return u.state === 'broken' || u.state === 'inService';
}

/** False for a unit waiting for its service: the dispatchers give it no new work. */
export function takesWork(u: Unit): boolean {
  return !u.serviceAsked;
}

/**
 * The unit stands still with nothing to do: idle, no job, no tugboat task,
 * and (a crane) no containers on their way to it for loading. Only then may
 * it break down or start its service.
 */
export function isFree(w: World, u: Unit): boolean {
  if (u.state !== 'idle' || u.jobId !== undefined || u.truckJobs || u.tugTask) return false;
  return !w.jobs.some((j) => j.kind === 'load' && j.craneId === u.id);
}

/**
 * scheduleService: a broken unit is repaired at once; any other unit is
 * serviced once it is free (at once when it is free now). Refused, with
 * the reason, when it cannot be, or when the money is short.
 */
export function scheduleService(w: World, unitId: number): CommandResult {
  const u = w.units.find((x) => x.id === unitId);
  if (!u) return no('Alat tidak ditemukan.');
  if (NOT_HERE.includes(u.state)) return no('Alat ini masih dalam pengiriman.');
  if (u.state === 'inService') {
    return no(u.fault ? 'Alat ini sedang diperbaiki.' : 'Alat ini sedang diservis.');
  }
  if (u.serviceAsked) return no('Servis alat ini sudah dijadwalkan.');
  const repair = u.state === 'broken';
  const cost = serviceCost(u, w.gameTime, repair ? 'repair' : 'service');
  if (cost > spendable(w)) {
    return no(`Uang tidak cukup: butuh ${formatMoney(cost)}, ada ${formatMoney(w.money)}.`);
  }
  if (repair || isFree(w, u)) startService(w, u);
  else u.serviceAsked = true;
  return { ok: true };
}

/** The service (or the repair of a broken unit) starts: paid now, done after its hours. */
function startService(w: World, u: Unit): void {
  const repair = u.state === 'broken';
  pay(
    w,
    repair ? 'repair' : 'maintenance',
    serviceCost(u, w.gameTime, repair ? 'repair' : 'service'),
  );
  const hours = !repair
    ? RULES.serviceH
    : u.fault === 'accident'
      ? RULES.accidentRepairH
      : RULES.repairH;
  u.state = 'inService';
  u.serviceUntil = w.gameTime + Math.round(hours * SECONDS_PER_HOUR);
  delete u.serviceAsked;
  delete u.riskS; // looked over: the risk run up so far is gone
}

/** The service or repair is done: back to work, its condition restored as far as its age allows. */
function finishService(w: World, u: Unit): void {
  u.condition = Math.max(u.condition, serviceCondition(ageRatio(u, w.gameTime)));
  u.state = 'idle';
  delete u.serviceUntil;
  delete u.fault;
}

/** Draws whether the unit failed while it ran (riskS seconds); then its risk starts again. */
function checkFault(w: World, u: Unit): void {
  const usedS = u.riskS ?? 0;
  delete u.riskS;
  if (usedS <= 0) return;
  const age = ageRatio(u, w.gameTime);
  const accident = chanceOver(faultChancePerHour(RULES.accidentPerHour, u.condition, age), usedS);
  const breakdown = chanceOver(faultChancePerHour(RULES.breakdownPerHour, u.condition, age), usedS);
  const r = w.rng.next();
  if (r < accident) fail(w, u, 'accident');
  else if (r < accident + breakdown) fail(w, u, 'breakdown');
}

/** The unit breaks down, or has a work accident: it stops until it is repaired. */
export function fail(w: World, u: Unit, kind: FaultKind): void {
  u.state = 'broken';
  u.fault = kind;
  delete u.serviceAsked; // the repair services it too
  delete u.riskS;
  const fine = kind === 'accident' ? PRICES.maintenance.accidentFine : 0;
  if (fine > 0) post(w, 'penalty', -fine);
  w.incidents.push({
    kind,
    unitId: u.id,
    equipmentId: u.equipmentId,
    at: w.gameTime,
    condition: u.condition,
    fine,
  });
  if (w.incidents.length > MAX_INCIDENTS) w.incidents.splice(0, w.incidents.length - MAX_INCIDENTS);
  w.events.push({ type: kind, unitId: u.id });
}

/** Dev tool (devWearUnits): every unit at the terminal loses half its condition. */
export function devWearUnits(w: World): void {
  for (const u of w.units) {
    if (!NOT_HERE.includes(u.state)) u.condition = Math.max(0, u.condition - 0.5);
  }
}

/**
 * One step of the maintenance system: wear and age, services and repairs
 * that are done, services that may start, and faults drawn for the units
 * that ran and are free again. Runs after the systems that move units
 * (a unit freed in this step is checked before the next dispatch).
 */
export function maintenance(w: World, dt: number): void {
  for (const u of w.units) {
    if (NOT_HERE.includes(u.state)) continue;
    if (u.state === 'inService') {
      // Done in the step that ends at serviceUntil: a service started now lasts exactly serviceH.
      if (u.serviceUntil === undefined || w.gameTime + dt >= u.serviceUntil) finishService(w, u);
      continue;
    }
    if (u.state === 'broken') continue;
    const age = ageRatio(u, w.gameTime);
    let loss = (RULES.agingPerDay * dt) / SECONDS_PER_DAY;
    if (RUNNING.includes(u.state)) {
      u.hoursUsed += dt / SECONDS_PER_HOUR;
      u.riskS = (u.riskS ?? 0) + dt;
      loss += (RULES.wearPerHour * (1 + RULES.ageWearFactor * age) * dt) / SECONDS_PER_HOUR;
    }
    u.condition = Math.max(0, u.condition - loss);
    if (!isFree(w, u)) continue;
    if (u.serviceAsked) startService(w, u);
    else if (u.riskS !== undefined) checkFault(w, u);
  }
}
