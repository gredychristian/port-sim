import { describe, expect, it } from 'vitest';
import { buildRoadGraph, linkOf, type RoadGraph } from '../../shared/roadGraph';
import type { RoadShape } from '../../shared/types';
import { RouteCache, findRoute } from './astar';

function road(ax: number, az: number, bx: number, bz: number, oneWay = false): RoadShape {
  return {
    type: 'road',
    center: { x: (ax + bx) / 2, z: (az + bz) / 2 },
    rotation: Math.atan2(az - bz, bx - ax),
    lengthM: Math.hypot(bx - ax, bz - az),
    widthM: 10,
    oneWay,
  };
}

const graphOf = (roads: RoadShape[]) =>
  buildRoadGraph(
    roads.map((r) => linkOf(r)!),
    [],
    1,
  );

function node(g: RoadGraph, x: number, z: number): number {
  const i = g.nodes.findIndex((n) => Math.hypot(n.pos.x - x, n.pos.z - z) < 1e-6);
  if (i < 0) throw new Error(`no node at ${x}, ${z}`);
  return i;
}

/** The nodes a route passes, start first. */
function nodesOf(g: RoadGraph, start: number, edges: number[]): number[] {
  return [start, ...edges.map((e) => g.edges[e]!.to)];
}

const SPEED = 10; // m/s
const byLength = (g: RoadGraph) => (e: number) => g.edges[e]!.lengthM / SPEED;

// A square 0..100 with a long detour to the east:
//   A(0,0) - B(100,0)
//   |          |
//   C(0,-100) - D(100,-100) - E(400,-100) - F(400, 0) - B
const square = () =>
  graphOf([
    road(0, 0, 100, 0),
    road(0, 0, 0, -100),
    road(0, -100, 100, -100),
    road(100, -100, 100, 0),
    road(100, -100, 400, -100),
    road(400, -100, 400, 0),
    road(400, 0, 100, 0),
  ]);

describe('findRoute (A*)', () => {
  it('finds the shortest route', () => {
    const g = square();
    const r = findRoute(g, node(g, 0, 0), node(g, 100, -100), byLength(g), 1 / SPEED)!;
    expect(r.cost).toBeCloseTo(200 / SPEED);
    expect(nodesOf(g, node(g, 0, 0), r.edges)).toHaveLength(3);
    expect(findRoute(g, node(g, 0, 0), node(g, 400, 0), byLength(g), 1 / SPEED)!.cost).toBeCloseTo(
      400 / SPEED,
    );
  });

  it('an empty route to itself', () => {
    const g = square();
    expect(findRoute(g, 0, 0, byLength(g), 1 / SPEED)).toEqual({ edges: [], cost: 0 });
  });

  it('keeps to one-way roads', () => {
    // A -> B one-way, B -> C, and C back to A only the long way round.
    const g = graphOf([
      road(0, 0, 100, 0, true),
      road(100, 0, 100, -100, true),
      road(100, -100, 0, -100, true),
      road(0, -100, 0, 0, true),
    ]);
    const a = node(g, 0, 0);
    const b = node(g, 100, 0);
    expect(findRoute(g, a, b, byLength(g), 1 / SPEED)!.cost).toBeCloseTo(10);
    expect(findRoute(g, b, a, byLength(g), 1 / SPEED)!.cost).toBeCloseTo(30);
  });

  it('returns null when the goal cannot be reached', () => {
    const g = graphOf([road(0, 0, 100, 0, true), road(500, 0, 600, 0)]);
    expect(findRoute(g, node(g, 100, 0), node(g, 0, 0), byLength(g), 1 / SPEED)).toBeNull();
    expect(findRoute(g, node(g, 0, 0), node(g, 500, 0), byLength(g), 1 / SPEED)).toBeNull();
  });

  it('a busy road costs more, so the route goes around it', () => {
    const g = square();
    const a = node(g, 0, 0);
    const d = node(g, 100, -100);
    const ab = g.edges.findIndex((e) => e.from === a && e.to === node(g, 100, 0));
    const ac = g.edges.findIndex((e) => e.from === a && e.to === node(g, 0, -100));
    // Both ways are 200 m. Five vehicles on A -> C at 15 s each: go by B.
    const busy = (e: number) => byLength(g)(e) + (e === ac ? 5 * 15 : 0);
    expect(findRoute(g, a, d, busy, 1 / SPEED)!.edges[0]).toBe(ab);
    const busyB = (e: number) => byLength(g)(e) + (e === ab ? 5 * 15 : 0);
    expect(findRoute(g, a, d, busyB, 1 / SPEED)!.edges[0]).toBe(ac);
  });

  it('gives the same route every time (ties broken by node)', () => {
    const g = square();
    const a = node(g, 0, 0);
    const d = node(g, 100, -100);
    const first = findRoute(g, a, d, byLength(g), 1 / SPEED);
    for (let i = 0; i < 5; i++) expect(findRoute(g, a, d, byLength(g), 1 / SPEED)).toEqual(first);
  });
});

describe('RouteCache', () => {
  it('serves a route again until it is too old, then finds it again', () => {
    const cache = new RouteCache(600);
    let found = 0;
    const find = () => {
      found++;
      return { edges: [found], cost: found };
    };
    expect(cache.get(1, 2, 0, find)?.edges).toEqual([1]);
    expect(cache.get(1, 2, 599, find)?.edges).toEqual([1]);
    expect(cache.hits).toBe(1);
    expect(cache.get(1, 2, 600, find)?.edges).toEqual([2]);
    expect(cache.get(2, 1, 600, find)?.edges).toEqual([3]); // another pair
    cache.clear();
    expect(cache.get(1, 2, 601, find)?.edges).toEqual([4]);
  });
});
