import { describe, expect, it } from 'vitest';
import type { PlanItem } from '../../shared/plan';
import { COAST_MAP } from '../../shared/testing/coastMap';
import type { MapPreset, QuayShape, Ship, Unit } from '../../shared/types';
import rules from '../../data/rules.json';
import { applyPlan } from '../build';
import { stepWorld } from '../clock';
import { applyCommand } from '../commands';
import { loadWorld, saveWorld } from '../save/serialize';
import { createWorld, type World } from '../world';
import { MAX_ANCHOR_WAIT_S, shipViews, spawnShip } from './ships';
import { TEMP_BERTH_S, addTug, chooseBerth, dispatchTug, tugBase, tugHome } from './tugs';

// COAST_MAP (land x 0..2000, z -2000..0; along the east coast 13 m deep
// north of z = -1000, 8 m south of it) with a lane and an anchorage.
const MAP: MapPreset = {
  ...COAST_MAP,
  anchorage: [{ center: [4000, -3500], radius: 800 }],
  shippingLane: [
    [4000, -14990],
    [4000, -6000],
    [4000, -3500],
  ],
};

const NORTH = Math.PI / 2;

/** A quay on the east coast, running north-south; its front faces east. */
const quay = (z: number, lengthM: number): QuayShape => ({
  type: 'quay',
  center: { x: 2000, z },
  rotation: NORTH,
  lengthM,
  widthM: 30,
});

function seaWorld(): World {
  const w = createWorld({ mapId: 'coast-test', mode: 'sandbox', seed: 3 });
  w.map = MAP;
  w.money = 1e12;
  return w;
}

let key = 0;
/** Builds quays through a plan, like the design mode. Returns their ids. */
function build(w: World, ...shapes: QuayShape[]): number[] {
  const first = w.nextId;
  const items: PlanItem[] = shapes.map((shape) => ({ key: ++key, action: 'build', shape }));
  const result = applyPlan(w, { items });
  if (!result.ok) throw new Error(result.reason);
  return shapes.map((_, i) => first + i);
}

/** A feeder (150 m, draft 9 m) already at anchor. */
function anchoredShip(w: World, name = 'MV Uji'): Ship {
  const s = spawnShip(w, { classId: 'feeder-1700', lineId: 'lembayung', name, contractId: 0 });
  if (typeof s === 'string') throw new Error(s);
  s.pos = { ...s.anchorSpot! };
  s.route = [];
  s.state = 'anchored';
  s.anchoredSince = w.gameTime;
  return s;
}

function tug(w: World): Unit {
  const t = addTug(w);
  if (typeof t === 'string') throw new Error(t);
  return t;
}

function runUntil(w: World, done: () => boolean, limit = 200_000): number {
  let n = 0;
  while (!done() && n < limit) {
    stepWorld(w);
    n++;
  }
  if (!done()) throw new Error(`not done after ${limit} steps`);
  return n;
}

const reasonOf = (r: ReturnType<typeof dispatchTug>) => (r.ok ? null : r.reason);
const FEEDER_NEED_M = 150 + rules.berth.safetyLengthM; // 180 m of quay

