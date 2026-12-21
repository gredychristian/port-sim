import { describe, expect, it } from 'vitest';
import type { Plan, PlanItem } from '../shared/plan';
import { flatHeightmap, GROUND_M, isLand, sampleHeight } from '../shared/terrain/heightmap';
import type { GameMap, StructureShape, TestBoxShape, YardBlockShape } from '../shared/types';
import { COAST_MAP } from '../shared/testing/coastMap';
import { applyPlan } from './build';
import { applyCommand } from './commands';
import { PRICES } from './prices';
import { buildSnapshot } from './snapshot';
import { createWorld, type World } from './world';

/** A small made-up map: land is the square x 0..2000, z -2000..0 (5 m high), the rest is sea. */
const MAP: GameMap = COAST_MAP;

function world(money = 100_000_000_000): World {
  const w = createWorld({ mapId: 'test', mode: 'career', seed: 1 });
  w.map = MAP;
  w.money = money;
  w.nextId = 100;
  return w;
}

function box(x: number, z: number, lengthM = 100, widthM = 50): TestBoxShape {
  return { type: 'testBox', center: { x, z }, rotation: 0, lengthM, widthM };
}

const build = (key: number, shape: TestBoxShape): PlanItem => ({ key, action: 'build', shape });

/** 200 x 40 m on land: 15 slot lanes, 8 rows. */
function yardBlock(): YardBlockShape {
  return {
    type: 'yardBlock',
    center: { x: 1000, z: -1000 },
    rotation: 0,
    lengthM: 200,
    widthM: 40,
    use: 'import',
  };
}
const plan = (...items: PlanItem[]): Plan => ({ items });

/** 100 x 50 m at testBoxPerM2. */
const BOX_COST = 100 * 50 * PRICES.buildCost.testBoxPerM2;

