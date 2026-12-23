import { describe, expect, it } from 'vitest';
import rules from '../data/rules.json';
import { isDeckTier, isShipSlot, tierRange } from '../shared/shipStowage';
import linesJson from '../data/shipping-lines.json';
import type { Container } from '../shared/types';
import { bookExports, loadImports, pickOwners, shipsAtWork, stowSpots } from './cargo';
import { Rng } from './rng';
import { shipClassOf, spawnShip } from './systems/ships';
import { seaWorld } from './testing/terminal';
import type { World } from './world';

function newShip(w: World) {
  const ship = spawnShip(w, {
    classId: 'feeder-1000',
    lineId: 'kencana',
    name: 'MV A',
    contractId: 0,
  });
  if (typeof ship === 'string') throw new Error(ship);
  return ship;
}

describe('import containers on board', () => {
  it('brings the TEU asked for, about 2/3 of it in 40 ft containers', () => {
    const w = seaWorld();
    const list = loadImports(w, newShip(w), 600);
    const teu = list.reduce((n, c) => n + c.size / 20, 0);
    expect(teu).toBe(600);
    const share40 = (list.filter((c) => c.size === 40).length * 2) / teu;
    expect(share40).toBeGreaterThan(rules.containerMix.teuShare40ft - 0.08);
    expect(share40).toBeLessThan(rules.containerMix.teuShare40ft + 0.08);
    expect(list.every((c) => c.flow === 'import')).toBe(true);
    expect(
      list.filter((c) => c.lineId === 'kencana').every((c) => c.code.startsWith('KCSU ')),
    ).toBe(true);
    expect(w.containerChanges.filter((ch) => ch.type === 'add')).toHaveLength(list.length);
  });

  it('makes only 40 ft containers high cube, never 20 ft ones (GDD 3.1)', () => {
    const w = seaWorld();
    const ship = newShip(w);
    const list = [...loadImports(w, ship, 600), ...bookExports(w, ship, 600, 0, 3600)];
    expect(list.some((c) => c.size === 20)).toBe(true);
    expect(list.filter((c) => c.size === 20).every((c) => !c.highCube)).toBe(true);
    const share = list.filter((c) => c.size === 40 && c.highCube).length;
    expect(share).toBeGreaterThan(0); // some 40 ft are high cube
  });

  it('stows one size per stack, 40 ft on even bays, none floating, in its slots', () => {
    const w = seaWorld();
    const ship = newShip(w);
    const cls = shipClassOf(ship.classId)!;
    const st = cls.stowage;
    const list = loadImports(w, ship, 800);
    const at = new Map<string, number>();
    const sizeOfStack = new Map<string, number>();
    for (const c of list) {
      if (c.loc.at !== 'ship') throw new Error('not on board');
      const { bay, row, tier } = c.loc;
      expect(isShipSlot(st, bay, row, tier, c.size)).toBe(true);
      const deck = isDeckTier(st, tier);
      const stack = `${deck}:${Math.floor(bay / 2)}:${row}`;
      expect(sizeOfStack.get(stack) ?? c.size).toBe(c.size);
      sizeOfStack.set(stack, c.size);
      at.set(`${bay}:${row}:${tier}`, c.id);
    }
    expect(at.size).toBe(list.length); // no two in one place
    for (const c of list) {
      if (c.loc.at !== 'ship') continue;
      // On the bottom of its zone (the hold floor or the hatch cover), or on another one.
      const first = tierRange(st, isDeckTier(st, c.loc.tier)).first;
      if (c.loc.tier > first) {
        expect(at.has(`${c.loc.bay}:${c.loc.row}:${c.loc.tier - 1}`)).toBe(true);
      }
    }
  });

  it('puts about deckShare of the TEU on deck, the rest in the hold', () => {
    const w = seaWorld();
    const ship = newShip(w);
    const st = shipClassOf(ship.classId)!.stowage;
    const list = loadImports(w, ship, 300);
    const teu = (deck: boolean) =>
      list
        .filter((c) => c.loc.at === 'ship' && isDeckTier(st, c.loc.tier) === deck)
        .reduce((n, c) => n + c.size / 20, 0);
    expect(teu(true) / 300).toBeCloseTo(st.deckShare, 1);
    expect(teu(false)).toBeGreaterThan(0);
  });

  it('is the same for the same seed', () => {
    const a = seaWorld();
    const b = seaWorld();
    const strip = (w: World) => loadImports(w, newShip(w), 50);
    expect(strip(a)).toEqual(strip(b));
  });
});

