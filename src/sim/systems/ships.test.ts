import { describe, expect, it } from 'vitest';
import { COAST_MAP } from '../../shared/testing/coastMap';
import type { MapPreset, Ship } from '../../shared/types';
import rules from '../../data/rules.json';
import { stepWorld } from '../clock';
import { createWorld, type World } from '../world';
import { MAX_ANCHOR_WAIT_S, anchorSpots, freeAnchorSpot, shipViews, spawnShip } from './ships';
import { shipWork } from './jobs';

// Sea map with a lane from the north edge down to an anchorage.
const MAP: MapPreset = {
  ...COAST_MAP,
  anchorage: [{ center: [7000, -9000], radius: 800 }],
  shippingLane: [
    [7000, -14990],
    [7000, -11000],
    [7000, -9000], // inside the anchorage: marks it, ships sail to their own spot
  ],
};

function seaWorld(map: MapPreset | null = MAP): World {
  const w = createWorld({ mapId: 'coast-test', mode: 'sandbox', seed: 7 });
  w.map = map;
  return w;
}

function newShip(w: World): Ship {
  const s = spawnShip(w, {
    classId: 'feeder-1700',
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

describe('anchor spots', () => {
  it('fit inside the anchorage, spaced apart, nearest to the center first', () => {
    const spacing = rules.ships.anchorSpacingM;
    const spots = anchorSpots(MAP.anchorage[0]!, spacing);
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
    expect(a.anchorSpot).toEqual({ x: 7000, z: -9000 });
    expect(b.anchorSpot).not.toEqual(a.anchorSpot);
  });

  it('shares the least used spot when every spot is held', () => {
    const tiny: MapPreset = { ...MAP, anchorage: [{ center: [7000, -9000], radius: 100 }] };
    const w = seaWorld(tiny);
    newShip(w);
    expect(freeAnchorSpot(tiny, w.ships)).toEqual({ x: 7000, z: -9000 });
  });
});

describe('ships', () => {
  it('refuses a ship when the map has no shipping lane or anchorage', () => {
    const w = seaWorld(COAST_MAP);
    const s = spawnShip(w, {
      classId: 'feeder-1700',
      lineId: 'lembayung',
      name: 'X',
      contractId: 0,
    });
    expect(typeof s).toBe('string');
    expect(w.ships).toHaveLength(0);
  });

  it('sails in along the lane and anchors at its spot', () => {
    const w = seaWorld();
    const ship = newShip(w);
    expect(ship.pos).toEqual({ x: 7000, z: -14990 });
    expect(ship.state).toBe('approaching');
    // Heading south: 270 degrees (counter-clockwise from east).
    expect(Math.cos(ship.heading)).toBeCloseTo(0);
    expect(Math.sin(ship.heading)).toBeCloseTo(-1);

    const steps = runUntil(w, () => ship.state === 'anchored');
    // 5,990 m at 15 knots (7.72 m/s): about 776 game seconds.
    expect(steps).toBeGreaterThan(770);
    expect(steps).toBeLessThan(785);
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

  it('sails back out to the map edge and leaves the game', () => {
    const w = seaWorld();
    const ship = newShip(w);
    runUntil(w, () => ship.state === 'anchored');
    ship.anchoredSince = w.gameTime - MAX_ANCHOR_WAIT_S - 1; // waited too long already
    stepWorld(w);
    expect(ship.state).toBe('departing');
    runUntil(w, () => w.ships.length === 0);
    expect(w.ships).toHaveLength(0);
    expect(ship.pos).toEqual({ x: 7000, z: -14990 });
  });

  it('frees the spot of a ship that left for the next ship', () => {
    const w = seaWorld();
    const first = newShip(w);
    runUntil(w, () => first.state === 'anchored');
    first.anchoredSince = w.gameTime - MAX_ANCHOR_WAIT_S - 1;
    stepWorld(w);
    const next = newShip(w);
    expect(next.anchorSpot).toEqual({ x: 7000, z: -9000 });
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
