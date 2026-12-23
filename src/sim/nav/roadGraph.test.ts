import { describe, expect, it } from 'vitest';
import type { PlanItem } from '../../shared/plan';
import { COAST_MAP } from '../../shared/testing/coastMap';
import type {
  GateShape,
  GameMap,
  RoadShape,
  StructureShape,
  YardBlockShape,
} from '../../shared/types';
import rules from '../../data/rules.json';
import { applyPlan } from '../build';
import { loadWorld, saveWorld } from '../save/serialize';
import { buildSnapshot } from '../snapshot';
import { createWorld, type World } from '../world';
import { serviceNodes } from '../../shared/roadGraph';
import { startNode } from '../systems/units';
import { built } from '../../shared/testing/built';
import { testYard } from '../testing/yards';
import { yardShapeSize } from '../../shared/yard';

// Land is x 0..2000, z -2000..0; a city road runs north-south at x = 100.
const MAP: GameMap = {
  ...COAST_MAP,
  roads: [
    {
      points: [
        [100, -1900],
        [100, -100],
      ],
      width: 8,
    },
  ],
};

const gate: GateShape = {
  type: 'gate',
  center: { x: 115, z: -1000 }, // on the city road
  rotation: 0,
  lengthM: rules.gate.lengthM,
  widthM: rules.gate.widthM,
};
const access: RoadShape = {
  type: 'road',
  center: { x: 330, z: -1000 }, // x 130..530, from the gate east
  rotation: 0,
  lengthM: 400,
  widthM: 10,
  oneWay: false,
};
/** 15 slots x 6 rows + 1 truck lane, touching the road's edge. */
const yard: YardBlockShape = testYard({
  x: 330,
  z: -1005 - yardShapeSize(15, 6, rules.yard).widthM / 2,
});

/**
 * The yard's one-way loop off the access road: across its west end (in),
 * past its far side, across its east end (out): a yard is served at its
 * short sides (GDD 4.3.3).
 */
const oneWay = (ax: number, az: number, bx: number, bz: number): RoadShape => ({
  type: 'road',
  center: { x: (ax + bx) / 2, z: (az + bz) / 2 },
  rotation: Math.atan2(az - bz, bx - ax),
  lengthM: Math.hypot(bx - ax, bz - az),
  widthM: 10,
  oneWay: true,
});
/** The far side of the yard's one-way loop: a 10 m road touching it. */
const FAR_Z = yard.center.z - yard.widthM / 2 - 5;
/** The roads across its ends: 10 m wide, their edges on its short sides. */
const WEST_X = yard.center.x - yard.lengthM / 2 - 5;
const EAST_X = yard.center.x + yard.lengthM / 2 + 5;
const loop: RoadShape[] = [
  oneWay(WEST_X, -1000, WEST_X, FAR_Z),
  oneWay(WEST_X, FAR_Z, EAST_X, FAR_Z),
  oneWay(EAST_X, FAR_Z, EAST_X, -1000),
];

function world(): World {
  const w = createWorld({ mapId: 'test', mode: 'sandbox', seed: 1 });
  w.map = MAP;
  w.money = 1e12;
  w.nextId = 100;
  return w;
}

let key = 0;
/** Snapshot events about roads (a build also flattens the ground: terrainChanged). */
const pathEvents = (snap: { events: { type: string }[] }) =>
  snap.events.filter((e) => e.type === 'pathInvalid');
const build = (...shapes: StructureShape[]) =>
  shapes.map((shape): PlanItem => ({ key: ++key, action: 'build', shape }));

