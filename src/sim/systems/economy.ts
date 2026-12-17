// System: income and costs (GDD 5.1 and 5.2, Task 20).
//
// All money goes through post(): it changes world.money and adds the amount
// to the ledger (world.ledger, saved): one total per game day and kind, kept
// for the last LEDGER_DAYS days. Prices and tariffs are in src/data/prices.json.
//
// Income (MVP):
// - stevedoring: per container a crane takes off or puts on board, by size,
//   at the tariff of its contract (systems/contracts.ts), or the usual
//   tariff without one (paid by systems/cranes.ts when the move is done);
// - storage: per TEU per started day in the yard, after the free days
//   (paid by systems/yard.ts when the container leaves its stack);
// - berth fee: per meter of ship length per started hour at the quay
//   (paid by systems/tugs.ts when the tugboat pulls the ship off).
// Costs:
// - build (sim/build.ts) and equipment (systems/deliveries.ts), at once;
// - operations: fuel and power of every unit that is working or on its
//   way, added up each step and paid every whole game hour (this system);
// - maintenance: a service (systems/maintenance.ts, when it starts);
// - repair: a broken unit repaired (systems/maintenance.ts, when it starts);
// - penalty: contract SLA missed (systems/contracts.ts), and the fine of a
//   work accident (systems/maintenance.ts).
// Fixed monthly costs come with a later task.
//
// Sandbox (GDD 2.4 and 5.5.4): the money is unlimited. Every amount is
// still written in the ledger (fines too), but the money never changes,
// and nothing is refused for lack of money (spendable() is Infinity).
// No random numbers here.
import type { FinanceView } from '../../shared/protocol';
import { equipmentPrice } from '../../shared/prices';
import { SECONDS_PER_DAY, SECONDS_PER_HOUR } from '../../shared/time';
import type { Container, ContainerSize, LedgerKind, Ship, UnitState } from '../../shared/types';
import { teu } from '../../shared/units';
import { PRICES } from '../prices';
import type { World } from '../world';
import { shipClassOf } from './ships';

/** Days of ledger kept (and summed up on the finance screen), today included. */
export const LEDGER_DAYS = 30;

/** Every ledger kind, income first, in the order of the finance screen. */
export const LEDGER_KINDS: readonly LedgerKind[] = [
  'stevedoring',
  'storage',
  'berth',
  'build',
  'equipment',
  'operations',
  'maintenance',
  'repair',
  'penalty',
  'upgrade',
];

/** Units in these states run their engines: they pay their running cost. */
const RUNNING: readonly UnitState[] = ['working', 'traveling'];

const TARIFFS = PRICES.tariffs;

/** Today: whole game days since the start. */
export function gameDay(gameTime: number): number {
  return Math.floor(gameTime / SECONDS_PER_DAY);
}

/**
 * Money in (amount > 0) or out (amount < 0): changes the money and adds it
 * to today's ledger line of that kind. The amount is rounded to whole rupiah.
 * In Sandbox only the ledger changes: the money is unlimited.
 */
export function post(w: World, kind: LedgerKind, amount: number): void {
  const a = Math.round(amount);
  if (a === 0) return;
  if (w.mode !== 'sandbox') w.money += a;
  const day = gameDay(w.gameTime);
  let entry: (typeof w.ledger)[number] | undefined;
  for (let i = w.ledger.length - 1; i >= 0 && w.ledger[i]!.day === day; i--) {
    if (w.ledger[i]!.kind === kind) entry = w.ledger[i];
  }
  if (entry) entry.amount += a;
  else w.ledger.push({ day, kind, amount: a });
  const first = w.ledger.findIndex((e) => e.day > day - LEDGER_DAYS);
  if (first > 0) w.ledger.splice(0, first);
  w.financeChanged = true;
}

/** The most the player can pay now: the money, or no limit in Sandbox. */
export function spendable(w: World): number {
  return w.mode === 'sandbox' ? Number.POSITIVE_INFINITY : w.money;
}

/**
 * Stevedoring fee of one container taken off or put on board: the tariff
 * of its contract (perBox), or the usual one (prices.json tariffs).
 */
export function stevedoringFee(
  c: Pick<Container, 'size'>,
  perBox: Record<ContainerSize, number> = TARIFFS.stevedoringPerBox,
): number {
  return perBox[c.size];
}

/** Storage fee of a container that stayed dwellS game seconds in the yard. */
export function storageFee(c: Pick<Container, 'size'>, dwellS: number): number {
  const days = Math.ceil(Math.max(0, dwellS) / SECONDS_PER_DAY);
  const paidDays = Math.max(0, days - TARIFFS.storageFreeDays);
  return paidDays * teu(c.size) * TARIFFS.storagePerTeuDay;
}

/** Berth fee of a ship of lengthM meters that lay berthS game seconds at the quay. */
export function berthFee(lengthM: number, berthS: number): number {
  const hours = Math.ceil(Math.max(0, berthS) / SECONDS_PER_HOUR);
  return Math.round(lengthM * hours * TARIFFS.berthPerMeterHour);
}

/** A crane took the container off a ship or put it on board. */
export function earnStevedoring(w: World, c: Container): void {
  const contract = c.contractId ? w.contracts.active.find((k) => k.id === c.contractId) : undefined;
  post(w, 'stevedoring', stevedoringFee(c, contract?.stevedoringPerBox));
}

/** The container leaves its yard stack (to its owner's truck, or to its ship). */
export function earnStorage(w: World, c: Container): void {
  if (c.arrivedAt === undefined) return;
  post(w, 'storage', storageFee(c, w.gameTime - c.arrivedAt));
}

/** The tugboat pulls the ship off the quay: the time it lay there is paid. */
export function earnBerthFee(w: World, ship: Ship): void {
  const cls = shipClassOf(ship.classId);
  if (!cls || ship.berthedSince === undefined) return;
  post(w, 'berth', berthFee(cls.lengthM, w.gameTime - ship.berthedSince));
}

/** Pays for something bought now (build, equipment, a service or a repair). */
export function pay(
  w: World,
  kind: 'build' | 'equipment' | 'maintenance' | 'repair' | 'upgrade',
  cost: number,
): void {
  post(w, kind, -cost);
}

/**
 * One step of the economy system: the running cost of the units that
 * run. opCostDue counts 1/3600 rupiah (a whole number), so a cost per
 * hour times seconds adds up without rounding; it is paid every whole
 * game hour.
 */
export function economy(w: World, dt: number): void {
  for (const u of w.units) {
    if (RUNNING.includes(u.state))
      w.opCostDue += equipmentPrice(PRICES, u.equipmentId).opCostPerHour * dt;
  }
  const next = w.gameTime + dt;
  if (next % SECONDS_PER_DAY === 0) w.financeChanged = true; // a new day: "today" starts at 0
  if (next % SECONDS_PER_HOUR !== 0) return;
  const due = Math.floor(w.opCostDue / SECONDS_PER_HOUR);
  w.opCostDue -= due * SECONDS_PER_HOUR;
  post(w, 'operations', -due);
}

/** The ledger summed up for the finance screen: today and the last LEDGER_DAYS days. */
export function financeView(w: World): FinanceView {
  const day = gameDay(w.gameTime);
  const rows = LEDGER_KINDS.map((kind) => ({ kind, today: 0, period: 0 }));
  for (const e of w.ledger) {
    if (e.day <= day - LEDGER_DAYS) continue;
    const row = rows[LEDGER_KINDS.indexOf(e.kind)];
    if (!row) continue;
    row.period += e.amount;
    if (e.day === day) row.today += e.amount;
  }
  return { day, periodDays: LEDGER_DAYS, rows };
}
