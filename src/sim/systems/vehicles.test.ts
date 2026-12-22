import { describe, expect, it } from 'vitest';
import { convexPolygonsOverlap, rectCorners } from '../../shared/geometry';
import type { RoadShape, Structure, StructureShape } from '../../shared/types';
import rules from '../../data/rules.json';
import { rebuildRoadGraph } from '../nav/roadGraph';
import { createWorld, type World } from '../world';
import {
  createTraffic,
  parkVehicle,
  removeVehicle,
  setVehicleGoal,
  spawnVehicle,
  unparkVehicle,
  vehicleSpec,
  vehicles,
  type Vehicle,
} from './vehicles';
import { built } from '../../shared/testing/built';

const TRUCK = 'terminal-truck';
const { lengthM: L, topSpeedMs: TOP } = vehicleSpec(TRUCK);

function road(ax: number, az: number, bx: number, bz: number, widthM = 10): RoadShape {
  return {
    type: 'road',
    center: { x: (ax + bx) / 2, z: (az + bz) / 2 },
    rotation: Math.atan2(az - bz, bx - ax),
    lengthM: Math.hypot(bx - ax, bz - az),
    widthM,
    oneWay: false,
  };
}

/** A world (no map) with these structures and their road graph. */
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

/** The ground a vehicle covers (a little narrower than a lane), around its middle. */
function body(v: Vehicle) {
  return rectCorners(v.pos, v.heading, L, 2.5);
}

/** Pairs of vehicles whose bodies overlap. */
function overlaps(w: World): [number, number][] {
  const out: [number, number][] = [];
  const onRoad = w.vehicles.filter((v) => v.state !== 'parked');
  const bodies = onRoad.map((v) => ({ id: v.id, poly: body(v), x: v.pos.x, z: v.pos.z }));
  for (let i = 0; i < bodies.length; i++) {
    for (let j = i + 1; j < bodies.length; j++) {
      const a = bodies[i]!;
      const b = bodies[j]!;
      if (Math.hypot(a.x - b.x, a.z - b.z) > 2 * L) continue;
      if (convexPolygonsOverlap(a.poly, b.poly)) out.push([a.id, b.id]);
    }
  }
  return out;
}

function run(w: World, steps: number, each?: () => void): void {
  for (let i = 0; i < steps; i++) {
    vehicles(w, 1);
    w.gameTime++;
    each?.();
  }
}

