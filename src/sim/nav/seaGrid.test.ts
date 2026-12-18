// The sea grid (docs/architecture.md "Jalur kapal (grid laut)"): routes
// over water only, and straits too narrow for the ship are refused.
import { describe, expect, it } from 'vitest';
import { heightmapFromLand } from '../../shared/terrain/coast';
import { isLand, type Heightmap } from '../../shared/terrain/heightmap';
import type { Vec2 } from '../../shared/types';
import rules from '../../data/rules.json';
import { buildSeaGrid, reachable, seaPath, vertexAt, type RouteOptions } from './seaGrid';

const FEEDER_BEAM_M = 25;
const opts = (beamM: number): RouteOptions => ({
  halfBeamM: beamM / 2,
  needM: beamM / 2 + rules.sea.marginM,
  linkM: rules.sea.linkMaxM,
});

/**
 * A land wall 1 km thick right across the map (z -8000..-7000, past both
 * map edges), with one strait through it, gapM wide, west edge at x = 7000.
 */
function wallWithStrait(gapM: number): Heightmap {
  const box = (x1: number, z1: number, x2: number, z2: number) => [
    { x: x1, z: z1 },
    { x: x2, z: z1 },
    { x: x2, z: z2 },
    { x: x1, z: z2 },
  ];
  return heightmapFromLand([box(-1000, -8000, 7000, -7000), box(7000 + gapM, -8000, 16000, -7000)]);
}

const NORTH: Vec2 = { x: 7500, z: -13000 };
const SOUTH: Vec2 = { x: 7500, z: -2000 };

/** Fails the test when the hull (middle and both sides) is over land anywhere on the route. */
function expectAtSea(terrain: Heightmap, from: Vec2, route: Vec2[], beamM: number): void {
  const points = [from, ...route];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const side = { x: -(b.z - a.z) / len, z: (b.x - a.x) / len };
    const n = Math.max(1, Math.ceil(len / 2));
    for (let k = 0; k <= n; k++) {
      const p = { x: a.x + ((b.x - a.x) * k) / n, z: a.z + ((b.z - a.z) * k) / n };
      for (const s of [0, -beamM / 2, beamM / 2]) {
        const q = { x: p.x + side.x * s, z: p.z + side.z * s };
        if (isLand(terrain, q.x, q.z)) {
          throw new Error(`leg ${i} crosses land at (${q.x.toFixed(1)}, ${q.z.toFixed(1)})`);
        }
      }
    }
  }
}

describe('sea grid routes', () => {
  it('goes through a wide strait and never crosses land, on any leg', () => {
    const terrain = wallWithStrait(1000);
    const g = buildSeaGrid(terrain, []);
    const route = seaPath(g, NORTH, SOUTH, opts(FEEDER_BEAM_M));
    expect(route).not.toBeNull();
    expect(route!.at(-1)).toEqual(SOUTH);
    expectAtSea(terrain, NORTH, route!, FEEDER_BEAM_M);
    // It crosses the middle of the wall (z = -7500) in the strait, x 7000..8000.
    const points = [NORTH, ...route!];
    const i = points.findIndex((p, k) => k > 0 && points[k - 1]!.z < -7500 && p.z >= -7500);
    const [p, q] = [points[i - 1]!, points[i]!];
    const x = p.x + ((q.x - p.x) * (-7500 - p.z)) / (q.z - p.z);
    expect(x).toBeGreaterThan(7000);
    expect(x).toBeLessThan(8000);
  });

  it('goes round a coast into a deep bay without crossing land', () => {
    // An L-shaped coast with a deep bay: the route has to go round it.
    const terrain = heightmapFromLand([
      [
        { x: -1000, z: 1000 },
        { x: 9000, z: 1000 },
        { x: 9000, z: -6000 },
        { x: 6000, z: -6000 },
        { x: 6000, z: -3000 },
        { x: 4000, z: -3000 },
        { x: 4000, z: -9000 },
        { x: -1000, z: -9000 },
      ],
    ]);
    const g = buildSeaGrid(terrain, []);
    const from = { x: 14000, z: -14000 };
    const to = { x: 5000, z: -4000 }; // inside the bay
    const route = seaPath(g, from, to, opts(32));
    expect(route).not.toBeNull();
    expectAtSea(terrain, from, route!, 32);
  });

  it('refuses a strait narrower than the ship', () => {
    const g = buildSeaGrid(wallWithStrait(30), []);
    expect(seaPath(g, NORTH, SOUTH, opts(FEEDER_BEAM_M))).toBeNull();
  });

  it('refuses a strait wider than the hull but narrower than the hull and its margins', () => {
    // 150 m: a 25 m feeder fits, but not with 20 m to spare on each side
    // and the grid's error bound.
    const g = buildSeaGrid(wallWithStrait(150), []);
    expect(seaPath(g, NORTH, SOUTH, opts(FEEDER_BEAM_M))).toBeNull();
    // From the edge, the far side cannot be reached at all.
    const reach = reachable(g, opts(FEEDER_BEAM_M).needM);
    expect(reach[vertexAt(g, NORTH)]).toBe(1);
    expect(reach[vertexAt(g, SOUTH)]).toBe(1); // the south edge is open sea too
  });

  it('keeps out of quays and trestles', () => {
    const terrain = wallWithStrait(1000);
    // A trestle right across the strait: the strait is closed.
    const trestle = [
      { x: 6900, z: -7520 },
      { x: 8100, z: -7520 },
      { x: 8100, z: -7480 },
      { x: 6900, z: -7480 },
    ];
    const g = buildSeaGrid(terrain, [trestle]);
    expect(seaPath(g, NORTH, SOUTH, opts(FEEDER_BEAM_M))).toBeNull();
  });

  it('gives the same route every time', () => {
    const g = buildSeaGrid(wallWithStrait(1000), []);
    const a = seaPath(g, NORTH, SOUTH, opts(FEEDER_BEAM_M));
    const b = seaPath(buildSeaGrid(wallWithStrait(1000), []), NORTH, SOUTH, opts(FEEDER_BEAM_M));
    expect(b).toEqual(a);
  });
});
