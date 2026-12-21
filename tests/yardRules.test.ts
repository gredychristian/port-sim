// Plan rules for yard blocks (GDD 4.3 and 4.5) on the small test map:
// land is the square x 0..2000, z -2000..0, the sea is east of it.
import { describe, expect, it } from 'vitest';
import { checkPlan, planCost, shapeCost, type PlanItem } from '../src/shared/plan';
import { BUILD_RULES } from '../src/sim/build';
import { COAST_MAP } from '../src/shared/testing/coastMap';
import type { Structure, YardBlockShape } from '../src/shared/types';
import { built } from '../src/shared/testing/built';

const yard = (x: number, z: number, lengthM = 200, widthM = 40): YardBlockShape => ({
  type: 'yardBlock',
  center: { x, z },
  rotation: 0,
  lengthM,
  widthM,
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
    expect(shapeCost(yard(1000, -1000), BUILD_RULES.buildCost)).toBe(
      200 * 40 * BUILD_RULES.buildCost.yardPerM2,
    );
  });

  it('rejects a block that reaches over the sea', () => {
    expect(reasons([build(yard(1950, -1000))])).toEqual([
      'Container yard harus seluruhnya di atas daratan.',
    ]);
  });

  it('rejects a block too small for one row next to the drive lane', () => {
    expect(reasons([build(yard(1000, -1000, 200, 16))])).toEqual([
      'Container yard terlalu kecil: harus muat paling sedikit 1 row dan 1 lajur slot di luar jalur alat.',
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
