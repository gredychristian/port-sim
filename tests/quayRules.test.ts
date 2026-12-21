import { describe, expect, it } from 'vitest';
import rules from '../src/data/rules.json';
import { checkPlan, shapeCost, type PlanItem } from '../src/shared/plan';
import { BUILD_RULES } from '../src/sim/build';
import { COAST_MAP } from '../src/shared/testing/coastMap';
import type { QuayShape, Structure, TrestleShape } from '../src/shared/types';
import { built } from '../src/shared/testing/built';

const NORTH = Math.PI / 2;

const quay = (x: number, z: number, lengthM = 200, widthM = 60): QuayShape => ({
  type: 'quay',
  center: { x, z },
  rotation: NORTH,
  lengthM,
  widthM,
});
/** A trestle running east-west. */
const trestle = (x: number, z: number, lengthM = 260, widthM = 10): TrestleShape => ({
  type: 'trestle',
  center: { x, z },
  rotation: 0,
  lengthM,
  widthM,
});

let key = 0;
const build = (shape: QuayShape | TrestleShape): PlanItem => ({
  key: ++key,
  action: 'build',
  shape,
});

function check(items: PlanItem[], structures: Structure[] = []) {
  return checkPlan({ items }, { money: 1e12, structures, map: COAST_MAP, rules: BUILD_RULES });
}
const reasons = (items: PlanItem[], structures: Structure[] = []) =>
  check(items, structures).issues.map((i) => i.reason);

describe('quay and trestle rules', () => {
  it('accepts a quay on the coast', () => {
    expect(reasons([build(quay(2000, -1500))])).toEqual([]);
  });

  it('rejects a quay narrower than the minimum (rules.json quay.minWidthM, at least its lanes)', () => {
    const min = BUILD_RULES.quayMinWidthM;
    expect(min).toBe(rules.quay.minWidthM);
    expect(min).toBe(60);
    expect(reasons([build(quay(2000, -1500, 200, min))])).toEqual([]);
    expect(reasons([build(quay(2000, -1500, 200, min + 25))])).toEqual([]); // wider is fine
    expect(reasons([build(quay(2000, -1500, 200, min - 1))])).toEqual([
      'Dermaga terlalu sempit: lebar paling sedikit 60 m (lajur HMC, lajur truk dan lajur lewat, baris tutup palka, dan jalan balik).',
    ]);
  });

  it('rejects a quay out at sea on its own', () => {
    expect(reasons([build(quay(2260, -1500))])).toEqual([
      'Dermaga harus menempel daratan atau tersambung ke trestle.',
    ]);
  });

  it('accepts a quay at sea joined to a trestle from the land, even overlapping it', () => {
    // Trestle x 1990..2250, quay x 2237.5..2282.5.
    expect(reasons([build(trestle(2120, -1500)), build(quay(2260, -1500))])).toEqual([]);
  });

  it('also joins a quay to a trestle that is already built', () => {
    const standing: Structure = built(7, trestle(2120, -1500));
    expect(reasons([build(quay(2260, -1500))], [standing])).toEqual([]);
  });

  it('rejects a quay whose front is not over water', () => {
    expect(reasons([build(quay(1000, -1000))])).toEqual([
      'Sisi depan dermaga harus menghadap laut.',
    ]);
  });

  it('rejects trestles that do not start on land, stay on land, or are too long', () => {
    expect(reasons([build(trestle(2500, -1500))])).toEqual([
      'Trestle harus berpangkal di daratan.',
    ]);
    expect(reasons([build(trestle(1000, -1500))])).toEqual(['Trestle harus menjorok ke laut.']);
    const max = rules.build.trestleMaxLengthM;
    expect(reasons([build(trestle(2000, -1500, max + 1))])[0]).toContain('terlalu panjang');
  });

  it('lets only a quay and a trestle overlap', () => {
    expect(reasons([build(quay(2000, -1500)), build(quay(2010, -1500))])).toEqual([
      'Tumpang tindih dengan objek lain di rencana ini.',
    ]);
    expect(reasons([build(trestle(2120, -1500)), build(trestle(2120, -1505))])).toEqual([
      'Tumpang tindih dengan objek lain di rencana ini.',
    ]);
  });

  it('will not demolish a trestle that a quay hangs on', () => {
    const standing: Structure[] = [built(1, trestle(2120, -1500)), built(2, quay(2260, -1500))];
    const result = check([{ key: 99, action: 'demolish', structureId: 1 }], standing);
    expect(result.issues).toEqual([{ key: null, reason: 'Dermaga 2 akan terputus dari daratan.' }]);
    // Demolishing both is fine.
    expect(
      reasons(
        [
          { key: 98, action: 'demolish', structureId: 1 },
          { key: 99, action: 'demolish', structureId: 2 },
        ],
        standing,
      ),
    ).toEqual([]);
  });

  it('prices quays and trestles per m² (prices.json)', () => {
    expect(shapeCost(quay(2000, -1500, 200, 30), BUILD_RULES.buildCost)).toBe(
      200 * 30 * BUILD_RULES.buildCost.quayPerM2,
    );
    expect(shapeCost(trestle(2120, -1500, 260, 10), BUILD_RULES.buildCost)).toBe(
      260 * 10 * BUILD_RULES.buildCost.trestlePerM2,
    );
  });
});