describe('applyPlan', () => {
  it('starts a new game with the starting money from rules.json', () => {
    const w = createWorld({ mapId: 'test', mode: 'career', seed: 1 });
    expect(w.money).toBe(PRICES.startingMoney);
  });

  it('enough money: takes the cost and builds every object', () => {
    const w = world();
    const result = applyPlan(w, plan(build(1, box(500, -500)), build(2, box(1000, -1000))));
    expect(result).toEqual({ ok: true });
    expect(w.money).toBe(100_000_000_000 - 2 * BOX_COST);
    expect(w.structures).toEqual([
      { id: 100, kind: 'testBox', name: 'Kotak Uji 1', ...box(500, -500) },
      { id: 101, kind: 'testBox', name: 'Kotak Uji 2', ...box(1000, -1000) },
    ]);
    expect(w.nextId).toBe(102);
  });

  it('sends the new structures once, in the next snapshot', () => {
    const w = world();
    applyPlan(w, plan(build(1, box(500, -500))));
    expect(buildSnapshot(w).structures).toHaveLength(1);
    expect(buildSnapshot(w).structures).toBeNull();
  });

  it('exactly enough money is enough', () => {
    const w = world(BOX_COST);
    expect(applyPlan(w, plan(build(1, box(500, -500)))).ok).toBe(true);
    expect(w.money).toBe(0);
  });

  it('not enough money: rejects the whole plan and changes nothing', () => {
    const w = world(BOX_COST * 2 - 1);
    const result = applyPlan(w, plan(build(1, box(500, -500)), build(2, box(1000, -1000))));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues).toEqual([
      { key: null, reason: expect.stringContaining('Uang tidak cukup') },
    ]);
    expect(w.money).toBe(BOX_COST * 2 - 1);
    expect(w.structures).toEqual([]);
    expect(w.nextId).toBe(100);
    expect(w.structuresChanged).toBe(false);
  });

  it('an invalid object: rejects the whole plan and names that object', () => {
    const w = world();
    const result = applyPlan(
      w,
      plan(
        build(1, box(500, -500)), // fine
        build(2, box(2500, -500)), // in the sea
        build(3, box(500, -1500, 0, 50)), // no length
        build(4, box(-10, -500)), // outside the map
      ),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues?.map((i) => i.key)).toEqual([2, 3, 4]);
    expect(result.reason).toContain('3 masalah');
    expect(w.money).toBe(100_000_000_000);
    expect(w.structures).toEqual([]);
  });

  it('rejects a box that reaches over the coastline', () => {
    const w = world();
    const result = applyPlan(w, plan(build(1, box(1980, -500))));
    expect(result).toEqual({
      ok: false,
      reason: 'Harus seluruhnya di atas daratan.',
      issues: [{ key: 1, reason: 'Harus seluruhnya di atas daratan.' }],
    });
  });

  it('rejects overlap with a built structure and inside the plan, but allows touching', () => {
    const w = world();
    applyPlan(w, plan(build(1, box(500, -500))));
    const result = applyPlan(
      w,
      plan(
        build(1, box(550, -500)), // overlaps the built one
        build(2, box(1000, -1000)),
        build(3, box(1050, -1000)), // overlaps key 2
        build(4, box(600, -500)), // touches the built one at x = 550
      ),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues?.map((i) => i.key)).toEqual([1, 3]);
  });

  it('demolishes, and the freed space can be built on in the same plan', () => {
    const w = world();
    applyPlan(w, plan(build(1, box(500, -500))));
    const moneyBefore = w.money;
    const result = applyPlan(
      w,
      plan({ key: 1, action: 'demolish', structureId: 100 }, build(2, box(520, -500))),
    );
    expect(result).toEqual({ ok: true });
    // A new name number: the demolished box's "Kotak Uji 1" is not used again.
    expect(w.structures).toEqual([
      { id: 101, kind: 'testBox', name: 'Kotak Uji 2', ...box(520, -500) },
    ]);
    expect(w.money).toBe(moneyBefore - BOX_COST);
  });

  it('rejects demolishing a structure that does not exist', () => {
    const w = world();
    const result = applyPlan(w, plan({ key: 7, action: 'demolish', structureId: 999 }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues).toEqual([{ key: 7, reason: 'Bangunan ini sudah tidak ada.' }]);
  });

  it('rejects an empty plan', () => {
    const result = applyPlan(world(), plan());
    expect(result).toMatchObject({ ok: false, reason: 'Rencana masih kosong.' });
  });

  it('builds a trestle and the quay at its end together', () => {
    const w = world(1e12);
    w.map = COAST_MAP;
    const trestle = {
      type: 'trestle' as const,
      center: { x: 2120, z: -1500 },
      rotation: 0,
      lengthM: 260,
      widthM: 10,
    };
    const quay = {
      type: 'quay' as const,
      center: { x: 2260, z: -1500 },
      rotation: Math.PI / 2,
      lengthM: 200,
      widthM: 30,
    };
    const result = applyPlan(w, {
      items: [
        { key: 1, action: 'build', shape: trestle },
        { key: 2, action: 'build', shape: quay },
      ],
    });
    expect(result).toEqual({ ok: true });
    expect(w.structures.map((s) => s.type)).toEqual(['trestle', 'quay']);
    expect(w.money).toBe(
      1e12 - 260 * 10 * PRICES.buildCost.trestlePerM2 - 200 * 30 * PRICES.buildCost.quayPerM2,
    );
    // The quay alone, without its trestle, is rejected.
    const alone = applyPlan(world(1e12), { items: [{ key: 1, action: 'build', shape: quay }] });
    expect(alone.ok).toBe(false);
  });

  it('builds a yard block with its YardBlock, changes its use, and demolishes both', () => {
    const w = world(1e12);
    const perfBlock = { ...yardBlock(), id: 5 }; // made outside the plan (perf test)
    w.yardBlocks.push({
      id: 5,
      origin: perfBlock.center,
      rotation: 0,
      bays: 2,
      rows: 1,
      slotSizes: [40],
      use: 'import',
    });
    expect(applyPlan(w, { items: [{ key: 1, action: 'build', shape: yardBlock() }] }).ok).toBe(
      true,
    );
    expect(w.structures).toEqual([
      { id: 100, kind: 'yardBlock', name: 'Blok Yard 1', ...yardBlock() },
    ]);
    expect(w.yardBlocks.map((b) => [b.id, b.use])).toEqual([
      [5, 'import'],
      [100, 'import'],
    ]);
    expect(w.yardBlocks[1]!.rows).toBe(8);

    const before = w.structures[0];
    const change = applyPlan(w, {
      items: [{ key: 2, action: 'setYardUse', structureId: 100, use: 'export' }],
    });
    expect(change.ok).toBe(true);
    expect(w.structures[0]).toMatchObject({ id: 100, use: 'export' });
    expect(w.structures[0]).not.toBe(before); // replaced, never changed in place
    expect(w.yardBlocks[1]!.use).toBe('export');
    expect(buildSnapshot(w).structures).toHaveLength(1);

    applyPlan(w, { items: [{ key: 3, action: 'demolish', structureId: 100 }] });
    expect(w.structures).toEqual([]);
    expect(w.yardBlocks.map((b) => b.id)).toEqual([5]);
  });

  it('keeps only the known fields of a shape', () => {
    const w = world();
    const shape = { ...box(500, -500), color: 'red' } as TestBoxShape;
    applyPlan(w, plan(build(1, shape)));
    expect(w.structures[0]).toEqual({
      id: 100,
      kind: 'testBox',
      name: 'Kotak Uji 1',
      ...box(500, -500),
    });
  });

  it('setYardUse (3D panel): changes the use of a built container yard for free', () => {
    const w = world();
    applyPlan(w, { items: [{ key: 1, action: 'build', shape: yardBlock() }] });
    const money = w.money;
    expect(applyCommand(w, { type: 'setYardUse', blockId: 100, use: 'export' })).toEqual({
      ok: true,
    });
    expect(w.structures[0]).toMatchObject({ id: 100, use: 'export' });
    expect(w.yardBlocks[0]!.use).toBe('export');
    expect(w.money).toBe(money);
    const notYard = applyCommand(w, { type: 'setYardUse', blockId: 999, use: 'import' });
    expect(notYard.ok).toBe(false);
  });
});

