import { describe, expect, it } from 'vitest';
import { equipmentPrice } from '../../shared/prices';
import { SECONDS_PER_DAY, SECONDS_PER_HOUR } from '../../shared/time';
import type { Container, Ship, Unit, UnitState } from '../../shared/types';
import equipmentJson from '../../data/equipment.json';
import { applyCommand } from '../commands';
import { PRICES } from '../prices';
import { buildSnapshot } from '../snapshot';
import { seaWorld } from '../testing/terminal';
import { createWorld, type World } from '../world';
import {
  LEDGER_DAYS,
  berthFee,
  earnBerthFee,
  earnStevedoring,
  earnStorage,
  economy,
  financeView,
  post,
  storageFee,
} from './economy';
import { shipClassOf } from './ships';
import { equipmentItem } from '../equipment';

function world(): World {
  return createWorld({ mapId: 'test', mode: 'career', seed: 1 });
}

function container(size: 20 | 40, arrivedAt?: number): Container {
  return {
    id: 1,
    code: 'TEST 000001 0',
    size,
    highCube: false,
    weightT: 10,
    flow: 'import',
    lineId: 'x',
    contractId: 0,
    loc: { at: 'unit', unitId: 2 },
    ...(arrivedAt !== undefined && { arrivedAt }),
  };
}

function unit(id: number, equipmentId: string, state: UnitState): Unit {
  return {
    id,
    equipmentId,
    kind: equipmentItem(equipmentId)!.kind,
    name: `Alat ${id}`,
    state,
    pos: { x: 0, z: 0 },
    heading: 0,
    condition: 1,
    hoursUsed: 0,
    boughtAt: 0,
  };
}

/** The ledger total of one kind over every day. */
const total = (w: World, kind: string) =>
  w.ledger.filter((e) => e.kind === kind).reduce((n, e) => n + e.amount, 0);

describe('prices', () => {
  it('starts a new game with Rp 1 trillion', () => {
    expect(PRICES.startingMoney).toBe(1_000_000_000_000);
    expect(world().money).toBe(PRICES.startingMoney);
  });

  it('has a price for every item of equipment.json, and only for those', () => {
    const ids = equipmentJson.items.map((i) => i.id).sort();
    for (const id of ids) {
      const p = equipmentPrice(PRICES, id);
      expect(p.price).toBeGreaterThan(0);
      // A service is cheaper than a repair, and both far below the price.
      expect(p.servicePrice).toBeGreaterThan(0);
      expect(p.repairPrice).toBeGreaterThan(p.servicePrice);
      expect(p.repairPrice).toBeLessThan(p.price);
    }
    expect(Object.keys(PRICES.equipment).sort()).toEqual(ids);
    expect(equipmentPrice(PRICES, 'unknown-item')).toEqual({
      price: 0,
      opCostPerHour: 0,
      servicePrice: 0,
      repairPrice: 0,
    });
  });
});

describe('ledger', () => {
  it('adds money of one kind on one day into one line', () => {
    const w = world();
    post(w, 'stevedoring', 1000);
    post(w, 'stevedoring', 500);
    post(w, 'build', -300);
    expect(w.ledger).toEqual([
      { day: 0, kind: 'stevedoring', amount: 1500 },
      { day: 0, kind: 'build', amount: -300 },
    ]);
    expect(w.money).toBe(PRICES.startingMoney + 1200);
    w.gameTime = SECONDS_PER_DAY;
    post(w, 'stevedoring', 7);
    expect(w.ledger.at(-1)).toEqual({ day: 1, kind: 'stevedoring', amount: 7 });
  });

  it(`keeps only the last ${LEDGER_DAYS} days`, () => {
    const w = world();
    for (let d = 0; d < LEDGER_DAYS + 5; d++) {
      w.gameTime = d * SECONDS_PER_DAY;
      post(w, 'storage', 10);
    }
    expect(w.ledger).toHaveLength(LEDGER_DAYS);
    expect(w.ledger[0]!.day).toBe(5);
  });

  it('sums today and the period for the finance screen, income first', () => {
    const w = world();
    post(w, 'berth', 100);
    w.gameTime = 3 * SECONDS_PER_DAY;
    post(w, 'berth', 40);
    post(w, 'operations', -25);
    const view = financeView(w);
    expect(view.day).toBe(3);
    expect(view.rows.map((r) => r.kind)).toEqual([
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
    ]);
    expect(view.rows.find((r) => r.kind === 'berth')).toEqual({
      kind: 'berth',
      today: 40,
      period: 140,
    });
    expect(view.rows.find((r) => r.kind === 'operations')!.today).toBe(-25);
  });

  it('sends the finance view once, in the next snapshot after a change', () => {
    const w = world();
    expect(buildSnapshot(w).finance).toBeNull();
    post(w, 'stevedoring', 1000);
    expect(buildSnapshot(w).finance?.rows[0]!.today).toBe(1000);
    expect(buildSnapshot(w).finance).toBeNull();
  });
});

describe('stevedoring', () => {
  it('earns the box rate, more for a 40 ft container', () => {
    const w = world();
    earnStevedoring(w, container(20));
    earnStevedoring(w, container(40));
    expect(PRICES.tariffs.stevedoringPerBox[40]).toBeGreaterThan(
      PRICES.tariffs.stevedoringPerBox[20],
    );
    expect(total(w, 'stevedoring')).toBe(
      PRICES.tariffs.stevedoringPerBox[20] + PRICES.tariffs.stevedoringPerBox[40],
    );
    expect(w.money).toBe(PRICES.startingMoney + total(w, 'stevedoring'));
  });
});

