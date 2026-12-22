import { describe, expect, it } from 'vitest';
import type { PlanItem } from '../../shared/plan';
import { COAST_MAP } from '../../shared/testing/coastMap';
import type { GameMap, QuayShape, Ship, Unit } from '../../shared/types';
import rules from '../../data/rules.json';
import { applyPlan } from '../build';
import { stepWorld } from '../clock';
import { loadWorld, saveWorld } from '../save/serialize';
import { createWorld, type World } from '../world';
import { MAX_ANCHOR_WAIT_S, shipClassOf, shipViews, spawnShip } from './ships';
import { shipWork } from './jobs';
import { addTug, chooseBerth, dispatchTug, tugBase, tugHome } from './tugs';
import { staffQuays } from '../testing/terminal';

// COAST_MAP: land x 0..2000, z -2000..0, open sea around it. The sea grid
// puts the anchorage near the map center, north-east of the land.
const MAP: GameMap = COAST_MAP;

const NORTH = Math.PI / 2;

/** A quay on the east coast, running north-south; its front faces east. */
const quay = (z: number, lengthM: number): QuayShape => ({
  type: 'quay',
  center: { x: 2000, z },
  rotation: NORTH,
  lengthM,
  widthM: 60,
});

function seaWorld(): World {
  const w = createWorld({ mapId: 'coast-test', mode: 'sandbox', seed: 3 });
  w.map = MAP;
  w.money = 1e12;
  return w;
}

let key = 0;
/** Builds quays through a plan, like the design mode. Returns their ids. */
function bareQuays(w: World, ...shapes: QuayShape[]): number[] {
  const first = w.nextId;
  const items: PlanItem[] = shapes.map((shape) => ({ key: ++key, action: 'build', shape }));
  const result = applyPlan(w, { items });
  if (!result.ok) throw new Error(result.reason);
  return shapes.map((_, i) => first + i);
}

/** Builds quays, each with an HMC posted to it (a ship is fetched only there, GDD 3.4.5.1). */
function build(w: World, ...shapes: QuayShape[]): number[] {
  const ids = bareQuays(w, ...shapes);
  staffQuays(w);
  return ids;
}

/** A feeder (147 m, draft 8.5 m) already at anchor. */
function anchoredShip(w: World, name = 'MV Uji'): Ship {
  const s = spawnShip(w, { classId: 'feeder-1000', lineId: 'lembayung', name, contractId: 0 });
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
const viewOf = (w: World, ship: Ship) => shipViews(w, shipWork(w)).find((v) => v.id === ship.id)!;
const FEEDER = shipClassOf('feeder-1000')!;
const FEEDER_NEED_M = FEEDER.lengthM + rules.berth.safetyLengthM; // 177 m of quay

describe('berth choice', () => {
  it('needs a quay', () => {
    const w = seaWorld();
    expect(chooseBerth(w, anchoredShip(w))).toMatch(/^Belum ada dermaga/);
  });

  it('refuses a quay too short for the ship', () => {
    const w = seaWorld();
    build(w, quay(-1500, 150)); // 150 m < 147 + 30 m
    expect(chooseBerth(w, anchoredShip(w))).toBe(
      'Tidak ada dermaga yang cukup panjang untuk kapal ini (butuh sisi depan 177 m yang menghadap air).',
    );
  });

  it('takes a quay anywhere along open water (sea depth is not used)', () => {
    const w = seaWorld();
    const [id] = build(w, quay(-500, 200));
    expect(chooseBerth(w, anchoredShip(w))).toMatchObject({ quayId: id });
  });

  it('puts ships side by side on a long quay, then refuses when it is full', () => {
    const w = seaWorld();
    const [id] = build(w, quay(-1500, 400)); // room for two feeders (2 x 177 m)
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
    const ship = anchoredShip(w); // the anchorage is north-east, near the map center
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
    expect(reasonOf(dispatchTug(w, a.id))).toBe('Belum punya tugboat. Beli tugboat di layar Alat.');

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
      classId: 'feeder-1000',
      lineId: 'lembayung',
      name: 'X',
      contractId: 0,
    });
    if (typeof s === 'string') throw new Error(s);
    expect(reasonOf(dispatchTug(w, s.id))).toBe('Kapal belum sampai di anchorage.');
    expect(reasonOf(dispatchTug(w, 999))).toBe('Kapal tidak ditemukan.');
  });
});

