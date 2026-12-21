// Curved roads and branching off the middle of a road (GDD 4.3.4), on the
// small test map: land is the square x 0..2000, z -2000..0, the sea is
// east of it.
import { describe, expect, it } from 'vitest';
import rules from '../src/data/rules.json';
import { checkPlan, shapeCost, type PlanItem } from '../src/shared/plan';
import { cumulative, roadLengthM, roadPath } from '../src/shared/road';
import { buildRoadNetwork, junctionsOf } from '../src/shared/roadGraph';
import { COAST_MAP } from '../src/shared/testing/coastMap';
import type {
  RoadShape,
  Structure,
  StructureShape,
  Vec2,
  YardBlockShape,
} from '../src/shared/types';
import { BUILD_RULES } from '../src/sim/build';
import { rebuildRoadGraph } from '../src/sim/nav/roadGraph';
import { createTraffic, spawnVehicle, vehicles } from '../src/sim/systems/vehicles';
import { createWorld } from '../src/sim/world';
import { roadEndsOf, roadFromPoints, roadPathsOf, snapRoadPoint } from '../src/ui/drawRoad';
import { built } from '../src/shared/testing/built';

/** A road from a to b, curved toward bend when given (as the road tool makes it). */
function road(a: Vec2, b: Vec2, bend?: Vec2, widthM = 10): RoadShape {
  return roadFromPoints(a, b, widthM, false, bend)!;
}

// A quarter turn on land: east from (500, -500) to the bend (700, -500), then north to (700, -700).
const A = { x: 500, z: -500 };
const C = { x: 700, z: -500 };
const B = { x: 700, z: -700 };

let key = 0;
const build = (shape: StructureShape): PlanItem => ({ key: ++key, action: 'build', shape });
const reasons = (shapes: StructureShape[], structures: Structure[] = []) =>
  checkPlan(
    { items: shapes.map(build) },
    { money: 1e12, structures, map: COAST_MAP, rules: BUILD_RULES },
  ).issues.map((i) => i.reason);

describe('curved roads: drawing', () => {
  it('a bend point on the straight line makes a straight road', () => {
    expect(road(A, B, { x: 600, z: -600 }).bend).toBeUndefined();
    expect(road(A, B, C).bend).toEqual(C);
  });

  it('the next road snaps to going on along the curve at its end', () => {
    const ends = roadEndsOf([road(A, B, C)]);
    const atB = ends.find((e) => Math.hypot(e.at.x - B.x, e.at.z - B.z) < 1e-6)!;
    // The curve arrives at B going north: out past B is north (90 degrees).
    expect(Math.sin(atB.outward)).toBeCloseTo(1);
  });
});

describe('curved roads: plan rules', () => {
  it('accepts a gentle curve and prices it by its length along the curve', () => {
    const r = road(A, B, C);
    expect(reasons([r])).toEqual([]);
    expect(shapeCost(r, BUILD_RULES.buildCost)).toBe(
      Math.round(roadLengthM(r) * 10 * BUILD_RULES.buildCost.roadPerM2),
    );
  });

  it('rejects a curve sharper than road.minCurveRadiusM', () => {
    // A hairpin: both ends close together, the bend far out.
    const r = road({ x: 500, z: -500 }, { x: 500, z: -520 }, { x: 700, z: -510 });
    expect(reasons([r])).toEqual([
      `Tikungan terlalu tajam: jari-jari paling kecil ${rules.road.minCurveRadiusM} m.`,
    ]);
  });

  it('checks overlap along the curve, not along the straight line between its ends', () => {
    const yard = (x: number, z: number): YardBlockShape => ({
      type: 'yardBlock',
      center: { x, z },
      rotation: 0,
      lengthM: 60,
      widthM: 40,
      use: 'import',
    });
    // Inside the turn, on the straight line A-B but clear of the curve: fine.
    expect(reasons([road(A, B, C), yard(600, -600)])).toEqual([]);
    // Toward the bend, where the curve runs (far from the line A-B): overlaps.
    expect(reasons([road(A, B, C), yard(670, -530)])).toEqual([
      'Tumpang tindih dengan objek lain di rencana ini.',
    ]);
  });

  it('a curve must stay on land', () => {
    // East coast at x = 2000: the chord is on land, the curve bulges over the sea.
    const r = road({ x: 1950, z: -500 }, { x: 1950, z: -700 }, { x: 2100, z: -600 });
    expect(reasons([r])).toEqual(['Jalan harus seluruhnya di atas daratan.']);
  });
});