describe('flattening the ground (GDD 4.1)', () => {
  // COAST_MAP land is 5 m high away from the coast; buildings stand at GROUND_M (2 m).
  it('flattens the ground under a new building, sends it once, and names the area', () => {
    const w = world();
    const before = w.map!.terrain;
    expect(sampleHeight(before, 500, -500)).toBeCloseTo(5);
    applyPlan(w, plan(build(1, box(500, -500))));
    const after = w.map!.terrain;
    expect(after).not.toBe(before); // a new object: caches see the change
    expect(sampleHeight(after, 500, -500)).toBeCloseTo(GROUND_M);
    expect(sampleHeight(after, 1500, -1500)).toBeCloseTo(5); // far away: as it was
    expect(sampleHeight(before, 500, -500)).toBeCloseTo(5); // the old terrain is never changed
    const event = w.events.find((e) => e.type === 'terrainChanged');
    expect(event).toMatchObject({ type: 'terrainChanged' });
    const area = (event as { area: { minX: number; maxX: number } }).area;
    expect(area.minX).toBeLessThanOrEqual(450);
    expect(area.maxX).toBeGreaterThanOrEqual(550);
    const snap = buildSnapshot(w);
    expect(snap.terrain).toBe(after);
    expect(buildSnapshot(w).terrain).toBeNull();
  });

  it('never raises the sea under a quay: the coast stays where it was', () => {
    const w = world();
    const quay: StructureShape = {
      type: 'quay',
      center: { x: 2000, z: -1000 },
      rotation: Math.PI / 2,
      lengthM: 300,
      widthM: 30,
    };
    applyPlan(w, plan({ key: 1, action: 'build', shape: quay }));
    const t = w.map!.terrain;
    expect(isLand(t, 1990, -1000)).toBe(true);
    expect(isLand(t, 2010, -1000)).toBe(false);
    // Land under it, higher than the ground, is lowered (nothing pokes through the deck).
    for (let x = 1985; x <= 2015; x += 5) {
      expect(sampleHeight(t, x, -1000)).toBeLessThanOrEqual(GROUND_M + 1e-6);
    }
  });

  it('sends no terrain change when the ground is already flat', () => {
    const w = world();
    const flat = { ...MAP, terrain: flatHeightmap(GROUND_M) };
    w.map = flat;
    applyPlan(w, plan(build(1, box(500, -500))));
    expect(w.map).toBe(flat);
    expect(w.events.some((e) => e.type === 'terrainChanged')).toBe(false);
    expect(buildSnapshot(w).terrain).toBeNull();
  });
});
