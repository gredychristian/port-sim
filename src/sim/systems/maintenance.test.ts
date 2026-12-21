import { describe, expect, it } from 'vitest';
import { equipmentPrice } from '../../shared/prices';
import { SECONDS_PER_DAY, SECONDS_PER_HOUR } from '../../shared/time';
import type { Unit, UnitState } from '../../shared/types';
import rulesJson from '../../data/rules.json';
import { applyCommand } from '../commands';
import { PRICES } from '../prices';
import { buildSnapshot } from '../snapshot';
import { createWorld, type World } from '../world';
import {
  MAX_INCIDENTS,
  ageRatio,
  chanceOver,
  fail,
  faultChancePerHour,
  isFree,
  maintenance,
  serviceCondition,
  serviceCost,
  takesWork,
} from './maintenance';
import { newUnitName } from '../naming';

const RULES = rulesJson.maintenance;
const YEAR = 365 * SECONDS_PER_DAY;
const TRUCK = 'terminal-truck'; // lifeYears 10
const HMC = 'hmc-lhm-420';

function world(seed = 1): World {
  const w = createWorld({ mapId: 'test', mode: 'career', seed });
  w.money = 1e15;
  return w;
}

function addUnit(w: World, equipmentId = TRUCK, state: UnitState = 'idle', condition = 1): Unit {
  const u: Unit = {
    id: w.nextId++,
    equipmentId,
    ...newUnitName(w, equipmentId),
    state,
    pos: { x: 0, z: 0 },
    heading: 0,
    condition,
    hoursUsed: 0,
    boughtAt: 0,
  };
  w.units.push(u);
  return u;
}

/** Runs the maintenance system for seconds of game time, as stepWorld would (one call). */
function advance(w: World, seconds: number): void {
  maintenance(w, seconds);
  w.gameTime += seconds;
}

/** Runs the maintenance system second by second, like the game. */
function steps(w: World, seconds: number): void {
  for (let i = 0; i < seconds; i++) advance(w, 1);
}

const total = (w: World, kind: string) =>
  w.ledger.filter((e) => e.kind === kind).reduce((n, e) => n + e.amount, 0);

describe('condition', () => {
  it('drops with every hour a unit runs, and a little with age', () => {
    const w = world();
    const working = addUnit(w, TRUCK, 'working');
    const traveling = addUnit(w, TRUCK, 'traveling');
    const idle = addUnit(w);
    steps(w, SECONDS_PER_HOUR);
    const aging = RULES.agingPerDay / 24;
    expect(working.condition).toBeCloseTo(1 - RULES.wearPerHour - aging, 9);
    expect(traveling.condition).toBeCloseTo(working.condition, 12);
    expect(idle.condition).toBeCloseTo(1 - aging, 9);
    expect(working.hoursUsed).toBeCloseTo(1, 9);
    expect(working.riskS).toBe(SECONDS_PER_HOUR);
    expect(idle.hoursUsed).toBe(0);
    expect(idle.riskS).toBeUndefined();
  });

  it('wears faster when the unit is old', () => {
    const w = world();
    w.gameTime = 10 * YEAR; // the truck's whole life span
    const fresh = addUnit(w, TRUCK, 'working');
    fresh.boughtAt = w.gameTime;
    const old = addUnit(w, TRUCK, 'working');
    expect(ageRatio(old, w.gameTime)).toBe(1);
    advance(w, SECONDS_PER_HOUR);
    const aging = RULES.agingPerDay / 24;
    expect(1 - fresh.condition - aging).toBeCloseTo(RULES.wearPerHour, 9);
    expect(1 - old.condition - aging).toBeCloseTo(RULES.wearPerHour * (1 + RULES.ageWearFactor), 9);
  });

  it('never drops below 0', () => {
    const w = world();
    const u = addUnit(w, TRUCK, 'working', 0.001);
    advance(w, SECONDS_PER_DAY);
    expect(u.condition).toBe(0);
  });

  it('does not change for units not yet at the terminal, broken, or being serviced', () => {
    const w = world();
    const states: UnitState[] = ['onOrder', 'delivering', 'broken'];
    const units = states.map((s) => addUnit(w, TRUCK, s, 0.6));
    advance(w, SECONDS_PER_DAY);
    expect(units.map((u) => u.condition)).toEqual([0.6, 0.6, 0.6]);
  });
});

