// Dozens of debug trucks between a gate and yard blocks (Task 14): they
// queue, never drive through each other, and the traffic never locks up.
import { describe, expect, it } from 'vitest';
import rules from '../src/data/rules.json';
import {
  closestOnSegment,
  convexPolygonsOverlap,
  pointInPolygon,
  rectCorners,
} from '../src/shared/geometry';
import type { PlanItem } from '../src/shared/plan';
import type { RoadShape, StructureShape, YardBlockShape } from '../src/shared/types';
import { applyPlan } from '../src/sim/build';
import { stepWorld } from '../src/sim/clock';
import { addDebugTrucks, clearDebugTrucks, debugTrips, parkSpotIn } from '../src/sim/debugTrucks';
import { vehicleSpec, type Vehicle } from '../src/sim/systems/vehicles';
import { createWorld, type World } from '../src/sim/world';
import { oneWayLoop, yardLoop } from '../src/sim/testing/terminal';
import { testYard } from '../src/sim/testing/yards';

const L = vehicleSpec('terminal-truck').lengthM;

function road(ax: number, az: number, bx: number, bz: number): RoadShape {
  return {
    type: 'road',
    center: { x: (ax + bx) / 2, z: (az + bz) / 2 },
    rotation: Math.atan2(az - bz, bx - ax),
    lengthM: Math.hypot(bx - ax, bz - az),
    widthM: 10,
    oneWay: false,
  };
}

/** 15 slots x 8 rows + 1 truck lane. */
const yard = (x: number, z: number, rotation = 0): YardBlockShape =>
  testYard({ x, z }, 15, 8, rotation);

/**
 * A gate at the west end of a 1.2 km main road, yard blocks on both sides
 * of it, and a side road (T-junction) with one more block. No map: every
 * gate counts as reached from the city.
 */
function terminal(): World {
  const w = createWorld({ mapId: 'test', mode: 'sandbox', seed: 42 });
  w.money = 1e12;
  const shapes: StructureShape[] = [
    { type: 'gate', center: { x: 115, z: -1000 }, rotation: 0, ...rules.gate },
    road(130, -1000, 1330, -1000),
    road(930, -1000, 930, -1400),
    ...[yard(330, -1025), yard(330, -975), yard(630, -1025), yard(630, -975), yard(1150, -975)]
      // Each block with its one-way loop off the main road (GDD 4.3.3).
      .flatMap((b) => [b, ...yardLoop(b, -1000)]),
    yard(955, -1250, Math.PI / 2),
    ...oneWayLoop(yard(955, -1250, Math.PI / 2), 25), // off the side road at x = 930
  ];
  const items = shapes.map((shape, i): PlanItem => ({ key: i + 1, action: 'build', shape }));
  const result = applyPlan(w, { items });
  expect(result).toEqual({ ok: true });
  expect(w.pathWarnings).toEqual([]);
  return w;
}

/** The ground a vehicle covers (a little narrower than a lane), around its middle. */
function body(v: Vehicle) {
  return rectCorners(v.pos, v.heading, L, 2.5);
}

function overlapCount(w: World): number {
  let n = 0;
  // Parked trucks, and those waiting at their spot to come back on, are off the road.
  const vs = w.vehicles.filter((v) => v.state !== 'parked' && !v.entering);
  for (let i = 0; i < vs.length; i++) {
    for (let j = i + 1; j < vs.length; j++) {
      const a = vs[i]!;
      const b = vs[j]!;
      if (Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z) > 2 * L) continue;
      if (convexPolygonsOverlap(body(a), body(b))) n++;
    }
  }
  return n;
}

describe('debug trucks', () => {
  it('needs a good gate and a yard block a road reaches', () => {
    const w = createWorld({ mapId: 'test', mode: 'sandbox', seed: 1 });
    expect(addDebugTrucks(w, 5)).toContain('Butuh gate');
    expect(addDebugTrucks(terminal(), 0)).toContain('Jumlah truk');
  });

  it('30 trucks for 3 game hours: queues, no overlap, no gridlock', () => {
    const w = terminal();
    expect(addDebugTrucks(w, 30)).toBeNull();
    let overlaps = 0;
    let lastTrips = 0;
    let stalledS = 0; // game seconds in a row without any truck reaching an end
    let worstStall = 0;
    for (let t = 0; t < 3 * 3600; t++) {
      stepWorld(w);
      if (t % 5 === 0) overlaps += overlapCount(w);
      const trips = debugTrips(w);
      stalledS = trips === lastTrips ? stalledS + 1 : 0;
      worstStall = Math.max(worstStall, stalledS);
      lastTrips = trips;
    }
    expect(w.vehicles).toHaveLength(30);
    expect(overlaps).toBe(0);
    // Never more than 10 game minutes without a truck reaching an end.
    expect(worstStall).toBeLessThan(600);
    // Every truck made round trips.
    const trips = [...w.debugTrucks!.trucks.values()].map((t) => t.trips);
    expect(Math.min(...trips)).toBeGreaterThanOrEqual(4);
    // Queues formed: some trucks were waiting at some moment.
    expect(w.vehicles.some((v) => v.state === 'driving' && v.speedMs === 0)).toBe(true);
  });

  it('clearing takes every debug truck off the road', () => {
    const w = terminal();
    addDebugTrucks(w, 5);
    for (let t = 0; t < 120; t++) stepWorld(w);
    expect(w.vehicles.length).toBeGreaterThan(0);
    clearDebugTrucks(w);
    expect(w.vehicles).toEqual([]);
    expect(w.debugTrucks).toBeNull();
  });

  it('parks a truck just inside the yard edge, near where it stopped', () => {
    const block = yard(330, -1025); // its north edge at z = -1025 + width / 2
    // Stopped on the road north of the block: parks inside, 11 m (half a truck + margin) in.
    const spot = parkSpotIn(block, { x: 300, z: -1000 }, L);
    expect(spot.x).toBeCloseTo(300, 9);
    expect(spot.z).toBeCloseTo(-1025 + block.widthM / 2 - (L / 2 + 2), 9);
    // A block too narrow for the margin: its middle line.
    const thin = { ...block, widthM: 10 };
    expect(parkSpotIn(thin, { x: 300, z: -1000 }, L).z).toBeCloseTo(-1025);
  });

  it('parked trucks stand just inside the edge of their yard block, not in its middle', () => {
    const w = terminal();
    addDebugTrucks(w, 10);
    let checked = 0;
    for (let t = 0; t < 1800; t++) {
      stepWorld(w);
      for (const v of w.vehicles) {
        if (v.state !== 'parked' || !w.debugTrucks!.trucks.get(v.id)!.toYard) continue;
        const poly = w.structures
          .filter((s) => s.type === 'yardBlock')
          .map((s) => rectCorners(s.center, s.rotation, s.lengthM, s.widthM))
          .find((p) => pointInPolygon(v.pos, p));
        expect(poly).toBeDefined();
        const edge = Math.min(
          ...poly!.map((a, i) => closestOnSegment(v.pos, a, poly![(i + 1) % poly!.length]!).dist),
        );
        expect(edge).toBeCloseTo(L / 2 + 2, 3);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});
