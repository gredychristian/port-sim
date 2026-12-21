import { describe, expect, it } from 'vitest';
import { bay40Of, isDeckTier } from '../shared/shipStowage';
import type { Hatch, Ship } from '../shared/types';
import rules from '../data/rules.json';
import { bookExports, shipsAtWork } from './cargo';
import {
  coverOnTop,
  hatchMoveWanted,
  quayCoverSpot,
  type BayLoads,
  type ExportPlan,
} from './hatches';
import { loadWorld, saveWorld } from './save/serialize';
import { shipClassOf } from './systems/ships';
import { QUAY_LANES } from './quays';
import {
  QUAY,
  berthedShip,
  exportTerminal,
  fetchShip,
  incomingShip,
  runUntil,
} from './testing/terminal';
import type { World } from './world';

/** Where each container on board a ship is: "hold:p" or "deck:p" by container id. */
function zones(w: World, ship: Ship): Map<number, string> {
  const st = shipClassOf(ship.classId)!.stowage;
  const out = new Map<number, string>();
  for (const c of w.containers.values()) {
    if (c.loc.at !== 'ship' || c.loc.shipId !== ship.id) continue;
    const zone = isDeckTier(st, c.loc.tier) ? 'deck' : 'hold';
    out.set(c.id, `${zone}:${bay40Of(c.loc.bay)}`);
  }
  return out;
}

/**
 * Steps a ship's visit until its tugboat comes to take it out, checking
 * after every step the order of the work per bay (GDD 7.1.6). Returns the
 * 40 ft bays whose cover was lifted at some time.
 */
function runVisit(w: World, ship: Ship): Set<number> {
  const opened = new Set<number>();
  let before = zones(w, ship);
  runUntil(
    w,
    () => {
      const hs = ship.hatches!;
      const now = zones(w, ship);
      hs.forEach((h, p) => {
        if (h.state !== 'closed') opened.add(p);
        // No cover is off (or on a crane) while containers stand on it.
        if (h.state !== 'closed') expect([...now.values()]).not.toContain(`deck:${p}`);
      });
      // A hold container comes off, or goes in, only with its cover on the quay;
      // a deck container only with its cover on.
      for (const [id, zone] of before) {
        if (now.get(id) === zone) continue;
        const [part, p] = zone.split(':');
        expect(hs[Number(p)]!.state).toBe(part === 'hold' ? 'onQuay' : 'closed');
      }
      for (const [id, zone] of now) {
        if (before.get(id) === zone) continue;
        const [part, p] = zone.split(':');
        expect(hs[Number(p)]!.state).toBe(part === 'hold' ? 'onQuay' : 'closed');
      }
      before = now;
      return ship.tugId !== undefined;
    },
    600_000,
  );
  return opened;
}