describe('storage', () => {
  const day = SECONDS_PER_DAY;
  const free = PRICES.tariffs.storageFreeDays;
  const rate = PRICES.tariffs.storagePerTeuDay;

  it('is free for the first days', () => {
    expect(storageFee(container(20), 0)).toBe(0);
    expect(storageFee(container(20), free * day)).toBe(0);
  });

  it('charges per TEU per started day after the free days', () => {
    expect(storageFee(container(20), free * day + 1)).toBe(rate);
    expect(storageFee(container(40), free * day + 1)).toBe(2 * rate);
    expect(storageFee(container(20), (free + 3) * day)).toBe(3 * rate);
  });

  it('is paid when the container leaves the yard', () => {
    const w = world();
    w.gameTime = (free + 2) * day;
    earnStorage(w, container(40, 0));
    expect(total(w, 'storage')).toBe(2 * 2 * rate);
    earnStorage(w, container(40)); // never stacked: nothing to pay
    expect(total(w, 'storage')).toBe(2 * 2 * rate);
  });
});

describe('berth fee', () => {
  it('charges per meter of ship length per started hour', () => {
    const rate = PRICES.tariffs.berthPerMeterHour;
    expect(berthFee(150, 0)).toBe(0);
    expect(berthFee(150, 1)).toBe(150 * rate);
    expect(berthFee(150, SECONDS_PER_HOUR)).toBe(150 * rate);
    expect(berthFee(150, 10 * SECONDS_PER_HOUR + 1)).toBe(11 * 150 * rate);
  });

  it('is paid for the time the ship lay at the quay', () => {
    const w = world();
    const ship: Ship = {
      id: 5,
      classId: 'feeder-1000',
      lineId: 'x',
      contractId: 0,
      kind: 'ship',
      name: 'Feeder 1',
      state: 'berthed',
      pos: { x: 0, z: 0 },
      heading: 0,
      route: [],
      berthedSince: 1000,
    };
    w.gameTime = 1000 + 5 * SECONDS_PER_HOUR;
    earnBerthFee(w, ship);
    expect(total(w, 'berth')).toBe(berthFee(shipClassOf('feeder-1000')!.lengthM, 5 * 3600));
  });
});

describe('operations', () => {
  it('pays the running cost of working and traveling units every game hour', () => {
    const w = world();
    w.units = [
      unit(1, 'hmc-lhm-420', 'working'),
      unit(2, 'terminal-truck', 'traveling'),
      unit(3, 'tug-asd-28', 'idle'), // standing still: free
      unit(4, 'rtg-6-1', 'delivering'), // still the dealer's
    ];
    const perHour =
      equipmentPrice(PRICES, 'hmc-lhm-420').opCostPerHour +
      equipmentPrice(PRICES, 'terminal-truck').opCostPerHour;
    // Only the economy system: the other systems would send the units somewhere.
    const step = () => {
      economy(w, 1);
      w.gameTime += 1;
    };
    for (let i = 0; i < SECONDS_PER_HOUR - 1; i++) step();
    expect(total(w, 'operations')).toBe(0); // added up, not paid yet
    step();
    expect(total(w, 'operations')).toBe(-perHour);
    expect(w.opCostDue).toBe(0);
    expect(w.money).toBe(PRICES.startingMoney - perHour);
  });

  it('keeps the part of a rupiah that is not paid yet', () => {
    const w = world();
    w.units = [unit(1, 'hmc-lhm-420', 'working')];
    for (let i = 0; i < 1800; i++) economy(w, 1);
    expect(w.opCostDue).toBe(equipmentPrice(PRICES, 'hmc-lhm-420').opCostPerHour * 1800);
  });
});

describe('costs', () => {
  it('buying equipment pays its price into the ledger', () => {
    const w = seaWorld();
    const money = w.money;
    const result = applyCommand(w, {
      type: 'buyEquipment',
      equipmentId: 'reach-stacker-45',
      count: 2,
    });
    expect(result.ok).toBe(true);
    const cost = 2 * equipmentPrice(PRICES, 'reach-stacker-45').price;
    expect(total(w, 'equipment')).toBe(-cost);
    expect(w.money).toBe(money - cost);
  });

  it('refuses to buy without enough money, and says how much is needed', () => {
    const w = seaWorld();
    w.money = 1_000_000;
    const result = applyCommand(w, { type: 'buyEquipment', equipmentId: 'hmc-lhm-420', count: 1 });
    expect(result).toEqual({
      ok: false,
      reason: 'Uang tidak cukup: butuh Rp 80.000.000.000, ada Rp 1.000.000.',
    });
    expect(w.ledger).toEqual([]);
  });

  it('building pays the plan cost into the ledger', () => {
    const w = seaWorld();
    const money = w.money;
    const result = applyCommand(w, {
      type: 'applyPlan',
      plan: {
        items: [
          {
            key: 1,
            action: 'build',
            shape: {
              type: 'testBox',
              center: { x: 1000, z: -1500 },
              rotation: 0,
              lengthM: 20,
              widthM: 10,
            },
          },
        ],
      },
    });
    expect(result.ok).toBe(true);
    expect(total(w, 'build')).toBe(-200 * PRICES.buildCost.testBoxPerM2);
    expect(w.money).toBe(money - 200 * PRICES.buildCost.testBoxPerM2);
  });
});