describe('chance of a fault', () => {
  it('climbs fast as the condition drops, and with age', () => {
    const c = RULES.breakdownPerHour;
    expect(faultChancePerHour(c, 1, 0)).toBeCloseTo(c.new, 12);
    expect(faultChancePerHour(c, 0, 0)).toBeCloseTo(c.new + c.worn, 12);
    const byCondition = [1, 0.8, 0.6, 0.4, 0.2, 0].map((k) => faultChancePerHour(c, k, 0));
    for (let i = 1; i < byCondition.length; i++) {
      expect(byCondition[i]).toBeGreaterThan(byCondition[i - 1]!);
    }
    // The drop from 0.4 to 0.2 adds more than the drop from 1 to 0.8.
    expect(byCondition[4]! - byCondition[3]!).toBeGreaterThan(byCondition[1]! - byCondition[0]!);
    expect(faultChancePerHour(c, 0.5, 1)).toBeCloseTo(
      faultChancePerHour(c, 0.5, 0) * (1 + RULES.ageRiskFactor),
      12,
    );
    // An accident is much rarer than a breakdown.
    expect(faultChancePerHour(RULES.accidentPerHour, 0.5, 0)).toBeLessThan(
      faultChancePerHour(c, 0.5, 0) / 5,
    );
  });

  it('adds up over the hours run', () => {
    expect(chanceOver(0.01, 0)).toBe(0);
    expect(chanceOver(0.01, SECONDS_PER_HOUR)).toBeCloseTo(0.01, 12);
    expect(chanceOver(0.01, 2 * SECONDS_PER_HOUR)).toBeCloseTo(1 - 0.99 * 0.99, 12);
    expect(chanceOver(2, SECONDS_PER_HOUR)).toBe(1);
  });

  it('with a fixed seed: worn units break down far more often than new ones', () => {
    const n = 1000;
    const hours = 12;
    /** Faults among n units of one condition, each after hours of running. */
    const faultsAt = (condition: number) => {
      const w = world(2024);
      for (let i = 0; i < n; i++) {
        const u = addUnit(w, TRUCK, 'idle', condition);
        u.riskS = hours * SECONDS_PER_HOUR;
      }
      advance(w, 1);
      return w.units.filter((u) => u.state === 'broken').length;
    };
    const conditions = [1, 0.75, 0.5, 0.25, 0];
    const counts = conditions.map(faultsAt);
    for (let i = 1; i < counts.length; i++) expect(counts[i]).toBeGreaterThan(counts[i - 1]!);
    // Close to the chance (the seed is fixed, so this never flickers).
    conditions.forEach((k, i) => {
      const p =
        1 -
        (1 - chanceOver(faultChancePerHour(RULES.breakdownPerHour, k, 0), hours * 3600)) *
          (1 - chanceOver(faultChancePerHour(RULES.accidentPerHour, k, 0), hours * 3600));
      expect(Math.abs(counts[i]! - p * n)).toBeLessThan(Math.max(6, 0.3 * p * n));
    });
    expect(counts[4]!).toBeGreaterThan(10 * counts[0]!);
  });

  it('with a fixed seed: units never serviced fail far more often than units serviced every 3 days', () => {
    /** Units that failed within 30 game days of 12 working hours a day. */
    const failedIn30Days = (serviceEveryDays: number | null) => {
      const w = world(77);
      for (let i = 0; i < 300; i++) addUnit(w);
      for (let day = 0; day < 30; day++) {
        let rest = SECONDS_PER_DAY;
        if (serviceEveryDays && day > 0 && day % serviceEveryDays === 0) {
          for (const u of w.units) {
            if (u.state === 'idle')
              expect(applyCommand(w, { type: 'scheduleService', unitId: u.id }).ok).toBe(true);
          }
          advance(w, RULES.serviceH * SECONDS_PER_HOUR);
          rest -= RULES.serviceH * SECONDS_PER_HOUR;
        }
        const crew = w.units.filter((u) => u.state === 'idle');
        for (const u of crew) u.state = 'working';
        for (let h = 0; h < 12; h++) advance(w, SECONDS_PER_HOUR);
        for (const u of crew) u.state = 'idle';
        advance(w, 1); // free again: the faults are drawn
        advance(w, rest - 12 * SECONDS_PER_HOUR - 1);
      }
      // Broken units stay broken here (no repairs), so each counts once.
      return w.units.filter((u) => u.state === 'broken').length;
    };
    const neglected = failedIn30Days(null);
    const serviced = failedIn30Days(3);
    expect(neglected).toBeGreaterThan(200); // most of the 300
    expect(neglected).toBeGreaterThan(2 * serviced);
  });
});