describe('hatch covers', () => {
  it('a ship comes with every cover closed, one per 40 ft bay', () => {
    const { w } = exportTerminal(1);
    const ship = incomingShip(w, 20);
    const cls = shipClassOf(ship.classId)!;
    expect(ship.hatches).toHaveLength(cls.stowage.bays40);
    expect(ship.hatches!.every((h) => h.state === 'closed' && h.craneId === undefined)).toBe(true);
  });

  it('discharge: deck first, then the cover to the quay, then the hold; load: hold, cover, deck', () => {
    const { w } = exportTerminal(3);
    const ship = incomingShip(w, 60);
    bookExports(w, ship, 60, w.gameTime, w.gameTime + 1200);
    const exports = [...w.containers.values()].filter((c) => c.flow === 'export');
    runUntil(w, () => exports.every((c) => c.loc.at === 'yard'), 200_000);
    runUntil(w, () => !w.jobs.some((j) => j.kind === 'receive'));
    fetchShip(w, ship);
    const holdBays = new Set(
      [...zones(w, ship).values()]
        .filter((z) => z.startsWith('hold'))
        .map((z) => Number(z.split(':')[1])),
    );
    expect(holdBays.size).toBeGreaterThan(0);
    const opened = runVisit(w, ship);
    // Every hold with imports was opened, and the ship leaves with every cover closed.
    for (const p of holdBays) expect(opened.has(p)).toBe(true);
    expect(ship.hatches!.every((h) => h.state === 'closed' && h.craneId === undefined)).toBe(true);
    // The exports are on board, in the hold and on deck.
    const onBoard = [...zones(w, ship).entries()].filter(([id]) =>
      exports.some((c) => c.id === id),
    );
    expect(onBoard).toHaveLength(exports.length);
    expect(onBoard.some(([, z]) => z.startsWith('hold'))).toBe(true);
    expect(onBoard.some(([, z]) => z.startsWith('deck'))).toBe(true);
  }, 30_000); // a whole visit: a few seconds, more with the other test files running

  it('a bay with nothing for its hold keeps its cover closed', () => {
    const { w } = exportTerminal(2);
    const ship = incomingShip(w, 30);
    // Only the deck containers stay on board: the holds have no work.
    for (const [id, zone] of zones(w, ship)) {
      if (zone.startsWith('hold')) w.containers.delete(id);
    }
    fetchShip(w, ship);
    expect(runVisit(w, ship).size).toBe(0);
  });

  it('the ship does not leave while a cover is off: a crane puts it back first', () => {
    const { w, hmc } = exportTerminal(1);
    const ship = berthedShip(w, 0);
    ship.hatches![5] = { state: 'onQuay', pos: { x: 0, z: 0 }, heading: 0 };
    expect(shipsAtWork(w).has(ship.id)).toBe(true);
    const events: string[] = [];
    runUntil(w, () => {
      const h = ship.hatches![5]!;
      events.push(h.state);
      if (ship.tugId !== undefined) expect(h.state).toBe('closed');
      if (h.craneId !== undefined) expect(h.craneId).toBe(hmc.id);
      return ship.tugId !== undefined;
    });
    // Picked up off the quay, held on the spreader, put back on its hold.
    expect(events).toContain('lifted');
    expect(events.at(-1)).toBe('closed');
    expect(ship.hatches![5]!.pos).toBeUndefined();
    runUntil(w, () => hmc.state === 'idle', 100); // its hook goes up again
  });

  it('stacks the covers in the cover row of the quay, takes them back top first, and counts no move for them', () => {
    const { w } = exportTerminal(3);
    const ship = incomingShip(w, 80);
    fetchShip(w, ship);
    const total = zones(w, ship).size;
    let prev: Hatch[] = ship.hatches!.map((h) => ({ ...h }));
    runUntil(
      w,
      () => {
        const hs = ship.hatches!;
        hs.forEach((h, p) => {
          if (h.state === 'onQuay') {
            // In the cover row, behind the truck lane, at most coverStackMax high.
            const fromFront = QUAY.center.x + QUAY.widthM / 2 - h.pos!.x;
            expect(fromFront).toBeCloseTo(QUAY_LANES.coverM, 6);
            expect(h.level!).toBeLessThan(rules.quay.coverStackMax);
          }
          // Off the quay again: nothing of this stack was above it.
          const was = prev[p]!;
          if (was.state === 'onQuay' && h.state !== 'onQuay') {
            for (const o of prev) {
              if (o === was || o.state !== 'onQuay') continue;
              if (Math.abs(o.pos!.z - was.pos!.z) < 0.5) expect(o.level!).toBeLessThan(was.level!);
            }
          }
        });
        prev = hs.map((h) => ({ ...h }));
        return ship.tugId !== undefined;
      },
      600_000,
    );
    // The KPI: one move per container, none for the covers.
    const visit = ship.tally!; // the tugboat is coming: the visit's count is final
    expect(visit.discharged).toBe(total);
    expect(visit.cranes.reduce((n, c) => n + c.moves, 0)).toBe(total);
  }, 30_000);

  it('puts a cover on top of a stack with room, then beside it; only the top one comes off', () => {
    const { w, hmc } = exportTerminal(1);
    const ship = berthedShip(w, 0);
    const hs = ship.hatches!;
    const put = (p: number) => {
      const spot = quayCoverSpot(w, ship, p, hmc)!;
      hs[p] = { state: 'onQuay', pos: spot.pos, heading: spot.heading, level: spot.level };
      return spot;
    };
    const first = put(2);
    expect(first.level).toBe(0);
    const levels = [first.level];
    for (const p of [3, 4]) {
      const s = put(p);
      expect(s.pos).toEqual(first.pos); // on the same stack
      levels.push(s.level);
    }
    expect(levels).toEqual([0, 1, 2]);
    // The stack is full (coverStackMax 3): the next lies beside it.
    const beside = put(5);
    expect(beside.level).toBe(0);
    expect(beside.pos).not.toEqual(first.pos);
    expect(Math.abs(beside.pos.x - first.pos.x)).toBeLessThan(1e-6); // the same row
    // Last on, first off.
    expect(coverOnTop(w, ship, 4)).toBe(true);
    expect(coverOnTop(w, ship, 3)).toBe(false);
    expect(coverOnTop(w, ship, 2)).toBe(false);
    expect(coverOnTop(w, ship, 5)).toBe(true);
  });

  it('keeps the covers and the places on board through save and load', () => {
    const { w } = exportTerminal(2);
    const ship = incomingShip(w, 40);
    fetchShip(w, ship);
    runUntil(w, () => ship.hatches!.some((h) => h.state === 'onQuay'), 400_000);
    const json = saveWorld(w, 'now');
    const loaded = loadWorld(json);
    expect(saveWorld(loaded, 'now')).toBe(json);
    const again = loaded.ships.find((s) => s.id === ship.id)!;
    expect(again.hatches).toEqual(ship.hatches);
    const open = again.hatches!.find((h) => h.state === 'onQuay')!;
    expect(open.pos).toBeDefined();
    expect(open.heading).toBeDefined();
    runVisit(loaded, again);
    expect(again.hatches!.every((h) => h.state === 'closed')).toBe(true);
  });
});

