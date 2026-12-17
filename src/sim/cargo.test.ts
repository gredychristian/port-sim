import { describe, expect, it } from 'vitest';
import rules from '../data/rules.json';
import { loadImports } from './cargo';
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