describe('berth choice', () => {
  it('needs a quay', () => {
    const w = seaWorld();
    expect(chooseBerth(w, anchoredShip(w))).toMatch(/^Belum ada dermaga/);
  });

  it('refuses a quay too short for the ship', () => {
    const w = seaWorld();
    build(w, quay(-1500, 150)); // 150 m < 150 + 30 m
    expect(chooseBerth(w, anchoredShip(w))).toBe(
      'Tidak ada dermaga yang cukup panjang untuk kapal ini (butuh sisi depan 180 m yang menghadap air).',
    );
  });

  it('in the MVP takes a quay over shallow water too (no depth rule)', () => {
    const w = seaWorld();
    // South of z = -1000 the water is 8 m deep, less than a feeder's 9 m draft.
    const [id] = build(w, quay(-500, 200));
    expect(chooseBerth(w, anchoredShip(w))).toMatchObject({ quayId: id });
  });

  it('puts ships side by side on a long quay, then refuses when it is full', () => {
    const w = seaWorld();
    const [id] = build(w, quay(-1500, 400)); // room for two feeders (2 x 180 m)
    const a = anchoredShip(w, 'MV A');
    const b = anchoredShip(w, 'MV B');
    const c = anchoredShip(w, 'MV C');
    for (let i = 0; i < 3; i++) tug(w);

    expect(dispatchTug(w, a.id).ok).toBe(true);
    expect(dispatchTug(w, b.id).ok).toBe(true);
    expect(a.berthId).toBe(id);
    expect(b.berthId).toBe(id);
    // The stretches (middle +- 90 m) do not overlap and lie on the quay.
    const [lo, hi] = [a.berthAtM!, b.berthAtM!].sort((x, y) => x - y) as [number, number];
    expect(hi - lo).toBeGreaterThanOrEqual(FEEDER_NEED_M - 1e-6);
    expect(lo - FEEDER_NEED_M / 2).toBeGreaterThanOrEqual(-1e-6);
    expect(hi + FEEDER_NEED_M / 2).toBeLessThanOrEqual(400 + 1e-6);

    expect(reasonOf(dispatchTug(w, c.id))).toMatch(/^Semua dermaga yang cocok sedang dipakai/);
    expect(c.tugId).toBeUndefined();
  });

  it('takes the free quay nearest to the ship', () => {
    const w = seaWorld();
    const [far, near] = build(w, quay(-1300, 200), quay(-1800, 200));
    const ship = anchoredShip(w); // the anchorage is south-east, at z -3500
    expect(chooseBerth(w, ship)).toMatchObject({ quayId: near });
    // Taken: the next ship goes to the other one.
    tug(w);
    expect(dispatchTug(w, ship.id).ok).toBe(true);
    expect(chooseBerth(w, anchoredShip(w, 'MV Dua'))).toMatchObject({ quayId: far });
  });
});

describe('tugboat count', () => {
  it('one tugboat fetches one ship at a time', () => {
    const w = seaWorld();
    build(w, quay(-1500, 400));
    const a = anchoredShip(w, 'MV A');
    const b = anchoredShip(w, 'MV B');
    expect(reasonOf(dispatchTug(w, a.id))).toBe('Belum punya tugboat.');

    const t = tug(w);
    expect(dispatchTug(w, a.id)).toEqual({ ok: true, id: t.id });
    expect(reasonOf(dispatchTug(w, a.id))).toMatch(/^Tugboat sudah dalam perjalanan/);
    expect(reasonOf(dispatchTug(w, b.id))).toMatch(/^Semua tugboat sedang bekerja/);

    // A second tugboat: the second ship can go too.
    tug(w);
    expect(dispatchTug(w, b.id).ok).toBe(true);
  });

  it('frees the tugboat once the ship is berthed', () => {
    const w = seaWorld();
    build(w, quay(-1500, 400));
    const a = anchoredShip(w, 'MV A');
    const b = anchoredShip(w, 'MV B');
    tug(w);
    dispatchTug(w, a.id);
    runUntil(w, () => a.state === 'berthed');
    expect(dispatchTug(w, b.id).ok).toBe(true);
  });

  it('refuses ships not waiting at the anchorage', () => {
    const w = seaWorld();
    build(w, quay(-1500, 200));
    tug(w);
    const s = spawnShip(w, {
      classId: 'feeder-1700',
      lineId: 'lembayung',
      name: 'X',
      contractId: 0,
    });
    if (typeof s === 'string') throw new Error(s);
    expect(reasonOf(dispatchTug(w, s.id))).toBe('Kapal belum sampai di anchorage.');
    expect(reasonOf(dispatchTug(w, 999))).toBe('Kapal tidak ditemukan.');
  });
});

