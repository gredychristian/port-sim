import { describe, expect, it } from 'vitest';
import { pointInPolygon, rectCorners } from '../../shared/geometry';
import { equipmentPrice } from '../../shared/prices';
import { flatHeightmap } from '../../shared/terrain/heightmap';
import type { EquipmentOrder, Ship } from '../../shared/types';
import rules from '../../data/rules.json';
import { applyCommand } from '../commands';
import { equipmentItem } from '../equipment';
import { PRICES } from '../prices';
import { seaOf } from '../sea';
import { QUAY, build, runTo, runUntil, seaWorld } from '../testing/terminal';
import type { World } from '../world';
import { UNLOAD_S, batchDueAt, buyEquipment, dueUnits, leadS } from './deliveries';
import { MAX_ANCHOR_WAIT_S, spawnShip } from './ships';
import { dispatchTug, tugHome } from './tugs';

const HOUR = 3600;
const GAP_S = rules.deliveries.batchGapH * HOUR;

function buy(w: World, equipmentId: string, count: number): EquipmentOrder {
  const result = buyEquipment(w, equipmentId, count);
  if (!result.ok) throw new Error(result.reason);
  return w.orders.find((o) => o.id === result.id)!;
}

const carrier = (w: World): Ship | undefined => w.ships.find((s) => s.cargo);

describe('buying equipment', () => {
  it('makes an order and pays for it', () => {
    const w = seaWorld();
    const money = w.money;
    const result = applyCommand(w, {
      type: 'buyEquipment',
      equipmentId: 'terminal-truck',
      count: 3,
    });
    expect(result).toEqual({ ok: true, id: expect.any(Number) });
    expect(w.orders).toEqual([
      {
        id: result.ok ? result.id : 0,
        equipmentId: 'terminal-truck',
        count: 3,
        orderedAt: 0,
        sent: 0,
      },
    ]);
    expect(w.money).toBe(money - 3 * equipmentPrice(PRICES, 'terminal-truck').price);
  });

  it('refuses unknown equipment and a wrong count', () => {
    const w = seaWorld();
    const reason = (id: string, count: number) => {
      const r = buyEquipment(w, id, count);
      return r.ok ? null : r.reason;
    };
    expect(reason('crane-x', 1)).toMatch(/tidak dikenal/);
    expect(reason('terminal-truck', 0)).toMatch(/^Jumlah harus 1 sampai/);
    expect(reason('terminal-truck', 1.5)).toMatch(/^Jumlah harus/);
    expect(reason('terminal-truck', rules.deliveries.maxPerOrder + 1)).toMatch(/^Jumlah harus/);
    expect(w.orders).toEqual([]);
  });
});

describe('lead time and batches', () => {
  it('sends nothing before the lead time, then a batch every batchGapH', () => {
    const w = seaWorld();
    const item = equipmentItem('terminal-truck')!; // batch 4
    w.gameTime = 1000;
    const order = buy(w, 'terminal-truck', 10);
    const lead = leadS(item);
    expect(lead).toBe(Math.round(item.delivery.leadDays * 86400));
    expect(batchDueAt(order, item, 0)).toBe(1000 + lead);
    const dueAt = (t: number) => {
      w.gameTime = t;
      return dueUnits(w, order);
    };
    expect(dueAt(1000 + lead - 1)).toBe(0);
    expect(dueAt(1000 + lead)).toBe(4);
    expect(dueAt(1000 + lead + GAP_S - 1)).toBe(4);
    expect(dueAt(1000 + lead + GAP_S)).toBe(8);
    expect(dueAt(1000 + lead + 2 * GAP_S)).toBe(10); // the last batch has only 2
    expect(dueAt(1000 + lead + 10 * GAP_S)).toBe(10);
  });
});