describe('hatchMoveWanted', () => {
  const loads = (over: Partial<BayLoads> = {}): BayLoads => ({
    deck: [0],
    holdImports: [0],
    toDeck: [0],
    toHold: [0],
    ...over,
  });
  const plan = (over: Partial<ExportPlan> = {}): ExportPlan => ({
    unplaced: new Set(),
    holdQuotaReached: false,
    ...over,
  });
  const room = () => true;

  it('opens a hold with work only once its deck is clear', () => {
    const closed = { state: 'closed' as const };
    expect(hatchMoveWanted(closed, 0, loads({ holdImports: [3] }), plan(), room)).toBe('open');
    expect(hatchMoveWanted(closed, 0, loads({ holdImports: [3], deck: [1] }), plan(), room)).toBe(
      null,
    );
    expect(hatchMoveWanted(closed, 0, loads({ toHold: [1], toDeck: [1] }), plan(), room)).toBe(
      null,
    );
    expect(hatchMoveWanted(closed, 0, loads(), plan(), room)).toBe(null); // nothing for the hold
    expect(
      hatchMoveWanted({ ...closed, craneId: 7 }, 0, loads({ holdImports: [3] }), plan(), room),
    ).toBe(null);
  });

  it('closes a hold once nothing more will come out of it or go in', () => {
    const open = { state: 'onQuay' as const, pos: { x: 0, z: 0 }, heading: 0 };
    const more = plan({ unplaced: new Set([20 as const]) });
    expect(hatchMoveWanted(open, 0, loads(), plan(), room)).toBe('close');
    expect(hatchMoveWanted(open, 0, loads({ holdImports: [1] }), plan(), room)).toBe(null);
    expect(hatchMoveWanted(open, 0, loads({ toHold: [1] }), plan(), room)).toBe(null);
    expect(hatchMoveWanted(open, 0, loads(), more, room)).toBe(null); // exports still to come
    expect(hatchMoveWanted(open, 0, loads(), more, () => false)).toBe('close'); // no room
    expect(hatchMoveWanted(open, 0, loads(), { ...more, holdQuotaReached: true }, room)).toBe(
      'close',
    );
  });
});
