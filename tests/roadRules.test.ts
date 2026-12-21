// Plan rules for roads and gates (GDD 4.3 and 4.5) on the small test map:
// land is the square x 0..2000, z -2000..0, the sea is east of it.
import { describe, expect, it } from 'vitest';
import rules from '../src/data/rules.json';
import { checkPlan, shapeCost, shapePolygon, type PlanItem } from '../src/shared/plan';
import { BUILD_RULES } from '../src/sim/build';
import { buildRoadNetwork, targetNode } from '../src/shared/roadGraph';
import { COAST_MAP } from '../src/shared/testing/coastMap';
import type {
  GateShape,
  RoadShape,
  Structure,
  StructureShape,
  YardBlockShape,
} from '../src/shared/types';
import { fitRoadEnds, roadFromPoints, snapRoadPoint } from '../src/ui/drawRoad';
import { built } from '../src/shared/testing/built';

/** An east-west road. */
const road = (x: number, z: number, lengthM = 200, widthM = 10, oneWay = false): RoadShape => ({
  type: 'road',
  center: { x, z },
  rotation: 0,
  lengthM,
  widthM,
  oneWay,
});
const gate = (x: number, z: number, rotation = 0): GateShape => ({
  type: 'gate',
  center: { x, z },
  rotation,
  lengthM: rules.gate.lengthM,
  widthM: rules.gate.widthM,
});
const yard: YardBlockShape = {
  type: 'yardBlock',
  center: { x: 1000, z: -1000 },
  rotation: 0,
  lengthM: 200,
  widthM: 40,
  use: 'import',
};

let key = 0;
const build = (shape: StructureShape): PlanItem => ({ key: ++key, action: 'build', shape });
const reasons = (shapes: StructureShape[], structures: Structure[] = []) =>
  checkPlan(
    { items: shapes.map(build) },
    { money: 1e12, structures, map: COAST_MAP, rules: BUILD_RULES },
  ).issues.map((i) => i.reason);

describe('road rules', () => {
  it('accepts a road on land and prices it by area', () => {
    expect(reasons([road(500, -500)])).toEqual([]);
    expect(shapeCost(road(500, -500), BUILD_RULES.buildCost)).toBe(
      200 * 10 * BUILD_RULES.buildCost.roadPerM2,
    );
  });

  it('rejects a road too narrow or too wide', () => {
    const msg = `Lebar jalan harus ${rules.road.minWidthM} sampai ${rules.road.maxWidthM} m.`;
    expect(reasons([road(500, -500, 200, rules.road.minWidthM - 1)])).toEqual([msg]);
    expect(reasons([road(500, -900, 200, rules.road.maxWidthM + 1)])).toEqual([msg]);
  });

  it('rejects a road that reaches over the sea', () => {
    expect(reasons([road(1950, -500)])).toEqual(['Jalan harus seluruhnya di atas daratan.']);
  });

  it('rejects a road without a known direction', () => {
    const odd = { ...road(500, -500), oneWay: 'yes' } as unknown as RoadShape;
    expect(reasons([odd])).toEqual(['Arah jalan tidak dikenal.']);
  });

  it('lets roads cross and join each other and gates', () => {
    const crossing: RoadShape = { ...road(500, -500), rotation: Math.PI / 2 };
    expect(reasons([road(500, -500), crossing, gate(600, -500)])).toEqual([]);
  });

  it('rejects a road over a yard block, but a road along its edge is fine', () => {
    const standing: Structure = built(9, yard);
    expect(reasons([road(1000, -1000)], [standing])).toEqual([
      'Tumpang tindih dengan bangunan yang sudah ada.',
    ]);
    expect(reasons([road(1000, -1025)], [standing])).toEqual([]); // touches the south edge
  });
});

describe('gate rules', () => {
  it('accepts a gate of the size in rules.json, turned any way', () => {
    expect(reasons([gate(500, -500, 0.7)])).toEqual([]);
  });

  it('rejects a gate of another size', () => {
    const big = { ...gate(500, -500), lengthM: rules.gate.lengthM + 5 };
    expect(reasons([big])).toEqual([
      `Ukuran gate harus ${rules.gate.lengthM} × ${rules.gate.widthM} m.`,
    ]);
  });

  it('rejects a gate over the sea or over another gate', () => {
    expect(reasons([gate(1995, -500)])).toEqual(['Gate harus seluruhnya di atas daratan.']);
    expect(reasons([gate(500, -500), gate(510, -500)])).toEqual([
      'Tumpang tindih dengan objek lain di rencana ini.',
    ]);
  });

  it('a road snapped to a container yard at an angle touches it, without overlap', () => {
    // From the south-west, about 35 degrees off the yard's south edge normal.
    const from = { x: 860, z: -900 };
    const snap = snapRoadPoint({ x: 941, z: -981 }, [], [], 5, { outlines: [shapePolygon(yard)] });
    expect(snap?.kind).toBe('outline');
    expect(snap?.at.z).toBeCloseTo(-980); // on the yard's south edge (z = -1000 + 20)
    const [a, b] = fitRoadEnds(from, snap!.at, 10, [shapePolygon(yard)]);
    const r = roadFromPoints(a, b, 10, false)!;
    // Unfitted, the road's corner reaches into the yard.
    expect(reasons([roadFromPoints(from, snap!.at, 10, false)!, yard])).not.toEqual([]);
    expect(reasons([r, yard])).toEqual([]);
    const graph = buildRoadNetwork([r, yard], COAST_MAP, rules.road);
    expect(targetNode(graph, yard, rules.road.joinToleranceM)).not.toBeNull();
  });

  it('lets a road join a gate only at its open ends, in line with it', () => {
    // Gate at (600, -500) facing east: its open ends are at x = 585 and x = 615.
    expect(reasons([road(500, -500, 170), gate(600, -500)])).toEqual([]); // ends at x = 585
    expect(reasons([road(715, -500), gate(600, -500)])).toEqual([]); // from the east end
    const side: RoadShape = { ...road(600, -430, 120), rotation: Math.PI / 2 }; // into its north side
    expect(reasons([side, gate(600, -500)])).toEqual([
      'Jalan harus masuk gate lurus dari ujungnya yang terbuka, bukan dari samping.',
    ]);
    const skew: RoadShape = { ...road(500, -505, 170), rotation: 0.1 };
    expect(reasons([skew, gate(600, -500)])).toHaveLength(1);
    // A road that passes by without touching the gate is fine.
    expect(reasons([road(600, -560), gate(600, -500)])).toEqual([]);
  });
});
