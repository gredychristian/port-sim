import { describe, expect, it } from 'vitest';
import {
  buildRoadGraph,
  buildRoadNetwork,
  linkOf,
  pathProblems,
  reachable,
  serviceNodes,
  targetNode,
  type RoadLink,
  yardLane,
} from './roadGraph';
import { COAST_MAP } from './testing/coastMap';
import type {
  GateShape,
  GameMap,
  MapRoad,
  RoadRules,
  RoadShape,
  StructureShape,
  TrestleShape,
  YardBlockShape,
} from './types';

// shared/ may not import data/: the road rules of these tests.
const ROAD_RULES: RoadRules = {
  minWidthM: 4,
  maxWidthM: 30,
  fourLaneMinWidthM: 14,
  joinToleranceM: 1,
  minLengthM: 10,
  minCurveRadiusM: 12,
};
const TOL = ROAD_RULES.joinToleranceM;

/** A straight road from (ax, az) to (bx, bz). */
function road(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  widthM = 10,
  oneWay = false,
): RoadShape {
  return {
    type: 'road',
    center: { x: (ax + bx) / 2, z: (az + bz) / 2 },
    rotation: Math.atan2(az - bz, bx - ax),
    lengthM: Math.hypot(bx - ax, bz - az),
    widthM,
    oneWay,
  };
}

const link = (shape: StructureShape): RoadLink => linkOf(shape)!;
const graphOf = (shapes: StructureShape[], city: MapRoad[] = []) =>
  buildRoadGraph(shapes.map(link), city, TOL);

/** Node indexes reached from node `from`, driving forward. */
const reachedFrom = (g: ReturnType<typeof graphOf>, from: number) =>
  reachable(g, [from], 'forward').flatMap((r, i) => (r ? [i] : []));

/** Index of the node at (x, z). */
function nodeAt(g: ReturnType<typeof graphOf>, x: number, z: number): number {
  const i = g.nodes.findIndex((n) => Math.hypot(n.pos.x - x, n.pos.z - z) < 1e-6);
  if (i < 0) throw new Error(`no node at ${x}, ${z}`);
  return i;
}

describe('road graph', () => {
  it('a road is two nodes with an edge each way', () => {
    const g = graphOf([road(0, 0, 100, 0)]);
    expect(g.nodes.map((n) => n.pos)).toEqual([
      { x: 0, z: 0 },
      { x: 100, z: 0 },
    ]);
    expect(g.edges).toEqual([
      { from: 0, to: 1, lengthM: 100, widthM: 10, oneWay: false },
      { from: 1, to: 0, lengthM: 100, widthM: 10, oneWay: false },
    ]);
  });

  it('a one-way road has an edge from end A to end B only', () => {
    const g = graphOf([road(0, 0, 100, 0, 10, true)]);
    expect(g.edges).toEqual([{ from: 0, to: 1, lengthM: 100, widthM: 10, oneWay: true }]);
    expect(reachedFrom(g, 0)).toEqual([0, 1]);
    expect(reachedFrom(g, 1)).toEqual([1]);
  });

  it('roads that meet end to end share a node', () => {
    const g = graphOf([road(0, 0, 100, 0), road(100, 0, 100, -80)]);
    expect(g.nodes).toHaveLength(3);
    expect(g.edges).toHaveLength(4);
    expect(reachedFrom(g, nodeAt(g, 0, 0))).toHaveLength(3);
  });

  it('crossing roads get a node at the crossing with four ways out', () => {
    const g = graphOf([road(0, 0, 100, 0), road(50, -50, 50, 50)]);
    expect(g.nodes).toHaveLength(5);
    const mid = nodeAt(g, 50, 0);
    expect(g.out[mid]).toHaveLength(4);
    expect(g.in[mid]).toHaveLength(4);
  });

  it('a road that ends on the side of another joins it (T-junction)', () => {
    // Ends 5 m from the center line of a 10 m wide road: on its edge.
    const g = graphOf([road(0, 0, 100, 0), road(50, -100, 50, -5)]);
    expect(g.nodes).toHaveLength(4);
    expect(g.edges).toHaveLength(6);
    expect(reachedFrom(g, nodeAt(g, 0, 0))).toHaveLength(4);
  });

  it('a road that stops short of another is not joined', () => {
    const g = graphOf([road(0, 0, 100, 0), road(50, -100, 50, -20)]);
    expect(g.nodes).toHaveLength(4);
    expect(reachedFrom(g, nodeAt(g, 0, 0))).toEqual([nodeAt(g, 0, 0), nodeAt(g, 100, 0)]);
  });

  it('marks an entry where a link touches a city road', () => {
    const city: MapRoad[] = [
      {
        points: [
          [60, -100],
          [60, 100],
        ],
        width: 8,
      },
    ];
    const g = graphOf([road(0, 0, 100, 0)], city);
    expect(g.nodes.filter((n) => n.entry).map((n) => n.pos)).toEqual([{ x: 60, z: 0 }]);
    expect(graphOf([road(0, 0, 40, 0)], city).nodes.some((n) => n.entry)).toBe(false);
  });

  it('a trestle runs along its long side, a gate along its length', () => {
    const trestle: TrestleShape = {
      type: 'trestle',
      center: { x: 0, z: 0 },
      rotation: 0,
      lengthM: 10,
      widthM: 200,
    };
    const t = link(trestle);
    expect(t.widthM).toBe(10);
    expect(Math.hypot(t.b.x - t.a.x, t.b.z - t.a.z)).toBeCloseTo(200);
    expect(Math.abs(t.a.x)).toBeLessThan(1e-9); // runs north-south
    const gate: GateShape = {
      type: 'gate',
      center: { x: 0, z: 0 },
      rotation: 0,
      lengthM: 30,
      widthM: 36,
    };
    expect(link(gate)).toMatchObject({ a: { x: -15, z: 0 }, b: { x: 15, z: 0 }, oneWay: false });
    expect(linkOf({ ...gate, type: 'testBox' })).toBeNull();
  });
});