describe('export containers booked on a ship', () => {
  it('wait at their shippers, each with a receive job due in the window', () => {
    const w = seaWorld();
    const ship = newShip(w);
    const list = bookExports(w, ship, 30, 1000, 4600);
    expect(list.reduce((n, c) => n + c.size / 20, 0)).toBe(30);
    expect(list.every((c) => c.flow === 'export' && c.loc.at === 'outside')).toBe(true);
    expect(list.every((c) => c.contractId === ship.contractId)).toBe(true);
    expect(w.jobs).toHaveLength(list.length);
    for (const j of w.jobs) {
      expect(j).toMatchObject({ kind: 'receive', stage: 'waiting', shipId: ship.id });
      expect(j.startAt).toBeGreaterThanOrEqual(1000);
      expect(j.startAt).toBeLessThanOrEqual(4600);
    }
    // The ship waits for them.
    expect(shipsAtWork(w).has(ship.id)).toBe(true);
  });

  it('stowage: the lowest place first, one size per stack, counting those on their way', () => {
    const w = seaWorld();
    const ship = newShip(w);
    const st = shipClassOf(ship.classId)!.stowage;
    // Empty, every cover closed: each hold (to open) and each deck takes one.
    const empty = stowSpots(w, ship, 40);
    expect(empty).toHaveLength(st.bays40 * (st.hold.rows + st.deck.rows));
    expect(empty.every((s) => s.height === 0 && s.bay % 2 === 0)).toBe(true);
    expect(empty.filter((s) => !s.deck).every((s) => s.opens)).toBe(true);

    // A 20 ft container on deck at bay 1, row 0: that stack takes no 40 ft,
    // and the hold of that 40 ft bay cannot be opened any more.
    const deck1 = st.hold.tiers + 1;
    const [c20] = bookExports(w, ship, 1, 0, 0);
    c20!.loc = { at: 'ship', shipId: ship.id, bay: 1, row: 0, tier: deck1 };
    const spots40 = stowSpots(w, ship, 40);
    expect(spots40.some((s) => s.deck && s.bay === 0 && s.row === 0)).toBe(false);
    expect(spots40.some((s) => !s.deck && s.bay === 0)).toBe(false);
    // A 20 ft goes on the lower column of it: bay 0.
    const first = (deck: boolean) =>
      stowSpots(w, ship, 20).find((s) => s.deck === deck && s.row === 0 && s.bay < 2);
    expect(first(true)).toEqual({ bay: 0, row: 0, deck: true, height: 0, opens: false });
    // A load on its way to bay 0, row 0 on deck counts: both columns are 1 high now.
    const [next] = bookExports(w, ship, 1, 0, 0);
    w.jobs.push({
      id: w.nextId++,
      kind: 'load',
      containerId: next!.id,
      stage: 'toBlock',
      shipId: ship.id,
      toShip: { bay: 0, row: 0, deck: true },
    });
    expect(first(true)).toEqual({ bay: 0, row: 0, deck: true, height: 1, opens: false });
  });

  it('a hold takes loads only with its cover off, a deck only with it on', () => {
    const w = seaWorld();
    const ship = newShip(w);
    const hs = ship.hatches!;
    hs[2] = { state: 'onQuay', pos: { x: 0, z: 0 }, heading: 0 };
    hs[3] = { state: 'lifted', craneId: 99 };
    const spots = stowSpots(w, ship, 40);
    const bays = (deck: boolean) =>
      new Set(spots.filter((s) => s.deck === deck).map((s) => s.bay / 2));
    expect(bays(true).has(2)).toBe(false); // its cover is on the quay
    expect(bays(true).has(3)).toBe(false); // on a crane
    expect(bays(false).has(2)).toBe(true);
    expect(spots.filter((s) => !s.deck && s.bay === 4).every((s) => !s.opens)).toBe(true);
    expect(spots.filter((s) => !s.deck && s.bay === 0).every((s) => s.opens)).toBe(true);
  });
});

describe('owners of the containers on a ship (GDD 3.3.7)', () => {
  const prefixOf = new Map(linesJson.lines.map((l) => [l.id, l.kodePrefix]));
  const { ownShareMin, ownShareMax, otherLinesMax } = rules.cargoOwners;

  /** Checks one load: mostly the ship's line, a few other lines, codes of their owners. */
  function checkLoad(list: Container[], lineId: string): void {
    const n = list.length;
    const own = list.filter((c) => c.lineId === lineId).length;
    // Rounded to whole containers: one container of slack either way.
    expect(own).toBeGreaterThanOrEqual(Math.floor(n * ownShareMin) - 1);
    expect(own).toBeLessThanOrEqual(Math.ceil(n * ownShareMax) + 1);
    const others = new Set(list.map((c) => c.lineId).filter((id) => id !== lineId));
    expect(others.size).toBeLessThanOrEqual(otherLinesMax);
    for (const c of list) {
      expect(prefixOf.has(c.lineId)).toBe(true);
      expect(c.code.startsWith(`${prefixOf.get(c.lineId)}U `)).toBe(true);
    }
  }

  it("are mostly the ship's line, with 1 to 3 other lines, imports and exports, several seeds", () => {
    let withOthers = 0;
    for (const seed of [1, 2, 3, 42, 777]) {
      const w = seaWorld();
      w.rng = new Rng(seed);
      const ship = newShip(w);
      const imports = loadImports(w, ship, 400);
      const exports = bookExports(w, ship, 300, 0, 3600);
      for (const list of [imports, exports]) {
        checkLoad(list, ship.lineId);
        if (list.some((c) => c.lineId !== ship.lineId)) withOthers++;
      }
      // The contract, the flow, and the TEU stay the ship's.
      expect(imports.every((c) => c.contractId === ship.contractId)).toBe(true);
      expect(exports.reduce((t, c) => t + c.size / 20, 0)).toBe(300);
    }
    expect(withOthers).toBe(10); // big loads always carry some other lines
  });

  it("keeps the ship's line the biggest owner in small loads", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const w = seaWorld();
      w.rng = new Rng(seed);
      for (const n of [1, 2, 3, 5, 8, 13]) {
        const owners = pickOwners(w, 'kencana', n);
        expect(owners).toHaveLength(n);
        const count = new Map<string, number>();
        for (const o of owners) count.set(o, (count.get(o) ?? 0) + 1);
        const own = count.get('kencana') ?? 0;
        for (const [id, k] of count) if (id !== 'kencana') expect(k).toBeLessThan(own);
        expect(count.size - 1).toBeLessThanOrEqual(otherLinesMax);
      }
    }
  });

  it('is the same for the same seed', () => {
    const run = () => {
      const w = seaWorld();
      w.rng = new Rng(9);
      const ship = newShip(w);
      const pick = (c: Container) => [c.lineId, c.code];
      return [loadImports(w, ship, 200).map(pick), bookExports(w, ship, 200, 0, 3600).map(pick)];
    };
    expect(run()).toEqual(run());
  });
});