describe('by sea: a carrier', () => {
  it('comes after the lead time, berths without a tugboat, unloads onto the quay, and leaves', () => {
    const w = seaWorld();
    const [quayId] = build(w, QUAY);
    const order = buy(w, 'hmc-lhm-420', 1);
    const lead = leadS(equipmentItem('hmc-lhm-420')!);

    runTo(w, lead);
    expect(carrier(w)).toBeUndefined();
    runUntil(w, () => carrier(w) !== undefined, 5);
    const ship = carrier(w)!;
    expect(ship.cargo).toEqual({ equipmentId: 'hmc-lhm-420', count: 1, unloaded: 0, boughtAt: 0 });
    expect(ship.state).toBe('approaching');
    expect(w.orders).not.toContain(order); // all units on their way

    runUntil(w, () => ship.state === 'berthed');
    expect(ship.berthId).toBe(quayId);
    expect(ship.tugId).toBeUndefined();
    expect(w.units).toEqual([]); // no tugboat anywhere
    const berthedAt = w.gameTime;

    runUntil(w, () => w.units.length === 1);
    expect(w.gameTime - berthedAt).toBe(UNLOAD_S);
    const hmc = w.units[0]!;
    expect(hmc).toMatchObject({ equipmentId: 'hmc-lhm-420', state: 'idle', boughtAt: 0 });
    expect(hmc.post).toBeUndefined();
    const quayPoly = rectCorners(QUAY.center, QUAY.rotation, QUAY.lengthM, QUAY.widthM);
    expect(pointInPolygon(hmc.pos, quayPoly)).toBe(true);
    expect(w.events).toContainEqual({ type: 'equipmentDelivered', unitId: hmc.id });

    // Empty, it pulls off and sails out of the map; the quay is free again.
    expect(ship.cargo!.count).toBe(0);
    runUntil(w, () => !w.ships.includes(ship));
    expect(w.ships).toEqual([]);
  });

  it('waits at anchor for a quay as long as it takes, and refuses a tugboat', () => {
    const w = seaWorld();
    buy(w, 'rtg-6-1', 2); // one carrier with both
    runUntil(w, () => carrier(w)?.state === 'anchored');
    const ship = carrier(w)!;
    expect(ship.cargo!.count).toBe(2);
    expect(dispatchTug(w, ship.id)).toEqual({
      ok: false,
      reason: 'Kapal angkut alat sandar sendiri, tanpa tugboat.',
    });

    runTo(w, w.gameTime + MAX_ANCHOR_WAIT_S + 10 * HOUR);
    expect(ship.state).toBe('anchored');
    expect(ship.leftAngry).toBeUndefined();

    build(w, QUAY);
    runUntil(w, () => w.units.length === 2);
    expect(w.units.map((u) => u.equipmentId)).toEqual(['rtg-6-1', 'rtg-6-1']);
    // Side by side on the quay, not on top of each other.
    const [a, b] = w.units;
    expect(Math.hypot(a!.pos.x - b!.pos.x, a!.pos.z - b!.pos.z)).toBeGreaterThanOrEqual(12);
  });

  it('waits at the dealer while the map has no open sea', () => {
    const w = seaWorld();
    w.map = { ...w.map!, terrain: flatHeightmap(5) }; // all land
    const order = buy(w, 'hmc-lhm-420', 1);
    runTo(w, leadS(equipmentItem('hmc-lhm-420')!) + 10);
    expect(w.ships).toEqual([]);
    expect(order.sent).toBe(0);
    expect(w.orders).toEqual([order]);
  });
});

describe('a tugboat sails in by itself', () => {
  it('appears at the map edge after the lead time and becomes idle at its base', () => {
    const w = seaWorld();
    buy(w, 'tug-asd-28', 1);
    runTo(w, leadS(equipmentItem('tug-asd-28')!) + 1);
    expect(w.units).toHaveLength(1);
    const tug = w.units[0]!;
    expect(tug.state).toBe('delivering');
    expect(tug.pos).toEqual(seaOf(w)!.entry); // at the sea's entry on the map edge

    // Not free to fetch a ship until it has arrived.
    const ship = spawnShip(w, {
      classId: 'feeder-1700',
      lineId: 'kencana',
      name: 'MV Uji',
      contractId: 0,
    });
    if (typeof ship === 'string') throw new Error(ship);
    ship.state = 'anchored';
    ship.route = [];
    ship.anchoredSince = w.gameTime;
    build(w, QUAY);
    expect(dispatchTug(w, ship.id).ok).toBe(false);

    runUntil(w, () => tug.state === 'idle');
    expect(tug.pos).toEqual(tugHome(w, tug));
    expect(w.events).toContainEqual({ type: 'equipmentDelivered', unitId: tug.id });
    expect(dispatchTug(w, ship.id)).toEqual({ ok: true, id: tug.id });
  });
});
