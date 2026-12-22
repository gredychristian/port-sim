// Four-lane roads (RoadShape.lanes = 2): two lanes each way, each lane an
// edge of its own in the road graph; vehicles take the lane with fewer
// vehicles, so both lanes fill and queue side by side.
import { describe, expect, it } from 'vitest';
import rulesJson from '../src/data/rules.json';
import { convexPolygonsOverlap, rectCorners } from '../src/shared/geometry';
import { checkPlan, type PlanContext } from '../src/shared/plan';
import { buildRoadGraph, linkOf } from '../src/shared/roadGraph';
import { built } from '../src/shared/testing/built';
import type { RoadShape, RulesData, Structure, StructureShape } from '../src/shared/types';
import { BUILD_RULES } from '../src/sim/build';
import { rebuildRoadGraph } from '../src/sim/nav/roadGraph';
import { loadWorld, saveWorld } from '../src/sim/save/serialize';
import {
  createTraffic,
  spawnVehicle,
  vehicles,
  vehicleSpec,
  type Vehicle,
} from '../src/sim/systems/vehicles';
import { build, seaWorld } from '../src/sim/testing/terminal';
import { createWorld, type World } from '../src/sim/world';

const rules = rulesJson as RulesData;
const TRUCK = 'terminal-truck';
const L = vehicleSpec(TRUCK).lengthM;
const W = 16;

function road(ax: number, az: number, bx: number, bz: number, four = true): RoadShape {
  const r: RoadShape = {
    type: 'road',
    center: { x: (ax + bx) / 2, z: (az + bz) / 2 },
    rotation: Math.atan2(az - bz, bx - ax),
    lengthM: Math.hypot(bx - ax, bz - az),
    widthM: four ? W : 10,
    oneWay: false,
  };
  if (four) r.lanes = 2;
  return r;
}

function worldWith(shapes: StructureShape[]): World {
  const w = createWorld({ mapId: 'test', mode: 'sandbox', seed: 7 });
  w.nextId = 1000;
  w.structures = shapes.map((s, i): Structure => built(i + 1, s));
  rebuildRoadGraph(w);
  w.traffic = createTraffic(w.roadGraph);
  return w;
}

function node(w: World, x: number, z: number): number {
  const i = w.roadGraph.nodes.findIndex((n) => Math.hypot(n.pos.x - x, n.pos.z - z) < 1e-6);
  if (i < 0) throw new Error(`no node at ${x}, ${z}`);
  return i;
}

function overlaps(w: World): [number, number][] {
  const out: [number, number][] = [];
  const list = w.vehicles.map((v) => ({ v, poly: rectCorners(v.pos, v.heading, L, 2.5) }));
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      if (convexPolygonsOverlap(list[i]!.poly, list[j]!.poly)) {
        out.push([list[i]!.v.id, list[j]!.v.id]);
      }
    }
  }
  return out;
}

/** Steps the traffic; every step one more vehicle tries to come on at a, for b. */
function fill(w: World, a: number, b: number, count: number, steps: number): Vehicle[] {
  const list: Vehicle[] = [];
  for (let i = 0; i < steps; i++) {
    if (list.length < count) {
      const v = spawnVehicle(w, TRUCK, a, b);
      if (v) list.push(v);
    }
    vehicles(w, 1);
    w.gameTime++;
    expect(overlaps(w)).toEqual([]);
  }
  return list;
}

describe('four-lane road graph', () => {
  it('has two twin lane edges each way', () => {
    const g = buildRoadGraph([linkOf(road(0, 0, 500, 0))!], [], rules.road.joinToleranceM);
    expect(g.edges).toHaveLength(4);
    for (const [i, e] of g.edges.entries()) {
      expect(e.lane).toBe(i % 2);
      const twin = g.edges[e.twin!]!;
      expect([twin.from, twin.to]).toEqual([e.from, e.to]);
      expect(twin.twin).toBe(i);
    }
    // A two-way road of one lane each way: no lanes, no twins.
    const plain = buildRoadGraph(
      [linkOf(road(0, 0, 500, 0, false))!],
      [],
      rules.road.joinToleranceM,
    );
    expect(plain.edges.map((e) => [e.lane, e.twin])).toEqual([
      [undefined, undefined],
      [undefined, undefined],
    ]);
  });

  it('is refused one-way or too narrow', () => {
    const ctx: PlanContext = { map: null, structures: [], rules: BUILD_RULES, money: 1e12 };
    const check = (shape: RoadShape) =>
      checkPlan({ items: [{ key: 1, action: 'build', shape }] }, ctx);
    expect(check(road(100, -500, 400, -500)).issues).toEqual([]);
    const oneWay = check({ ...road(100, -500, 400, -500), oneWay: true });
    expect(JSON.stringify(oneWay)).toContain('Jalan 4 lajur selalu dua arah.');
    const narrow = check({
      ...road(100, -500, 400, -500),
      widthM: rules.road.fourLaneMinWidthM - 1,
    });
    expect(JSON.stringify(narrow)).toContain('Jalan 4 lajur paling sempit');
  });
});

describe('four-lane traffic', () => {
  it('fills both lanes and queues side by side, never overlapping', () => {
    const w = worldWith([road(0, 0, 500, 0)]);
    const a = node(w, 0, 0);
    const b = node(w, 500, 0);
    const list = fill(w, a, b, 12, 400);
    expect(list).toHaveLength(12);
    expect(list.every((v) => v.state === 'arrived' || v.speedMs === 0)).toBe(true);
    const lanes = new Map<number, number>();
    for (const v of list) {
      const lane = w.roadGraph.edges[v.edge]!.lane!;
      lanes.set(lane, (lanes.get(lane) ?? 0) + 1);
    }
    expect(lanes.get(0)).toBe(6);
    expect(lanes.get(1)).toBe(6);
    // Going east, right of the line: the inner lane at W/8, the outer at 3W/8 (z grows south).
    const ahead = list.filter((v) => v.state === 'arrived');
    expect(ahead.map((v) => v.pos.z).sort((x, y) => x - y)).toEqual([
      expect.closeTo(W / 8, 3),
      expect.closeTo((3 * W) / 8, 3),
    ]);
  });

  it('keeps the two lanes apart through a joint of two four-lane roads', () => {
    const w = worldWith([road(0, 0, 300, 0), road(300, 0, 600, 0)]);
    const mid = node(w, 300, 0);
    const list = fill(w, node(w, 0, 0), node(w, 600, 0), 6, 30);
    let outerAtJoint = false;
    for (let i = 0; i < 200; i++) {
      vehicles(w, 1);
      w.gameTime++;
      expect(overlaps(w)).toEqual([]);
      for (const v of list) {
        if (Math.abs(v.pos.x - w.roadGraph.nodes[mid]!.pos.x) < 1 && v.pos.z > W / 4) {
          expect(v.pos.z).toBeCloseTo((3 * W) / 8, 1);
          outerAtJoint = true;
        }
      }
    }
    expect(outerAtJoint).toBe(true);
  });

  it('saves the lanes of a road', () => {
    const w = seaWorld();
    build(w, road(100, -500, 400, -500));
    const json = saveWorld(w, '2026-12-22T00:00:00Z');
    const loaded = loadWorld(json);
    expect(loaded.structures[0]).toMatchObject({ type: 'road', lanes: 2 });
    expect(saveWorld(loaded, '2026-12-22T00:00:00Z')).toBe(json);
  });
});