describe('faults', () => {
  it('are drawn only once the unit is free, so nothing is dropped mid-job', () => {
    const w = world();
    const u = addUnit(w, TRUCK, 'working', 0);
    u.jobId = 99;
    u.riskS = 1_000 * SECONDS_PER_HOUR; // sure to fail once drawn
    const rng = w.rng.getState();
    advance(w, 1);
    expect(u.state).toBe('working');
    expect(w.rng.getState()).toBe(rng); // nothing drawn
    u.state = 'idle'; // the job is done, but the unit still has it
    advance(w, 1);
    expect(u.state).toBe('idle');
    delete u.jobId;
    advance(w, 1);
    expect(u.state).toBe('broken');
    expect(u.riskS).toBeUndefined();
  });

  it('a crane with containers on their way to it for loading is not free', () => {
    const w = world();
    const crane = addUnit(w, HMC);
    expect(isFree(w, crane)).toBe(true);
    w.jobs.push({ id: 5, kind: 'load', containerId: 6, stage: 'toBlock', craneId: crane.id });
    expect(isFree(w, crane)).toBe(false);
    const tug = addUnit(w, 'tug-asd-28');
    tug.tugTask = { kind: 'escort', shipId: 3 };
    expect(isFree(w, tug)).toBe(false);
  });

  it('a unit that did not run since its last check draws nothing', () => {
    const w = world();
    addUnit(w, TRUCK, 'idle', 0);
    const rng = w.rng.getState();
    advance(w, SECONDS_PER_DAY);
    expect(w.rng.getState()).toBe(rng);
  });

  it('a breakdown stops the unit, sends an event, and is kept for the reputation', () => {
    const w = world();
    w.gameTime = 5000;
    const u = addUnit(w, TRUCK, 'idle', 0.35);
    u.serviceAsked = true;
    const money = w.money;
    fail(w, u, 'breakdown');
    expect(u).toMatchObject({ state: 'broken', fault: 'breakdown' });
    expect(u.serviceAsked).toBeUndefined(); // the repair services it too
    expect(w.events).toEqual([{ type: 'breakdown', unitId: u.id }]);
    expect(w.incidents).toEqual([
      { kind: 'breakdown', unitId: u.id, equipmentId: TRUCK, at: 5000, condition: 0.35, fine: 0 },
    ]);
    expect(w.money).toBe(money);
  });

  it('a work accident also costs the government fine (ledger: penalty)', () => {
    const w = world();
    const u = addUnit(w, HMC, 'idle', 0.1);
    const money = w.money;
    fail(w, u, 'accident');
    expect(u).toMatchObject({ state: 'broken', fault: 'accident' });
    expect(w.events).toEqual([{ type: 'accident', unitId: u.id }]);
    expect(w.incidents[0]!.fine).toBe(PRICES.maintenance.accidentFine);
    expect(w.money).toBe(money - PRICES.maintenance.accidentFine);
    expect(total(w, 'penalty')).toBe(-PRICES.maintenance.accidentFine);
  });

  it(`keeps the last ${MAX_INCIDENTS} incidents`, () => {
    const w = world();
    const u = addUnit(w);
    for (let i = 0; i < MAX_INCIDENTS + 5; i++) {
      w.gameTime = i;
      fail(w, u, 'breakdown');
    }
    expect(w.incidents).toHaveLength(MAX_INCIDENTS);
    expect(w.incidents[0]!.at).toBe(5);
  });

  it('a broken unit stays broken until it is repaired', () => {
    const w = world();
    const u = addUnit(w);
    fail(w, u, 'breakdown');
    advance(w, 30 * SECONDS_PER_DAY);
    expect(u.state).toBe('broken');
  });
});