describe('reachable (BFS)', () => {
  it('follows edges forward, or backward to find who can drive here', () => {
    // 0 -> 1 -> 2 one-way, and 2 <-> 3.
    const g = graphOf([
      road(0, 0, 100, 0, 10, true),
      road(100, 0, 200, 0, 10, true),
      road(200, 0, 300, 0),
    ]);
    const a = nodeAt(g, 0, 0);
    const c = nodeAt(g, 200, 0);
    const d = nodeAt(g, 300, 0);
    expect(reachable(g, [a], 'forward').every(Boolean)).toBe(true);
    expect(reachable(g, [d], 'forward').filter(Boolean)).toHaveLength(2); // c and d
    expect(reachable(g, [a], 'backward').filter(Boolean)).toHaveLength(1);
    expect(reachable(g, [c], 'backward').every(Boolean)).toBe(true);
  });
});

describe('path problems', () => {
  // Land is x 0..2000, z -2000..0. A city road runs north-south at x = 100.
  const map: GameMap = {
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
    center: { x: 115, z: -1000 }, // x 100..130: on the city road
    rotation: 0,
    lengthM: 30,
    widthM: 36,
  };
  const access = road(130, -1000, 530, -1000); // from the gate east
  const yard: YardBlockShape = {
    type: 'yardBlock',
    center: { x: 330, z: -1025 }, // its north edge touches the road's south edge
    rotation: 0,
    lengthM: 200,
    widthM: 40,
    use: 'import',
  };

  /**
   * One-way loop serving a block beside the road at z = -1000: across its
   * west end (touching that short side), along past its far side, and back
   * across its east end (GDD 4.3.3: a yard is served at its short sides).
   */
  function loop(block: YardBlockShape): RoadShape[] {
    const far = block.center.z - block.widthM / 2 - 5;
    const ax = block.center.x - block.lengthM / 2 - 5;
    const bx = block.center.x + block.lengthM / 2 + 5;
    return [
      road(ax, -1000, ax, far, 10, true),
      road(ax, far, bx, far, 10, true),
      road(bx, far, bx, -1000, 10, true),
    ];
  }

  function problems(shapes: StructureShape[], m: GameMap | null = map) {
    const graph = buildRoadNetwork(shapes, m, ROAD_RULES);
    const targets = shapes.map((shape, tag) => ({ tag, shape }));
    return pathProblems(graph, targets, m !== null && m.roads.length > 0, TOL).map((p) => [
      p.tag,
      p.reason,
    ]);
  }

  it('gate on the city road, road from the gate to the block: all fine', () => {
    expect(problems([gate, access, yard, ...loop(yard)])).toEqual([]);
  });

  it('a yard block needs a one-way road in and one out: a two-way road does not serve it', () => {
    expect(problems([gate, access, yard])).toEqual([[2, 'noYardIn']]);
    // A one-way spur across the block's west end only: trucks get in, but not out.
    const north = yard.center.z - yard.widthM / 2; // its far edge
    const west = yard.center.x - yard.lengthM / 2 - 5;
    const east = yard.center.x + yard.lengthM / 2 + 5;
    const spurIn = road(west, -1000, west, north - 5, 10, true);
    const along = road(west, north - 5, east, north - 5, 10, true); // past its far side
    expect(problems([gate, access, yard, spurIn, along])).toEqual([[2, 'noYardOut']]);
    // And a one-way road out across the east end back to the access road: fine.
    const spurOut = road(east, north - 5, east, -1000, 10, true);
    expect(problems([gate, access, yard, spurIn, along, spurOut])).toEqual([]);
  });

  it('a yard with end buffers is served only at its short sides, not by a road along a long side', () => {
    // One-way roads along its far side only (in from the west, out to the east), off its ends.
    const north = yard.center.z - yard.widthM / 2;
    const west = yard.center.x - yard.lengthM / 2 - 30;
    const east = yard.center.x + yard.lengthM / 2 + 30;
    const side = [
      road(west, -1000, west, north - 5, 10, true),
      road(west, north - 5, east, north - 5, 10, true),
      road(east, north - 5, east, -1000, 10, true),
    ];
    expect(problems([gate, access, yard, ...side])).toEqual([[2, 'noYardIn']]);
    // The same roads serve a yard without end buffers (an older save), and an old one.
    expect(problems([gate, access, { ...yard, noEndBuffer: true as const }, ...side])).toEqual([]);
    expect(problems([gate, access, { ...yard, legacyLane: true as const }, ...side])).toEqual([]);
    // A long side road whose end runs past a corner does not touch the short side either.
    const corner = road(yard.center.x, north - 5, yard.center.x + yard.lengthM / 2 + 5, north - 5);
    const graph = buildRoadNetwork(
      [gate, access, yard, { ...corner, oneWay: true }],
      map,
      ROAD_RULES,
    );
    expect(yardLane(graph, yard, TOL).arrive).toBeNull();
  });

  it('serviceNodes: a yard block comes in and goes out by its one-way roads, a gate both by its node', () => {
    const shapes = [gate, access, yard, ...loop(yard)];
    const graph = buildRoadNetwork(shapes, map, ROAD_RULES);
    const s = serviceNodes(graph, yard, TOL);
    expect(s.arrive).not.toBeNull();
    expect(s.leave).not.toBeNull();
    // A new yard (GDD 4.3.3): in at the node nearest one end, out at the node nearest the other,
    // on the roads across its ends.
    const p = graph.nodes[s.arrive!]!.pos;
    const q = graph.nodes[s.leave!]!.pos;
    expect(p.z).toBeCloseTo(yard.center.z, 6);
    expect(q.z).toBeCloseTo(yard.center.z, 6);
    expect(p.x).toBeCloseTo(yard.center.x - yard.lengthM / 2 - 5, 6);
    expect(q.x).toBeCloseTo(yard.center.x + yard.lengthM / 2 + 5, 6);
    // An old yard (legacyLane): in and out at the node nearest its middle.
    const old = { ...yard, legacyLane: true as const };
    const oldGraph = buildRoadNetwork([gate, access, old, ...loop(old)], map, ROAD_RULES);
    const o = serviceNodes(oldGraph, old, TOL);
    expect(o.leave).toBe(o.arrive);
    expect(oldGraph.nodes[o.arrive!]!.pos.x).toBeCloseTo(yard.center.x, 6);
    const g = serviceNodes(graph, gate, TOL);
    expect(g.arrive).toBe(targetNode(graph, gate, TOL));
    expect(g.leave).toBe(g.arrive);
  });

  it('yardLane: trucks drive in at the end nearest the entry road; on a tie, at its start', () => {
    // Roads across both ends, as near: in at the start of its length (the west end, dir 1).
    const graph = buildRoadNetwork([gate, access, yard, ...loop(yard)], map, ROAD_RULES);
    expect(yardLane(graph, yard, TOL).dir).toBe(1);
    // Turned round (rotation pi): its start is the east end now, so in there, along it (dir 1).
    const turned = { ...yard, rotation: Math.PI };
    const g2 = buildRoadNetwork([gate, access, turned, ...loop(turned)], map, ROAD_RULES);
    const lane = yardLane(g2, turned, TOL);
    expect(lane.dir).toBe(1);
    expect(g2.nodes[lane.arrive!]!.pos.x).toBeCloseTo(yard.center.x + yard.lengthM / 2 + 5, 6);
    expect(g2.nodes[lane.leave!]!.pos.x).toBeCloseTo(yard.center.x - yard.lengthM / 2 - 5, 6);
    // An entry road head on into the east end, an exit road head on out of the west end:
    // in at the east end, against its rotation (dir -1).
    const east = yard.center.x + yard.lengthM / 2;
    const west = yard.center.x - yard.lengthM / 2;
    const into = road(east + 60, yard.center.z, east, yard.center.z, 10, true);
    const outOf = road(west, yard.center.z, west - 60, yard.center.z, 10, true);
    const g3 = buildRoadNetwork([yard, into, outOf], map, ROAD_RULES);
    const l3 = yardLane(g3, yard, TOL);
    expect(l3.dir).toBe(-1);
    expect(g3.nodes[l3.arrive!]!.pos.x).toBeCloseTo(east, 6);
    expect(g3.nodes[l3.leave!]!.pos.x).toBeCloseTo(west, 6);
  });

  it('a block no road touches', () => {
    expect(problems([gate, access, { ...yard, center: { x: 330, z: -1500 } }])).toEqual([
      [2, 'noRoad'],
    ]);
  });

  it('a block on a road without a gate', () => {
    expect(problems([access, yard, ...loop(yard)])).toEqual([[1, 'noGate']]);
  });

  it('a one-way road toward the gate: trucks can leave the block but never reach it', () => {
    const back = road(530, -1000, 130, -1000, 10, true);
    expect(problems([gate, back, yard, ...loop(yard)])).toEqual([[2, 'noGate']]);
  });

  it('a gate away from the city roads is no good, and nor is what hangs on it', () => {
    const far = { ...gate, center: { x: 1500, z: -1000 } };
    const farAccess = road(1515, -1000, 1900, -1000);
    const farYard = { ...yard, center: { x: 1700, z: -1025 } };
    expect(problems([far, farAccess, farYard, ...loop(farYard)])).toEqual([
      [0, 'noCity'],
      [2, 'noGate'],
    ]);
  });

  it('without city roads every gate counts as reached from the city', () => {
    expect(problems([{ ...gate, center: { x: 1500, z: -1000 } }], null)).toEqual([]);
  });

  it('a quay reached over its trestle', () => {
    // Trestle from the coast (x = 2000) east, quay across its end.
    const trestle: TrestleShape = {
      type: 'trestle',
      center: { x: 2120, z: -1500 },
      rotation: 0,
      lengthM: 260,
      widthM: 10,
    };
    const quay: StructureShape = {
      type: 'quay',
      center: { x: 2260, z: -1500 },
      rotation: Math.PI / 2,
      lengthM: 200,
      widthM: 30,
    };
    const toCoast = road(130, -1500, 1990, -1500);
    const gateSouth = { ...gate, center: { x: 115, z: -1500 } };
    expect(problems([gateSouth, toCoast, trestle, quay])).toEqual([]);
    expect(problems([gateSouth, toCoast, quay])).toEqual([[2, 'noRoad']]);
  });
});