describe('a visit with a tugboat', () => {
  it('tows the ship to its berth, then takes it out, and the tugboat goes home', () => {
    const w = seaWorld();
    const [quayId] = build(w, quay(-1500, 200));
    const t = tug(w);
    const home = tugHome(w, t);
    expect(t.pos).toEqual(home);
    const ship = anchoredShip(w);
    const spot = ship.anchorSpot!;

    runUntil(w, () => w.gameTime >= 3600); // one hour at anchor
    expect(applyCommand(w, { type: 'dispatchTug', shipId: ship.id }).ok).toBe(true);
    expect(shipViews(w)[0]).toMatchObject({ tugComing: true, leaveAt: null, berthId: quayId });

    runUntil(w, () => ship.state === 'towing');
    // The wait at anchor is kept for the SLA; the anchor spot is free again.
    expect(ship.waitedS).toBeGreaterThanOrEqual(3600);
    expect(ship.anchorSpot).toBeUndefined();
    expect(anchoredShip(w, 'MV Baru').anchorSpot).toEqual(spot);
    w.ships.pop();

    runUntil(w, () => ship.state === 'berthed');
    expect(w.events.some((e) => e.type === 'shipBerthed' && e.shipId === ship.id)).toBe(true);
    // Alongside the quay front (x 2015): half its beam (12.5 m) plus the gap, facing along it.
    expect(ship.pos.x).toBeCloseTo(2015 + 12.5 + rules.ships.berthGapM, 6);
    expect(Math.abs(Math.cos(ship.heading))).toBeLessThan(1e-9);
    expect(ship.tugId).toBeUndefined();
    expect(t.tugTask).toBeUndefined();

    runUntil(w, () => t.state === 'idle');
    expect(t.pos).toEqual(home);

    // After the berth time it asks for the tugboat by itself and leaves.
    const berthedAt = ship.berthedSince!;
    runUntil(w, () => ship.tugId !== undefined);
    // In the step that started at berthedAt + TEMP_BERTH_S (gameTime goes up at its end).
    expect(w.gameTime - berthedAt).toBe(TEMP_BERTH_S + 1);
    runUntil(w, () => ship.state === 'departing' && ship.tugId === undefined);
    expect(ship.berthId).toBeUndefined();
    // Let go at the base, then it sails out on its own and leaves the map.
    expect(ship.pos).toEqual(tugBase(MAP)!.at);
    runUntil(w, () => w.ships.length === 0);
    runUntil(w, () => t.state === 'idle');
    expect(t.pos).toEqual(home);
  });

  it('a ship with a tugboat on its way does not leave after 24 hours', () => {
    const w = seaWorld();
    build(w, quay(-1500, 200));
    tug(w);
    const ship = anchoredShip(w);
    dispatchTug(w, ship.id);
    ship.anchoredSince = w.gameTime - MAX_ANCHOR_WAIT_S - 100;
    stepWorld(w);
    expect(ship.state).toBe('anchored');
    expect(ship.leftAngry).toBeUndefined();
  });

  it('keeps a quay in use from being demolished', () => {
    const w = seaWorld();
    const [quayId] = build(w, quay(-1500, 200));
    tug(w);
    dispatchTug(w, anchoredShip(w).id);
    const result = applyPlan(w, { items: [{ key: 1, action: 'demolish', structureId: quayId! }] });
    expect(result).toMatchObject({
      ok: false,
      reason: 'Dermaga ini sedang dipakai kapal. Tunggu sampai kapal pergi.',
    });
    expect(w.structures.some((s) => s.id === quayId)).toBe(true);
  });

  it('saves and loads in the middle of a tow, and goes on the same', () => {
    const w = seaWorld();
    build(w, quay(-1500, 200));
    tug(w);
    tug(w);
    const ship = anchoredShip(w);
    dispatchTug(w, ship.id);
    runUntil(w, () => ship.state === 'towing');
    for (let i = 0; i < 100; i++) stepWorld(w);

    const saved = saveWorld(w, 'x');
    const copy = loadWorld(saved);
    copy.map = MAP;
    expect(saveWorld(copy, 'x')).toBe(saved);
    for (let i = 0; i < 2000; i++) {
      stepWorld(w);
      stepWorld(copy);
    }
    expect(saveWorld(copy, 'x')).toBe(saveWorld(w, 'x'));
  });
});
