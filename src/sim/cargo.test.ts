import { describe, expect, it } from 'vitest';
import rules from '../data/rules.json';
import { bookExports, loadImports, shipsAtWork, stowSpots } from './cargo';
import { shipClassOf, spawnShip } from './systems/ships';
import { seaWorld } from './testing/terminal';
import type { World } from './world';

function newShip(w: World) {
  const ship = spawnShip(w, {
    classId: 'feeder-1700',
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
    const list = loadImports(w, newShip(w), 1000);
    const teu = list.reduce((n, c) => n + c.size / 20, 0);
    expect(teu).toBe(1000);
    const share40 = (list.filter((c) => c.size === 40).length * 2) / teu;
    expect(share40).toBeGreaterThan(rules.containerMix.teuShare40ft - 0.08);
    expect(share40).toBeLessThan(rules.containerMix.teuShare40ft + 0.08);
    expect(list.every((c) => c.flow === 'import' && c.code.startsWith('KCSU '))).toBe(true);
    expect(w.containerChanges.filter((ch) => ch.type === 'add')).toHaveLength(list.length);
  });

  it('stows one size per stack, 40 ft on even bays, none floating', () => {
    const w = seaWorld();
    const ship = newShip(w);
    const cls = shipClassOf(ship.classId)!;
    const list = loadImports(w, ship, 800);
    const at = new Map<string, number>();
    const sizeOfStack = new Map<string, number>();
    for (const c of list) {
      if (c.loc.at !== 'ship') throw new Error('not on board');
      const { bay, row, tier } = c.loc;
      expect(bay).toBeLessThan(cls.bays);
      expect(row).toBeLessThan(cls.rows);
      expect(tier).toBeLessThanOrEqual(cls.tiersBelow + cls.tiersAbove);
      if (c.size === 40) expect(bay % 2).toBe(0);
      const stack = `${Math.floor(bay / 2)}:${row}`;
      expect(sizeOfStack.get(stack) ?? c.size).toBe(c.size);
      sizeOfStack.set(stack, c.size);
      at.set(`${bay}:${row}:${tier}`, c.id);
    }
    expect(at.size).toBe(list.length); // no two in one place
    for (const c of list) {
      if (c.loc.at === 'ship' && c.loc.tier > 1) {
        expect(at.has(`${c.loc.bay}:${c.loc.row}:${c.loc.tier - 1}`)).toBe(true);
      }
    }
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
    expect(list.every((c) => c.lineId === ship.lineId)).toBe(true);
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
    const cls = shipClassOf(ship.classId)!;
    const empty = stowSpots(w, ship, 40);
    expect(empty).toHaveLength((cls.bays / 2) * cls.rows);
    expect(empty.every((s) => s.height === 0 && s.bay % 2 === 0)).toBe(true);

    // A 20 ft container on board at bay 1, row 0: that stack takes no 40 ft.
    const [c20] = bookExports(w, ship, 1, 0, 0);
    c20!.loc = { at: 'ship', shipId: ship.id, bay: 1, row: 0, tier: 1 };
    expect(stowSpots(w, ship, 40).some((s) => s.bay === 0 && s.row === 0)).toBe(false);
    // A 20 ft goes on the lower column of it: bay 0.
    expect(stowSpots(w, ship, 20).find((s) => s.row === 0 && s.bay < 2)).toEqual({
      bay: 0,
      row: 0,
      height: 0,
    });
    // A load on its way to bay 0, row 0 counts: both columns are 1 high now.
    const [next] = bookExports(w, ship, 1, 0, 0);
    w.jobs.push({
      id: w.nextId++,
      kind: 'load',
      containerId: next!.id,
      stage: 'toBlock',
      shipId: ship.id,
      toShip: { bay: 0, row: 0 },
    });
    expect(stowSpots(w, ship, 20).find((s) => s.row === 0 && s.bay < 2)).toEqual({
      bay: 0,
      row: 0,
      height: 1,
    });
  });
});
