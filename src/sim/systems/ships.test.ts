import { describe, expect, it } from 'vitest';
import { COAST_MAP } from '../../shared/testing/coastMap';
import { isOnLand } from '../../shared/map';
import { flatHeightmap } from '../../shared/terrain/heightmap';
import type { GameMap, Ship, Vec2 } from '../../shared/types';
import rules from '../../data/rules.json';
import { stepWorld } from '../clock';
import { seaOf } from '../sea';
import { createWorld, type World } from '../world';
import { MAX_ANCHOR_WAIT_S, anchorSpots, freeAnchorSpot, shipViews, spawnShip } from './ships';
import { shipWork } from './jobs';
import { acceptContract, makeOffer } from './contracts';

// Open sea with land in the south-west corner (COAST_MAP). The sea grid
// (sim/sea.ts) picks the anchorage near the map center and the entry on
// the map edge.
function seaWorld(map: GameMap | null = COAST_MAP): World {
  const w = createWorld({ mapId: 'coast-test', mode: 'sandbox', seed: 7 });
  w.map = map;
  return w;
}

const ALL_LAND: GameMap = { ...COAST_MAP, id: 'land', terrain: flatHeightmap(5) };

function newShip(w: World): Ship {
  const s = spawnShip(w, {
    classId: 'feeder-1000',
    lineId: 'lembayung',
    name: 'MV Uji',
    contractId: 0,
  });
  if (typeof s === 'string') throw new Error(s);
  return s;
}

/** Runs steps until done() or the step limit. Returns the steps run. */
function runUntil(w: World, done: () => boolean, limit = 10_000): number {
  let n = 0;
  while (!done() && n < limit) {
    stepWorld(w);
    n++;
  }
  return n;
}

const eventsOf = (w: World, type: string) => w.events.filter((e) => e.type === type);

const ANCHORAGE = { center: [7000, -9000] as [number, number], radius: 800 };

/** Every point every 10 m along a path. */
function along(points: Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 10));
    for (let k = 0; k <= n; k++) {
      out.push({ x: a.x + ((b.x - a.x) * k) / n, z: a.z + ((b.z - a.z) * k) / n });
    }
  }
  return out;
}

describe('anchor spots', () => {
  it('fit inside the anchorage, spaced apart, nearest to the center first', () => {
    const spacing = rules.ships.anchorSpacingM;
    const spots = anchorSpots(ANCHORAGE, spacing);
    expect(spots.length).toBeGreaterThan(1);
    expect(spots[0]).toEqual({ x: 7000, z: -9000 });
    for (const p of spots) {
      expect(Math.hypot(p.x - 7000, p.z + 9000)).toBeLessThanOrEqual(800 - spacing / 2 + 1e-6);
    }
    for (let i = 0; i < spots.length; i++) {
      for (let j = i + 1; j < spots.length; j++) {
        const d = Math.hypot(spots[i]!.x - spots[j]!.x, spots[i]!.z - spots[j]!.z);
        expect(d).toBeGreaterThan(spacing - 1e-6);
      }
    }
  });

  it('gives each new ship a spot no other ship holds', () => {
    const w = seaWorld();
    const a = newShip(w);
    const b = newShip(w);
    const [x, z] = seaOf(w)!.anchorage!.center;
    expect(a.anchorSpot).toEqual({ x, z });
    expect(b.anchorSpot).not.toEqual(a.anchorSpot);
  });

  it('shares the least used spot when every spot is held', () => {
    const w = seaWorld();
    const anchorage = seaOf(w)!.anchorage!;
    anchorage.radius = 100; // room for one spot only
    newShip(w);
    const [x, z] = anchorage.center;
    expect(freeAnchorSpot(w)).toEqual({ x, z });
  });
});

describe('the sea of the map', () => {
  it('puts the anchorage in wide open water near the map center, the entry on the map edge', () => {
    const w = seaWorld();
    const sea = seaOf(w)!;
    const [x, z] = sea.anchorage!.center;
    expect(Math.hypot(x - 7500, z + 7500)).toBeLessThan(100);
    expect(sea.anchorage!.radius).toBe(rules.sea.anchorageRadiusM);
    const e = sea.entry!;
    expect(Math.min(e.x, 15000 - e.x, -e.z, 15000 + e.z)).toBeLessThan(1);
    expect(isOnLand(w.map!, sea.tugBase!.at)).toBe(false);
  });

  it('is made again only when the terrain or the quays change', () => {
    const w = seaWorld();
    const first = seaOf(w);
    expect(seaOf(w)).toBe(first);
    w.map = { ...w.map!, terrain: { ...w.map!.terrain } };
    expect(seaOf(w)).not.toBe(first);
  });
});

