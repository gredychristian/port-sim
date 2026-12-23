// Plan rules for yard blocks (GDD 4.3 and 4.5) on the small test map:
// land is the square x 0..2000, z -2000..0, the sea is east of it.
import { describe, expect, it } from 'vitest';
import { checkPlan, planCost, shapeCost, type PlanItem } from '../src/shared/plan';
import { BUILD_RULES } from '../src/sim/build';
import { COAST_MAP } from '../src/shared/testing/coastMap';
import type { Structure, YardBlockShape } from '../src/shared/types';
import { built } from '../src/shared/testing/built';
import { yardShapeSize } from '../src/shared/yard';
import { YARD_SLOT_LENGTH_M } from '../src/shared/geometry';

/** A new-style container yard (GDD 4.5.5): `slots` slots long, `rows` container rows + 1 truck lane wide. */
const yard = (x: number, z: number, slots = 15, rows = 6): YardBlockShape => ({
  type: 'yardBlock',
  center: { x, z },
  rotation: 0,
  ...yardShapeSize(slots, rows, BUILD_RULES.yard),
  use: 'import',
});

let key = 0;
const build = (shape: YardBlockShape): PlanItem => ({ key: ++key, action: 'build', shape });
const setUse = (structureId: number, use: 'import' | 'export'): PlanItem => ({
  key: ++key,
  action: 'setYardUse',
  structureId,
  use,
});

const reasons = (items: PlanItem[], structures: Structure[] = []) =>
  checkPlan({ items }, { money: 1e12, structures, map: COAST_MAP, rules: BUILD_RULES }).issues.map(
    (i) => i.reason,
  );

const standing: Structure = built(9, yard(1000, -1000));

describe('yard block rules', () => {
  it('accepts a block on land and prices it by area', () => {
    expect(reasons([build(yard(1000, -1000))])).toEqual([]);
    const { lengthM, widthM } = yard(1000, -1000);
    expect(shapeCost(yard(1000, -1000), BUILD_RULES.buildCost)).toBeCloseTo(
      lengthM * widthM * BUILD_RULES.buildCost.yardPerM2,
      -1,
    );
  });

  it('sizes in whole boxes: 6 to 10 rows + 1 truck lane, at least 1 slot', () => {
    expect(reasons([build(yard(1000, -1000, 15, 6))])).toEqual([]);
    expect(reasons([build(yard(1000, -1000, 15, 10))])).toEqual([]);
    expect(reasons([build(yard(1000, -1000, 1, 8))])).toEqual([]);
    expect(reasons([build(yard(1000, -1000, 15, 5))])).toEqual([
      'Container yard terlalu sempit: paling sedikit 6 baris container + 1 jalur truk.',
    ]);
    expect(reasons([build(yard(1000, -1000, 15, 11))])).toEqual([
      'Container yard terlalu lebar: paling banyak 10 baris container + 1 jalur truk.',
    ]);
    const odd = { ...yard(1000, -1000), lengthM: yard(0, 0).lengthM + 4 };
    expect(reasons([build(odd)])).toEqual([
      'Panjang container yard harus kelipatan slot (12,92 m) ditambah zona buffer 12,19 m di kedua ujung.',
    ]);
    // Whole slots with no end buffers: refused too (GDD 4.3.3).
    const noBuffers = { ...yard(1000, -1000), lengthM: 15 * YARD_SLOT_LENGTH_M };
    expect(reasons([build(noBuffers)])).toHaveLength(1);
    const between = { ...yard(1000, -1000), widthM: yard(0, 0).widthM + 1.4 };
    expect(reasons([build(between)])).toHaveLength(1);
  });

  it('refuses the old layout in a new build', () => {
    expect(reasons([build({ ...yard(1000, -1000), legacyLane: true })])).toEqual([
      'Rencana rusak: container yard baru tidak boleh bertata letak lama.',
    ]);
    expect(reasons([build({ ...yard(1000, -1000), noEndBuffer: true })])).toEqual([
      'Rencana rusak: container yard baru tidak boleh bertata letak lama.',
    ]);
  });

  it('rejects a block that reaches over the sea', () => {
    expect(reasons([build(yard(1950, -1000))])).toEqual([
      'Container yard harus seluruhnya di atas daratan.',
    ]);
  });

  it('rejects an unknown use', () => {
    const odd = { ...yard(1000, -1000), use: 'transit' } as unknown as YardBlockShape;
    expect(reasons([build(odd)])).toEqual(['Peruntukan container yard tidak dikenal.']);
  });

  it('rejects a block over another structure', () => {
    expect(reasons([build(yard(1050, -1010))], [standing])).toEqual([
      'Tumpang tindih dengan bangunan yang sudah ada.',
    ]);
  });

  it('changes the use of a built block for free', () => {
    const items = [setUse(9, 'export')];
    expect(reasons(items, [standing])).toEqual([]);
    expect(planCost({ items }, BUILD_RULES.buildCost)).toBe(0);
  });

  it('rejects a use change of something that is not a standing yard block', () => {
    const { center, rotation, lengthM, widthM } = yard(500, -500);
    const box: Structure = built(3, { type: 'testBox', center, rotation, lengthM, widthM });
    expect(reasons([setUse(3, 'export')], [box])).toEqual(['Bukan container yard.']);
    expect(reasons([setUse(99, 'export')], [standing])).toEqual(['Bangunan ini sudah tidak ada.']);
    expect(
      reasons(
        [{ key: ++key, action: 'demolish', structureId: 9 }, setUse(9, 'export')],
        [standing],
      ),
    ).toEqual(['Container yard ini juga ditandai untuk dibongkar.']);
    expect(reasons([setUse(9, 'export'), setUse(9, 'import')], [standing])).toEqual([
      'Peruntukan container yard ini sudah diubah di rencana ini.',
    ]);
  });
});