describe('service', () => {
  it('starts at once on a free unit: paid, stops for serviceH, then the condition is back', () => {
    const w = world();
    w.gameTime = 1000;
    const u = addUnit(w, HMC, 'idle', 0.4);
    u.riskS = 7200;
    const money = w.money;
    expect(applyCommand(w, { type: 'scheduleService', unitId: u.id })).toEqual({ ok: true });
    const cost = equipmentPrice(PRICES, HMC).servicePrice; // new: no age factor
    expect(w.money).toBe(money - cost);
    expect(total(w, 'maintenance')).toBe(-cost);
    expect(u).toMatchObject({ state: 'inService', serviceUntil: 1000 + RULES.serviceH * 3600 });
    expect(u.riskS).toBeUndefined();
    steps(w, RULES.serviceH * 3600 - 1);
    expect(u.state).toBe('inService');
    expect(u.condition).toBe(0.4);
    advance(w, 1);
    expect(u.state).toBe('idle');
    expect(u.condition).toBe(1);
    expect(u.serviceUntil).toBeUndefined();
  });

  it('waits for a busy unit: it takes no new work, and starts once the unit is free', () => {
    const w = world();
    const u = addUnit(w, TRUCK, 'working', 0.5);
    u.jobId = 3;
    const money = w.money;
    expect(applyCommand(w, { type: 'scheduleService', unitId: u.id }).ok).toBe(true);
    expect(u.serviceAsked).toBe(true);
    expect(takesWork(u)).toBe(false);
    expect(w.money).toBe(money); // paid when it starts
    advance(w, 60);
    expect(u.state).toBe('working');
    u.state = 'idle';
    delete u.jobId;
    advance(w, 1);
    expect(u.state).toBe('inService');
    expect(u.serviceAsked).toBeUndefined();
    expect(w.money).toBeLessThan(money);
  });

  it('repairs a broken unit at once, at the repair price and time (longer after an accident)', () => {
    const w = world();
    const broken = addUnit(w, TRUCK, 'idle', 0.2);
    const crashed = addUnit(w, TRUCK, 'idle', 0.2);
    fail(w, broken, 'breakdown');
    fail(w, crashed, 'accident');
    expect(applyCommand(w, { type: 'scheduleService', unitId: broken.id }).ok).toBe(true);
    expect(applyCommand(w, { type: 'scheduleService', unitId: crashed.id }).ok).toBe(true);
    expect(total(w, 'repair')).toBe(-2 * equipmentPrice(PRICES, TRUCK).repairPrice);
    expect(total(w, 'maintenance')).toBe(0);
    expect(broken).toMatchObject({ state: 'inService', fault: 'breakdown' });
    expect(broken.serviceUntil).toBe(RULES.repairH * 3600);
    expect(crashed.serviceUntil).toBe(RULES.accidentRepairH * 3600);
    advance(w, RULES.repairH * 3600 - 1);
    expect(broken.state).toBe('inService');
    advance(w, 1);
    expect(broken.state).toBe('idle');
    expect(broken.condition).toBe(1); // done on its first day: as new
    expect(broken.fault).toBeUndefined();
    expect(crashed.state).toBe('inService');
    advance(w, (RULES.accidentRepairH - RULES.repairH) * 3600);
    expect(crashed.state).toBe('idle');
  });

  it('costs more, and restores less, as the unit gets older', () => {
    const w = world();
    const u = addUnit(w, TRUCK, 'idle', 0.3);
    const base = equipmentPrice(PRICES, TRUCK);
    expect(serviceCost(u, 0, 'service')).toBe(base.servicePrice);
    // Half its life span: whole days are counted.
    const half = 5 * YEAR;
    expect(ageRatio(u, half + SECONDS_PER_DAY - 1)).toBe(0.5);
    expect(serviceCost(u, half, 'service')).toBe(
      Math.round((base.servicePrice * (1 + 0.5 * PRICES.maintenance.costAgeFactor)) / 1000) * 1000,
    );
    expect(serviceCost(u, half, 'repair')).toBeGreaterThan(base.repairPrice);
    expect(serviceCondition(0)).toBe(1);
    expect(serviceCondition(0.5)).toBeCloseTo(1 - 0.5 * RULES.serviceAgeLoss, 12);
    w.gameTime = half;
    applyCommand(w, { type: 'scheduleService', unitId: u.id });
    advance(w, RULES.serviceH * 3600);
    expect(u.state).toBe('idle');
    expect(u.condition).toBeCloseTo(serviceCondition(0.5), 12);
  });

  it('never lowers the condition of a unit in better shape than its age allows', () => {
    const w = world();
    w.gameTime = 10 * YEAR;
    const u = addUnit(w, TRUCK, 'idle', 0.9);
    applyCommand(w, { type: 'scheduleService', unitId: u.id });
    advance(w, RULES.serviceH * 3600 + 1);
    expect(u.condition).toBeGreaterThan(0.89);
  });

  it('is refused, with the reason, when it cannot be done', () => {
    const w = world();
    const reason = (unitId: number) => {
      const r = applyCommand(w, { type: 'scheduleService', unitId });
      return r.ok ? null : r.reason;
    };
    expect(reason(999)).toBe('Alat tidak ditemukan.');
    expect(reason(addUnit(w, TRUCK, 'delivering').id)).toBe('Alat ini masih dalam pengiriman.');
    const busy = addUnit(w, TRUCK, 'working');
    expect(reason(busy.id)).toBeNull();
    expect(reason(busy.id)).toBe('Servis alat ini sudah dijadwalkan.');
    const serviced = addUnit(w);
    expect(reason(serviced.id)).toBeNull();
    expect(reason(serviced.id)).toBe('Alat ini sedang diservis.');
    const broken = addUnit(w);
    fail(w, broken, 'breakdown');
    expect(reason(broken.id)).toBeNull();
    expect(reason(broken.id)).toBe('Alat ini sedang diperbaiki.');
    w.money = 1000;
    expect(reason(addUnit(w).id)).toMatch(/^Uang tidak cukup: butuh Rp/);
  });

  it('a unit being serviced or broken pays no running cost', () => {
    const w = world();
    const u = addUnit(w, HMC);
    fail(w, u, 'breakdown');
    for (let i = 0; i < SECONDS_PER_HOUR; i++) {
      advance(w, 1);
    }
    expect(w.opCostDue).toBe(0);
  });
});

describe('fleet view', () => {
  it('shows condition, age, hours, service, and fault, rounded; incidents newest first', () => {
    const w = world();
    w.gameTime = 3 * SECONDS_PER_DAY + 100;
    const u = addUnit(w, HMC, 'idle', 0.4567);
    u.hoursUsed = 12.8;
    const v = addUnit(w, TRUCK, 'working');
    v.serviceAsked = true;
    fail(w, u, 'breakdown');
    w.gameTime += 10;
    fail(w, v, 'accident');
    const fleet = buildSnapshot(w).fleet!;
    expect(fleet.units[0]).toMatchObject({
      id: u.id,
      state: 'broken',
      conditionPct: 46,
      hoursUsed: 12,
      ageDays: 3,
      lifeDays: 25 * 365,
      serviceAsked: false,
      serviceUntil: null,
      fault: 'breakdown',
      serviceCost: serviceCost(u, w.gameTime, 'repair'),
    });
    expect(fleet.incidents.map((x) => x.unitId)).toEqual([v.id, u.id]);
    expect(buildSnapshot(w).fleet).toBeNull(); // nothing changed
  });
});