describe('ships', () => {
  it('refuses a ship when the map has no open sea', () => {
    const w = seaWorld(ALL_LAND);
    const s = spawnShip(w, {
      classId: 'feeder-1000',
      lineId: 'lembayung',
      name: 'X',
      contractId: 0,
    });
    expect(typeof s).toBe('string');
    expect(w.ships).toHaveLength(0);
    expect(
      typeof spawnShip(seaWorld(null), {
        classId: 'feeder-1000',
        lineId: 'lembayung',
        name: 'X',
        contractId: 0,
      }),
    ).toBe('string');
  });

  it('sails in from the map edge over the sea and anchors at its spot', () => {
    const w = seaWorld();
    const ship = newShip(w);
    const entry = seaOf(w)!.entry!;
    expect(ship.pos).toEqual(entry);
    expect(ship.state).toBe('approaching');
    const path = [entry, ...ship.route!];
    expect(along(path).some((p) => isOnLand(w.map!, p))).toBe(false);
    let lengthM = 0;
    for (let i = 1; i < path.length; i++) {
      lengthM += Math.hypot(path[i]!.x - path[i - 1]!.x, path[i]!.z - path[i - 1]!.z);
    }

    const steps = runUntil(w, () => ship.state === 'anchored');
    // At 15 knots (7.72 m/s), one point per game second.
    expect(steps).toBeGreaterThanOrEqual(Math.floor(lengthM / 7.72));
    expect(steps).toBeLessThanOrEqual(Math.ceil(lengthM / 7.72) + 2);
    expect(ship.pos).toEqual(ship.anchorSpot);
    expect(ship.anchoredSince).toBe(w.gameTime - 1);
    expect(eventsOf(w, 'shipArrivedAnchorage')).toEqual([
      { type: 'shipArrivedAnchorage', shipId: ship.id },
    ]);
  });

  it('waits 24 game hours at anchor, then leaves angry for another port', () => {
    expect(MAX_ANCHOR_WAIT_S).toBe(24 * 3600);
    const w = seaWorld();
    const ship = newShip(w);
    runUntil(w, () => ship.state === 'anchored');
    const since = ship.anchoredSince!;
    w.events = [];

    // Exactly 24 hours of waiting is still fine.
    runUntil(w, () => w.gameTime > since + MAX_ANCHOR_WAIT_S, 100_000);
    expect(w.gameTime - since).toBe(MAX_ANCHOR_WAIT_S + 1);
    expect(ship.state).toBe('anchored');
    expect(shipViews(w, shipWork(w))[0]!.leaveAt).toBe(since + MAX_ANCHOR_WAIT_S);
    expect(eventsOf(w, 'shipLeftAngry')).toHaveLength(0);

    // One second more and it gives up.
    stepWorld(w);
    expect(ship.state).toBe('departing');
    expect(ship.leftAngry).toBe(true);
    expect(ship.anchorSpot).toBeUndefined();
    expect(eventsOf(w, 'shipLeftAngry')).toEqual([{ type: 'shipLeftAngry', shipId: ship.id }]);
    expect(shipViews(w, shipWork(w))[0]!.leaveAt).toBeNull();
  });

  it('warns waitWarnH before the SLA wait runs out and before it leaves, once each', () => {
    const w = seaWorld();
    w.contracts.nextOfferAt = Number.MAX_SAFE_INTEGER; // no more offers
    const offer = makeOffer(w, 10);
    expect(acceptContract(w, offer.id).ok).toBe(true);
    const contract = w.contracts.active[0]!;
    runUntil(w, () => w.ships[0]?.state === 'anchored', 100_000);
    const ship = w.ships[0]!;
    expect(ship.id).toBe(contract.shipId);
    const since = ship.anchoredSince!;
    const warnS = rules.ships.waitWarnH * 3600;
    w.events = [];
    runUntil(w, () => w.gameTime >= since + MAX_ANCHOR_WAIT_S, 200_000);
    const warnings = eventsOf(w, 'shipWaitWarning');
    expect(warnings).toEqual([
      { type: 'shipWaitWarning', shipId: ship.id, kind: 'sla', inS: warnS },
      { type: 'shipWaitWarning', shipId: ship.id, kind: 'leave', inS: warnS },
    ]);
    expect(contract.sla.maxWaitS).toBeGreaterThan(warnS);
  });

  it('sails back out to the map edge and leaves the game', () => {
    const w = seaWorld();
    const ship = newShip(w);
    runUntil(w, () => ship.state === 'anchored');
    ship.anchoredSince = w.gameTime - MAX_ANCHOR_WAIT_S - 1; // waited too long already
    stepWorld(w);
    expect(ship.state).toBe('departing');
    runUntil(w, () => w.ships.length === 0);
    expect(w.ships).toHaveLength(0);
    expect(ship.pos).toEqual(seaOf(w)!.entry);
  });

  it('frees the spot of a ship that left for the next ship', () => {
    const w = seaWorld();
    const first = newShip(w);
    runUntil(w, () => first.state === 'anchored');
    first.anchoredSince = w.gameTime - MAX_ANCHOR_WAIT_S - 1;
    stepWorld(w);
    const next = newShip(w);
    const [x, z] = seaOf(w)!.anchorage!.center;
    expect(next.anchorSpot).toEqual({ x, z });
  });

  it('runs the same twice (no hidden randomness)', () => {
    const run = () => {
      const w = seaWorld();
      newShip(w);
      for (let i = 0; i < 400; i++) stepWorld(w);
      newShip(w);
      for (let i = 0; i < 900; i++) stepWorld(w);
      return JSON.stringify(w.ships);
    };
    expect(run()).toBe(run());
  });
});