describe('vehicles', () => {
  it('drives the route at top speed and stops before the goal junction box', () => {
    const w = worldWith([road(0, 0, 1000, 0)]);
    const v = spawnVehicle(w, TRUCK, node(w, 0, 0), node(w, 1000, 0))!;
    expect(v).not.toBeNull();
    const box = w.traffic.boxM[node(w, 1000, 0)]!;
    // In from the city side: its front at the start node, which it holds.
    expect(v.s).toBe(0);
    expect(w.traffic.reservations.holds(v.id, node(w, 0, 0))).toBe(true);
    run(w, 1);
    expect(v.speedMs).toBeCloseTo(TOP);
    run(w, 200);
    expect(v.state).toBe('arrived');
    expect(v.s).toBeCloseTo(1000 - box);
    // Two-way road: it drives in the right-hand lane (south of the line, going east).
    expect(v.pos.z).toBeCloseTo(10 / 4);
  });

  it('keeps the safe gap behind a stopped vehicle: a queue', () => {
    const w = worldWith([road(0, 0, 1000, 0)]);
    const a = node(w, 0, 0);
    const b = node(w, 1000, 0);
    const first = spawnVehicle(w, TRUCK, a, b)!;
    run(w, 10);
    const second = spawnVehicle(w, TRUCK, a, b)!;
    run(w, 10);
    const third = spawnVehicle(w, TRUCK, a, b)!;
    run(w, 300);
    expect([first.state, second.state, third.state]).toEqual(['arrived', 'driving', 'driving']);
    const gap = rules.traffic.safeGapM;
    expect(first.s - L - second.s).toBeCloseTo(gap);
    expect(second.s - L - third.s).toBeCloseTo(gap);
    expect(second.speedMs).toBe(0);
  });

  it('does not appear on top of another vehicle', () => {
    const w = worldWith([road(0, 0, 1000, 0)]);
    expect(spawnVehicle(w, TRUCK, node(w, 0, 0), node(w, 1000, 0))).not.toBeNull();
    expect(spawnVehicle(w, TRUCK, node(w, 0, 0), node(w, 1000, 0))).toBeNull();
  });

  it('two trucks at one junction: one waits, the other crosses, never both in the box', () => {
    // A crossroads at (500, 0): one truck goes east, the other north.
    const w = worldWith([road(0, 0, 1000, 0), road(500, 500, 500, -500)]);
    const mid = node(w, 500, 0);
    const east = spawnVehicle(w, TRUCK, node(w, 0, 0), node(w, 1000, 0))!;
    const north = spawnVehicle(w, TRUCK, node(w, 500, 500), node(w, 500, -500))!;
    // Same distance to the junction: they get there at the same moment.
    expect(east.s).toBeCloseTo(north.s);
    let bothHeld = false;
    let waited = false;
    run(w, 300, () => {
      if (w.traffic.reservations.holdersOf(mid).length > 1) bothHeld = true;
      if (east.speedMs === 0 || north.speedMs === 0)
        waited ||= east.state === 'driving' && north.state === 'driving';
      expect(overlaps(w)).toEqual([]);
    });
    expect(bothHeld).toBe(false);
    expect(waited).toBe(true);
    expect([east.state, north.state]).toEqual(['arrived', 'arrived']);
    expect(w.traffic.reservations.holdersOf(mid)).toEqual([]);
  });

  it('opposite trucks pass a joint in the road at the same time', () => {
    // Two roads meeting end to end at (500, 0): a joint, not a junction.
    const w = worldWith([road(0, 0, 500, 0), road(500, 0, 1000, 0)]);
    const joint = node(w, 500, 0);
    expect(w.traffic.joint[joint]).toBe(true);
    const east = spawnVehicle(w, TRUCK, node(w, 0, 0), node(w, 1000, 0))!;
    const west = spawnVehicle(w, TRUCK, node(w, 1000, 0), node(w, 0, 0))!;
    let both = false;
    run(w, 200, () => {
      if (w.traffic.reservations.holdersOf(joint).length === 2) both = true;
      expect(overlaps(w)).toEqual([]);
    });
    expect(both).toBe(true);
    expect([east.state, west.state]).toEqual(['arrived', 'arrived']);
  });

  it('parks off the road, freeing the lane, and comes back only where there is room', () => {
    const w = worldWith([road(0, 0, 1000, 0)]);
    const a = node(w, 0, 0);
    const b = node(w, 1000, 0);
    const first = spawnVehicle(w, TRUCK, a, b)!;
    run(w, 10);
    const second = spawnVehicle(w, TRUCK, a, b)!;
    run(w, 300);
    expect(second.speedMs).toBe(0); // queued behind the first
    parkVehicle(w, first, { x: 1000, z: 30 });
    expect(first.state).toBe('parked');
    expect(first.pos).toEqual({ x: 1000, z: 30 });
    run(w, 60);
    expect(second.state).toBe('arrived'); // drove up into the freed room
    // A truck setting off west from b takes the lane the first comes back on.
    const third = spawnVehicle(w, TRUCK, b, a)!;
    // It sets off from its spot, but waits off the road before the node's box.
    expect(unparkVehicle(w, first, a)).toBe(true);
    expect(first.state).toBe('driving');
    run(w, 3);
    expect(first.s).toBeLessThan(0);
    expect(w.traffic.reservations.holds(first.id, b)).toBe(false);
    run(w, 200, () => expect(overlaps(w)).toEqual([]));
    // Third reached a; first queues behind it, at the safe gap.
    expect(third.state).toBe('arrived');
    expect(first.edge).toBe(third.edge);
    expect(third.s - L - first.s).toBeCloseTo(rules.traffic.safeGapM);
  });

  it('turns around at its goal for a new one', () => {
    const w = worldWith([road(0, 0, 1000, 0)]);
    const a = node(w, 0, 0);
    const v = spawnVehicle(w, TRUCK, a, node(w, 1000, 0))!;
    run(w, 200);
    setVehicleGoal(w, v, a);
    run(w, 200);
    expect(v.state).toBe('arrived');
    expect(v.pos.x).toBeLessThan(100);
  });

  it('caches routes and finds them again when the roads change', () => {
    const w = worldWith([road(0, 0, 1000, 0)]);
    const a = node(w, 0, 0);
    const b = node(w, 1000, 0);
    const v1 = spawnVehicle(w, TRUCK, a, b)!;
    run(w, 30);
    const v2 = spawnVehicle(w, TRUCK, a, b)!;
    expect(w.traffic.routes.hits).toBeGreaterThan(0);
    removeVehicle(w, v1.id); // it would stand in v2's lane at the end
    // A new road: new graph, the vehicles are put on it and drive on.
    w.structures.push(built(50, road(1000, 0, 1000, -800)));
    rebuildRoadGraph(w);
    run(w, 1);
    expect(w.traffic.graph).toBe(w.roadGraph);
    expect(w.vehicles).toHaveLength(1);
    setVehicleGoal(w, v2, node(w, 1000, -800));
    run(w, 400);
    expect(v2.state).toBe('arrived');
    expect(v2.pos.z).toBeLessThan(-700);
  });

  it('takes a vehicle away when its road is demolished', () => {
    const w = worldWith([road(0, 0, 1000, 0)]);
    spawnVehicle(w, TRUCK, node(w, 0, 0), node(w, 1000, 0));
    w.structures = [built(9, road(0, -500, 1000, -500))];
    rebuildRoadGraph(w);
    run(w, 1);
    expect(w.vehicles).toEqual([]);
  });

  it('removeVehicle lets go of its junctions', () => {
    const w = worldWith([road(0, 0, 1000, 0), road(500, 500, 500, -500)]);
    const v = spawnVehicle(w, TRUCK, node(w, 0, 0), node(w, 1000, 0))!;
    run(w, 20);
    removeVehicle(w, v.id);
    expect(w.traffic.reservations.holdersOf(node(w, 500, 0))).toEqual([]);
    expect(w.vehicles).toEqual([]);
  });
});