describe('road graph in the world', () => {
  it('warns about a yard block no road reaches, once, with an event', () => {
    const w = world();
    expect(applyPlan(w, { items: build(yard) }).ok).toBe(true);
    expect(w.pathWarnings).toEqual([{ targetId: 100, at: yard.center, reason: 'noRoad' }]);
    const snap = buildSnapshot(w);
    expect(pathEvents(snap)).toEqual([{ type: 'pathInvalid', targetId: 100, at: yard.center }]);
    expect(snap.pathWarnings).toEqual(w.pathWarnings);
    expect(buildSnapshot(w).pathWarnings).toBeNull(); // only sent when it changes
  });

  it('a road and a gate clear the warning; no new event for a place already warned', () => {
    const w = world();
    applyPlan(w, { items: build(yard) });
    buildSnapshot(w);
    applyPlan(w, { items: build(access) });
    expect(w.pathWarnings.map((x) => x.reason)).toEqual(['noYardIn']); // a two-way road only
    expect(pathEvents(buildSnapshot(w))).toEqual([]);
    applyPlan(w, { items: build(...loop) });
    expect(w.pathWarnings.map((x) => x.reason)).toEqual(['noGate']);
    expect(pathEvents(buildSnapshot(w))).toEqual([]);
    applyPlan(w, { items: build(gate) });
    expect(w.pathWarnings).toEqual([]);
    expect(buildSnapshot(w).pathWarnings).toEqual([]);
  });

  it('demolishing the road brings the warning back, with a new event', () => {
    const w = world();
    applyPlan(w, { items: build(gate, access, yard, ...loop) });
    expect(w.pathWarnings).toEqual([]);
    buildSnapshot(w);
    applyPlan(w, {
      items: [101, 103, 104, 105].map((structureId) => ({
        key: ++key,
        action: 'demolish' as const,
        structureId,
      })),
    });
    expect(w.pathWarnings.map((x) => [x.targetId, x.reason])).toEqual([[102, 'noRoad']]);
    expect(buildSnapshot(w).events).toEqual([
      { type: 'pathInvalid', targetId: 102, at: yard.center },
    ]);
  });

  it('a yard block with a one-way road in and another out: units come by one, leave by the other', () => {
    const w = world();
    // In across the west end, out across the east end: two roads, joined past the far side.
    const spurIn = oneWay(WEST_X, -1000, WEST_X, FAR_Z);
    const along = oneWay(WEST_X, FAR_Z, EAST_X, FAR_Z);
    const spurOut = oneWay(EAST_X, FAR_Z, EAST_X, -1000);
    applyPlan(w, { items: build(gate, access, yard, spurIn, along, spurOut) });
    expect(w.pathWarnings).toEqual([]);
    const s = serviceNodes(w.roadGraph, yard, rules.road.joinToleranceM);
    expect(s.arrive).not.toBeNull();
    expect(s.leave).not.toBeNull();
    expect(w.roadGraph.nodes[s.arrive!]!.pos.x).toBeCloseTo(WEST_X, 6);
    // A unit standing in the block sets off from the exit, never back onto the two-way access road.
    expect(startNode(w, yard.center)).toBe(s.leave);
    const at = w.roadGraph.nodes[s.leave!]!.pos;
    expect(at.x).toBeCloseTo(EAST_X, 6);
    expect(at.z).toBeCloseTo(yard.center.z, 6);
  });

  it('rebuilds the graph only when road pieces change', () => {
    const w = world();
    const empty = w.roadGraph;
    applyPlan(w, { items: build(yard) });
    expect(w.roadGraph).toBe(empty);
    applyPlan(w, { items: build(access) });
    const withRoad = w.roadGraph;
    expect(withRoad).not.toBe(empty);
    expect(withRoad.nodes).toHaveLength(4); // both ends and the yard's service points (one per end)
    applyPlan(w, {
      items: [{ key: ++key, action: 'setYardUse', structureId: 100, use: 'export' }],
    });
    expect(w.roadGraph).toBe(withRoad);
    applyPlan(w, { items: [{ key: ++key, action: 'demolish', structureId: 101 }] });
    expect(w.roadGraph).not.toBe(withRoad);
    expect(w.roadGraph.nodes).toHaveLength(0);
  });

  it('a rejected plan changes neither the graph nor the warnings', () => {
    const w = world();
    applyPlan(w, { items: build(yard) });
    const before = { graph: w.roadGraph, warnings: w.pathWarnings };
    const result = applyPlan(w, { items: build({ ...access, widthM: 1 }) });
    expect(result.ok).toBe(false);
    expect(w.roadGraph).toBe(before.graph);
    expect(w.pathWarnings).toBe(before.warnings);
  });

  it('rebuilds the graph and the warnings after load (they are not saved)', () => {
    const w = createWorld({ mapId: 'surabaya', mode: 'sandbox', seed: 1 });
    w.nextId = 10;
    w.structures = [
      built(1, yard),
      built(2, access),
      built(3, {
        type: 'road',
        center: { x: 0, z: 0 },
        rotation: 1,
        lengthM: 50,
        widthM: 8,
        oneWay: true,
      }),
    ];
    // As applyPlan would leave it.
    const json = saveWorld(w, '2026-12-20T10:00:00.000Z');
    expect(JSON.parse(json).roadGraph).toBeUndefined();
    expect(JSON.parse(json).pathWarnings).toBeUndefined();
    const loaded = loadWorld(json);
    // The access road (ends and the yard's service points, one per end) and the one-way road.
    expect(loaded.roadGraph.nodes).toHaveLength(6);
    expect(loaded.roadGraph.edges).toHaveLength(7);
    expect(loaded.pathWarnings.map((x) => [x.targetId, x.reason])).toEqual([[1, 'noYardIn']]);
    expect(loaded.events).toEqual([]); // nothing is new after a load
  });
});
