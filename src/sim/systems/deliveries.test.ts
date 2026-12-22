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
import { QUAY, addUnit, build, runTo, runUntil, seaWorld } from '../testing/terminal';
import type { World } from '../world';
import { UNLOAD_S, batchDueAt, buyEquipment, cargoHeld, dueUnits, leadS } from './deliveries';
import { halfExtents, parkZone, quayLocal, quayParkSpot } from '../quayParking';
import { loadWorld, saveWorld } from '../save/serialize';
import { newUnitName } from '../naming';
import type { Unit } from '../../shared/types';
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

describe('a carrier brings many units (GDD 3.5.4.2)', () => {
  const RTG_BATCH = equipmentItem('rtg-6-1')!.delivery.batch;
  const HMC_BATCH = equipmentItem('hmc-lhm-420')!.delivery.batch;

  it('brings 6 RTGs on one carrier, 7 on two, 4 HMCs on one', () => {
    expect(RTG_BATCH).toBe(6);
    expect(HMC_BATCH).toBe(4);
    const one = seaWorld();
    buy(one, 'rtg-6-1', 6);
    runTo(one, leadS(equipmentItem('rtg-6-1')!) + 1);
    expect(one.ships.map((s) => s.cargo?.count)).toEqual([6]);

    const two = seaWorld();
    buy(two, 'rtg-6-1', 7);
    runTo(two, leadS(equipmentItem('rtg-6-1')!) + GAP_S + 1);
    expect(two.ships.map((s) => s.cargo?.count)).toEqual([6, 1]);
    expect(two.orders).toEqual([]);
  });

  it('parks every unit on the quay off the truck and HMC lanes, none on another', () => {
    const w = seaWorld();
    const [quayId] = build(w, QUAY);
    const quay = w.structures.find((x) => x.id === quayId)!;
    if (quay.type !== 'quay') throw new Error('not a quay');
    buy(w, 'rtg-6-1', 6);
    buy(w, 'hmc-lhm-420', 2);
    runUntil(w, () => w.units.length === 8, 600_000);
    const zone = parkZone(quay);
    const boxes = w.units.map((u) => ({ ...quayLocal(w, quay, u.pos), ...halfExtents(quay, u) }));
    for (const b of boxes) {
      // Inside the parking zone: past the cover row, before the return lane, on the straight part.
      expect(b.f - b.hf).toBeGreaterThanOrEqual(zone.f0 - 1e-6);
      expect(b.f + b.hf).toBeLessThanOrEqual(zone.f1 + 1e-6);
      expect(Math.abs(b.u) + b.hu).toBeLessThanOrEqual(zone.halfU + 1e-6);
    }
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!;
        const b = boxes[j]!;
        const apart =
          Math.abs(a.u - b.u) >= a.hu + b.hu + rules.quay.parkGapM - 1e-6 ||
          Math.abs(a.f - b.f) >= a.hf + b.hf + rules.quay.parkGapM - 1e-6;
        expect(apart, `${w.units[i]!.name} / ${w.units[j]!.name}`).toBe(true);
      }
    }
  });

  it('never parks a new unit on one posted elsewhere that has not left yet', () => {
    const w = seaWorld();
    const [quayId] = build(w, QUAY);
    const quay = w.structures.find((x) => x.id === quayId)!;
    if (quay.type !== 'quay') throw new Error('not a quay');
    buy(w, 'rtg-6-1', 2);
    runUntil(w, () => w.units.length === 1, 600_000);
    // Posted, but with no road to drive on it stays where it stands.
    const first = w.units[0]!;
    first.state = 'traveling';
    const spot = quayParkSpot(w, quay, { ...first, id: -1 }, quayLocal(w, quay, first.pos).u);
    expect(spot).not.toBeNull();
    const a = { ...quayLocal(w, quay, first.pos), ...halfExtents(quay, first) };
    const b = { ...quayLocal(w, quay, spot!.pos), ...halfExtents(quay, first, spot!.heading) };
    const apart = Math.abs(a.u - b.u) >= a.hu + b.hu || Math.abs(a.f - b.f) >= a.hf + b.hf;
    expect(apart).toBe(true);
  });

  it('keeps a unit on board while the quay has no room, says why, and unloads it once there is', () => {
    const w = seaWorld();
    const [quayId] = build(w, QUAY);
    const quay = w.structures.find((x) => x.id === quayId)!;
    if (quay.type !== 'quay') throw new Error('not a quay');
    // The parking zone full of RTGs already there.
    const fillers: Unit[] = [];
    for (;;) {
      const u: Unit = {
        id: w.nextId++,
        equipmentId: 'rtg-6-1',
        ...newUnitName(w, 'rtg-6-1'),
        state: 'idle',
        pos: { x: 0, z: 0 },
        heading: 0,
        condition: 1,
        hoursUsed: 0,
        boughtAt: 0,
      };
      const spot = quayParkSpot(w, quay, u, 0);
      if (!spot) break;
      u.pos = spot.pos;
      u.heading = spot.heading;
      w.units.push(u);
      fillers.push(u);
    }
    expect(fillers.length).toBeGreaterThan(3);
    buy(w, 'rtg-6-1', 1);
    runUntil(w, () => carrier(w)?.state === 'berthed', 600_000);
    const ship = carrier(w)!;
    runTo(w, w.gameTime + UNLOAD_S + 60);
    expect(ship.cargo!.count).toBe(1);
    expect(cargoHeld(w, ship)).toMatch(/^Tidak ada tempat parkir di Dermaga/);
    // Room again: the unit comes off (looked at again every jobs.retryS).
    w.units = w.units.filter((u) => u !== fillers[0]);
    runUntil(w, () => ship.cargo!.count === 0, rules.jobs.retryS + 1);
    expect(cargoHeld(w, ship)).toBeNull();
  });

  it('saved in the middle of the unloading, the loaded game goes on the same', () => {
    const w = seaWorld();
    build(w, QUAY);
    buy(w, 'rtg-6-1', 6);
    runUntil(w, () => w.units.length === 2, 600_000);
    runTo(w, w.gameTime + 600);
    const saved = saveWorld(w, 'x');
    const copy = loadWorld(saved);
    expect(saveWorld(copy, 'x')).toBe(saved);
    runTo(w, w.gameTime + 3 * HOUR);
    runTo(copy, copy.gameTime + 3 * HOUR);
    expect(w.units.length).toBe(5);
    expect(saveWorld(copy, 'x')).toBe(saveWorld(w, 'x'));
  });

  it('loads a version 25 save: a berthed carrier goes on at the old 2 h pace', () => {
    const w = seaWorld();
    build(w, QUAY);
    buy(w, 'rtg-6-1', 3);
    runUntil(w, () => w.units.length === 1, 600_000);
    const v25 = JSON.parse(saveWorld(w, 'x'));
    v25.version = 25;
    const raw = v25.ships.find((s: Ship) => s.cargo);
    delete raw.cargo.nextAt;
    const loaded = loadWorld(JSON.stringify(v25));
    const ship = carrier(loaded)!;
    expect(ship.cargo!.nextAt).toBe(ship.berthedSince! + 2 * 2 * HOUR);
    const json = saveWorld(loaded, 'x');
    expect(saveWorld(loadWorld(json), 'x')).toBe(json);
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
      classId: 'feeder-1000',
      lineId: 'kencana',
      name: 'MV Uji',
      contractId: 0,
    });
    if (typeof ship === 'string') throw new Error(ship);
    ship.state = 'anchored';
    ship.route = [];
    ship.anchoredSince = w.gameTime;
    const [quayId] = build(w, QUAY);
    addUnit(w, 'hmc-lhm-420', QUAY.center, { at: 'quay', quayId: quayId! }); // GDD 3.4.5.1
    expect(dispatchTug(w, ship.id).ok).toBe(false);

    runUntil(w, () => tug.state === 'idle');
    expect(tug.pos).toEqual(tugHome(w, tug));
    expect(w.events).toContainEqual({ type: 'equipmentDelivered', unitId: tug.id });
    expect(dispatchTug(w, ship.id)).toEqual({ ok: true, id: tug.id });
  });
});