describe('automatic tugboats (GDD 3.4.3)', () => {
  it('fetches the ship that waited longest first, then the next once the tugboat is free', () => {
    const w = seaWorld();
    build(w, quay(-1500, 400)); // room for both
    const late = anchoredShip(w, 'MV Baru'); // the lower id, but it came later
    const early = anchoredShip(w, 'MV Lama');
    early.anchoredSince = w.gameTime - 600;
    const t = tug(w);
    stepWorld(w);
    expect(t.tugTask).toEqual({ kind: 'fetch', shipId: early.id });
    expect(late.tugId).toBeUndefined();
    expect(viewOf(w, late).workHeld).toMatch(/^Semua tugboat sedang bekerja/);
    runUntil(w, () => early.state === 'berthed');
    runUntil(w, () => t.tugTask?.shipId === late.id && t.tugTask.kind === 'fetch', 400_000);
    runUntil(w, () => late.state === 'berthed');
    expect(late.berthId).toBeDefined();
  });

  it('passes over a ship no quay fits, and says why', () => {
    const w = seaWorld();
    build(w, quay(-1500, 200)); // room for one feeder
    const a = anchoredShip(w, 'MV A');
    const b = anchoredShip(w, 'MV B');
    a.anchoredSince = w.gameTime - 60;
    tug(w);
    tug(w);
    stepWorld(w);
    expect(a.tugId).toBeDefined();
    expect(b.tugId).toBeUndefined();
    expect(viewOf(w, b).workHeld).toMatch(/^Semua dermaga yang cocok sedang dipakai/);
  });

  it('does not set off above the tow wind limit, and goes once the wind drops', () => {
    const w = seaWorld();
    build(w, quay(-1500, 200));
    const ship = anchoredShip(w);
    const t = tug(w);
    const calm = { ...w.weather };
    w.weather = { ...w.weather, windMs: rules.weather.tugMaxWindMs + 5, until: w.gameTime + 3600 };
    stepWorld(w);
    expect(t.tugTask).toBeUndefined();
    expect(viewOf(w, ship).workHeld).toMatch(/terlalu kencang.*berangkat setelah angin reda/);
    w.weather = { ...calm, until: w.gameTime + 24 * 3600 };
    stepWorld(w);
    expect(t.tugTask).toEqual({ kind: 'fetch', shipId: ship.id });
  });
});

describe('a visit with a tugboat', () => {
  it('tows the ship to its berth, then takes it out, and the tugboat goes home', () => {
    const w = seaWorld();
    const [quayId] = build(w, quay(-1500, 200));
    const ship = anchoredShip(w);
    const spot = ship.anchorSpot!;

    runUntil(w, () => w.gameTime >= 3600); // one hour at anchor, no tugboat yet
    expect(viewOf(w, ship).workHeld).toBe('Belum punya tugboat. Beli tugboat di layar Alat.');
    const t = tug(w);
    const home = tugHome(w, t);
    expect(t.pos).toEqual(home);
    stepWorld(w); // the tugboat sets off by itself
    expect(viewOf(w, ship)).toMatchObject({
      tugComing: true,
      leaveAt: null,
      berthId: quayId,
      workHeld: null,
    });

    runUntil(w, () => ship.state === 'towing');
    // The wait at anchor is kept for the SLA; the anchor spot is free again.
    expect(ship.waitedS).toBeGreaterThanOrEqual(3600);
    expect(ship.anchorSpot).toBeUndefined();
    expect(anchoredShip(w, 'MV Baru').anchorSpot).toEqual(spot);
    w.ships.pop();

    runUntil(w, () => ship.state === 'berthed');
    expect(w.events.some((e) => e.type === 'shipBerthed' && e.shipId === ship.id)).toBe(true);
    // Alongside the quay front (x 2030): half its beam plus the gap, facing along it.
    expect(ship.pos.x).toBeCloseTo(2030 + FEEDER.beamM / 2 + rules.ships.berthGapM, 6);
    expect(Math.abs(Math.cos(ship.heading))).toBeLessThan(1e-9);
    expect(ship.tugId).toBeUndefined();
    expect(t.tugTask).toBeUndefined();

    // It has no containers on board: done at once, it asks for the
    // tugboat by itself (free again, on its way home) and leaves.
    expect(runUntil(w, () => ship.tugId !== undefined)).toBe(1);
    expect(t.tugTask).toEqual({ kind: 'escort', shipId: ship.id });
    runUntil(w, () => ship.state === 'departing' && ship.tugId === undefined);
    expect(ship.berthId).toBeUndefined();
    // Let go at the base, then it sails out on its own and leaves the map.
    expect(ship.pos).toEqual(tugBase(w)!.at);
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
    const copy = loadWorld(saved); // the test map is no preset: its saved terrain comes back
    expect(saveWorld(copy, 'x')).toBe(saved);
    for (let i = 0; i < 2000; i++) {
      stepWorld(w);
      stepWorld(copy);
    }
    expect(saveWorld(copy, 'x')).toBe(saveWorld(w, 'x'));
  });
});