describe('curved roads: road graph and traffic', () => {
  it('an edge along a curve keeps its points and its length along the curve', () => {
    const r = road(A, B, C);
    const graph = buildRoadNetwork([r], null, rules.road);
    expect(graph.nodes).toHaveLength(2);
    const edge = graph.edges[0]!;
    expect(edge.path!.length).toBe(roadPath(r).length);
    expect(edge.lengthM).toBeCloseTo(roadLengthM(r));
  });

  it('a truck drives along the curve, staying in its lane', () => {
    const r = road(A, B, C);
    const w = createWorld({ mapId: 'test', mode: 'sandbox', seed: 7 });
    w.structures = [built(1, r)];
    rebuildRoadGraph(w);
    w.traffic = createTraffic(w.roadGraph);
    const near = (p: Vec2) =>
      w.roadGraph.nodes.findIndex((n) => Math.hypot(n.pos.x - p.x, n.pos.z - p.z) < 1e-6);
    const v = spawnVehicle(w, 'terminal-truck', near(A), near(B))!;
    const path = roadPath(r);
    const cum = cumulative(path);
    let worst = 0;
    for (let i = 0; i < 200 && v.state !== 'arrived'; i++) {
      vehicles(w, 1);
      w.gameTime++;
      // Distance of the truck's middle from the center line: about a quarter width (its lane).
      let d = Infinity;
      for (let k = 0; k + 1 < path.length; k++) {
        const a = path[k]!;
        const b = path[k + 1]!;
        const len = cum[k + 1]! - cum[k]!;
        const t = Math.max(
          0,
          Math.min(
            1,
            ((v.pos.x - a.x) * (b.x - a.x) + (v.pos.z - a.z) * (b.z - a.z)) / (len * len),
          ),
        );
        d = Math.min(
          d,
          Math.hypot(v.pos.x - a.x - (b.x - a.x) * t, v.pos.z - a.z - (b.z - a.z) * t),
        );
      }
      worst = Math.max(worst, d);
    }
    expect(v.state).toBe('arrived');
    expect(worst).toBeLessThan(r.widthM / 2);
  });
});

describe('branching off the middle of a road', () => {
  const main = road({ x: 400, z: -800 }, { x: 1000, z: -800 });

  it('a road end snaps onto the middle of a road under the cursor', () => {
    const more = { roads: roadPathsOf([main]) };
    const snap = snapRoadPoint({ x: 703, z: -802 }, roadEndsOf([main]), [], 5, more);
    expect(snap?.kind).toBe('road');
    expect(snap?.at.x).toBeCloseTo(703);
    expect(snap?.at.z).toBeCloseTo(-800);
  });

  it('the road graph cuts the road there: a T-junction trucks can turn at', () => {
    const branch = road({ x: 700, z: -800 }, { x: 700, z: -600 });
    expect(reasons([main, branch])).toEqual([]);
    const graph = buildRoadNetwork([main, branch], null, rules.road);
    // The main road is now two edges each way, meeting the branch at (700, -800).
    const junction = graph.nodes.findIndex((n) => Math.hypot(n.pos.x - 700, n.pos.z + 800) < 1e-6);
    expect(junction).toBeGreaterThanOrEqual(0);
    expect(graph.out[junction]).toHaveLength(3);
    expect(junctionsOf(graph)).toEqual([{ at: { x: 700, z: -800 }, radiusM: 5 }]);
  });

  it('a crossroads is a junction too, a road continued end to end is not', () => {
    const cross = road({ x: 700, z: -900 }, { x: 700, z: -700 });
    const next = road({ x: 1000, z: -800 }, { x: 1200, z: -800 });
    const graph = buildRoadNetwork([main, cross, next], null, rules.road);
    expect(junctionsOf(graph).map((j) => j.at)).toEqual([{ x: 700, z: -800 }]);
  });
});
