// Short roads (docs/architecture.md section 8): vehicles drive edges of any
// length, from the quay to a container yard, without jumping: on and off
// the road, and through junctions every few meters. Short edges are
// reserved in a chain with the ones after them, so the traffic never locks
// up. New roads shorter than rules road.minLengthM are refused.
import { describe, expect, it } from 'vitest';
import rules from '../src/data/rules.json';
import { convexPolygonsOverlap, rectCorners } from '../src/shared/geometry';
import { checkPlan, type PlanItem } from '../src/shared/plan';
import type { RoadShape, StructureShape, Unit, Vec2, YardBlockShape } from '../src/shared/types';
import { applyPlan } from '../src/sim/build';
import { stepWorld } from '../src/sim/clock';
import { addDebugTrucks, debugTrips } from '../src/sim/debugTrucks';
import { EXTERNAL_TRUCK_ID } from '../src/sim/equipment';
import { unitSpeedMs } from '../src/sim/offRoad';
import { loadWorld, saveWorld } from '../src/sim/save/serialize';
import { fleetView } from '../src/sim/snapshot';
import { assignUnit } from '../src/sim/systems/units';
import { spawnVehicle, vehicleSpec, type Vehicle } from '../src/sim/systems/vehicles';
import {
  GATE,
  QUAY,
  YARD,
  addUnit,
  berthedShip,
  build,
  road,
  runUntil,
  seaWorld,
  yardLoop,
} from '../src/sim/testing/terminal';
import { createWorld, type World } from '../src/sim/world';
import { pointInPolygon } from '../src/shared/geometry';
import { apronRect } from '../src/shared/yardFit';
import { serviceNodes } from '../src/shared/roadGraph';

/** Where the chain of short pieces starts on the main road (east of the yard). */
const CHAIN_X = 1200;

/** A dead-end side road (narrow) going south from the main road at x: makes a T-junction there. */
const stub = (x: number): RoadShape => ({ ...road(x, -1000, x, -985), widthM: 4 });

/**
 * The test terminal (gate, quay, import yard), with the main road between
 * the yard and the quay cut into these pieces, a T-junction at every joint.
 */
function chainTerminal(pieces: number[]): { w: World; quayId: number; yardId: number } {
  const w = seaWorld();
  const xs = [CHAIN_X];
  for (const p of pieces) xs.push(xs[xs.length - 1]! + p);
  const shapes: StructureShape[] = [
    GATE,
    road(40, -1000, 185, -1000),
    road(215, -1000, CHAIN_X, -1000),
    ...pieces.map((_, i) => road(xs[i]!, -1000, xs[i + 1]!, -1000)),
    road(xs[xs.length - 1]!, -1000, 1985, -1000),
    ...xs.map(stub),
    QUAY,
    YARD,
    ...yardLoop(YARD, -1000),
  ];
  const ids = build(w, ...shapes);
  expect(w.pathWarnings).toEqual([]);
  return { w, quayId: ids[shapes.indexOf(QUAY)]!, yardId: ids[shapes.indexOf(YARD)]! };
}

const inYard = (p: Vec2) =>
  pointInPolygon(p, rectCorners(YARD.center, YARD.rotation, YARD.lengthM, YARD.widthM));

/** Where a mover is drawn: its vehicle on the road, else the unit, else a cargo owner's truck. */
function posOf(w: World, id: number): Vec2 | null {
  const v = w.vehicles.find((x) => x.id === id);
  if (v) return v.pos;
  const u = w.units.find((x) => x.id === id);
  if (u) return u.pos;
  return w.jobs.find((j) => j.truckId === id && j.truckPos)?.truckPos ?? null;
}

/**
 * Follows movers step by step: the farthest each moved in one step, as a
 * share of its top speed (1 = exactly at top speed).
 */
function speedWatch(w: World) {
  const last = new Map<number, Vec2>();
  const worst = new Map<number, number>();
  return {
    worst,
    look(movers: { id: number; speedMs: number }[]) {
      for (const { id, speedMs } of movers) {
        const p = posOf(w, id);
        if (!p) {
          last.delete(id);
          continue;
        }
        const before = last.get(id);
        if (before) {
          const share = Math.hypot(p.x - before.x, p.z - before.z) / speedMs;
          worst.set(id, Math.max(worst.get(id) ?? 0, share));
        }
        last.set(id, { ...p });
      }
    },
  };
}

const unitMover = (u: Unit) => ({ id: u.id, speedMs: unitSpeedMs(u) });

describe('short roads', () => {
  it('RTG, reach stacker, and terminal truck reach the yard over 10 to 45 m pieces', () => {
    const { w, quayId, yardId } = chainTerminal([10, 20, 28, 32, 37.5, 45]);
    const onQuay = (dz: number) => ({ x: QUAY.center.x - 15, z: QUAY.center.z + dz });
    const rtg = addUnit(w, 'rtg-6-1', onQuay(-60));
    const stacker = addUnit(w, 'reach-stacker-45', onQuay(60));
    rtg.heading = stacker.heading = QUAY.rotation;
    const hmc = addUnit(w, 'hmc-lhm-420', QUAY.center, { at: 'quay', quayId });
    hmc.heading = QUAY.rotation;
    const truck = addUnit(w, 'terminal-truck', GATE.center, { at: 'pool' });
    expect(assignUnit(w, rtg.id, { at: 'yard', blockId: yardId })).toEqual({ ok: true });
    expect(assignUnit(w, stacker.id, { at: 'yard', blockId: yardId })).toEqual({ ok: true });
    runUntil(w, () => rtg.state === 'idle' && stacker.state === 'idle', 3600);
    expect(inYard(rtg.pos)).toBe(true);
    // A reach stacker stands outside a new yard, on its free strip beside the truck lane.
    const strip = apronRect(YARD, rules.yard);
    expect(
      pointInPolygon(stacker.pos, rectCorners(strip.center, 0, strip.lengthM, strip.widthM)),
    ).toBe(true);
    expect(rtg.post).toEqual({ at: 'yard', blockId: yardId });
    // The truck: from the gate to the crane, and with the container back to the yard.
    berthedShip(w, 1);
    const [c] = [...w.containers.values()];
    runUntil(w, () => c!.loc.at === 'yard', 20_000);
    expect(c!.loc).toMatchObject({ at: 'yard', blockId: yardId });
    expect(truck.state).toBe('idle');
  });

  it('no mover jumps: never faster than its top speed in a step, with junctions every 25 m', () => {
    const { w, yardId } = chainTerminal(Array.from({ length: 12 }, () => 25));
    const hmc = addUnit(w, 'hmc-lhm-420', QUAY.center, { at: 'quay', quayId: QUAY_ID(w) });
    hmc.heading = QUAY.rotation;
    const stacker = addUnit(w, 'reach-stacker-45', YARD.center, { at: 'yard', blockId: yardId });
    const truck = addUnit(w, 'terminal-truck', GATE.center, { at: 'pool' });
    const rtg = addUnit(w, 'rtg-6-1', { x: QUAY.center.x - 15, z: QUAY.center.z - 60 });
    rtg.heading = QUAY.rotation;
    const watch = speedWatch(w);
    const owner = { id: -1, speedMs: vehicleSpec(EXTERNAL_TRUCK_ID).topSpeedMs };
    const look = () => watch.look([unitMover(rtg), unitMover(truck), unitMover(stacker), owner]);
    // The RTG from the quay to the yard: off the quay onto the road, through
    // the junctions, and off the road onto its line in the block.
    expect(assignUnit(w, rtg.id, { at: 'yard', blockId: yardId })).toEqual({ ok: true });
    runUntil(
      w,
      () => {
        look();
        return rtg.state === 'idle';
      },
      3600,
    );
    expect(inYard(rtg.pos)).toBe(true);
    // A terminal truck brings a container from the ship to the yard ...
    berthedShip(w, 1);
    const [c] = [...w.containers.values()];
    runUntil(
      w,
      () => {
        look();
        return c!.loc.at === 'yard';
      },
      20_000,
    );
    // ... and a cargo owner's truck comes for it through the gate.
    const pickup = w.jobs.find((j) => j.kind === 'pickup')!;
    pickup.startAt = w.gameTime;
    runUntil(
      w,
      () => {
        if (pickup.truckId !== undefined) owner.id = pickup.truckId;
        look();
        return !w.containers.has(c!.id);
      },
      20_000,
    );
    expect(owner.id).toBeGreaterThan(0);
    for (const id of [rtg.id, truck.id, owner.id]) {
      expect(watch.worst.get(id)).toBeGreaterThan(0.9); // it drove at full speed
      expect(watch.worst.get(id)).toBeLessThanOrEqual(1 + 1e-6);
    }
  });

  it('10 trucks both ways through a grid of short pieces: no deadlock in 12 game hours', () => {
    const w = createWorld({ mapId: 'test', mode: 'sandbox', seed: 3 });
    w.money = 1e12;
    // A ladder: two roads 30 m apart, a rung every 25 m. Every piece is too
    // short for a truck to stop on between the junction boxes.
    const xs = Array.from({ length: 11 }, (_, i) => 200 + 25 * i);
    const yard = (x: number, z: number): YardBlockShape => ({
      ...YARD,
      center: { x, z },
    });
    // Each block with its one-way loop off the main road (GDD 4.3.3).
    const served = (b: YardBlockShape) => [b, ...yardLoop(b, -1000, 15)];
    const shapes: StructureShape[] = [
      { ...GATE, center: { x: 115, z: -1000 } },
      road(130, -1000, 200, -1000),
      ...xs
        .slice(1)
        .flatMap((x, i) => [road(xs[i]!, -1000, x, -1000), road(xs[i]!, -970, x, -970)]),
      ...xs.map((x) => road(x, -1000, x, -970)),
      road(450, -1000, 1000, -1000),
      ...served(yard(600, -1025)),
      ...served(yard(850, -1025)),
      ...served(yard(850, -975)),
    ];
    const items = shapes.map((shape, i): PlanItem => ({ key: i + 1, action: 'build', shape }));
    expect(applyPlan(w, { items })).toEqual({ ok: true });
    expect(w.pathWarnings).toEqual([]);
    expect(addDebugTrucks(w, 10)).toBeNull();
    const L = vehicleSpec('terminal-truck').lengthM;
    const body = (v: Vehicle) => rectCorners(v.pos, v.heading, L, 2.5);
    let overlaps = 0;
    let lastTrips = 0;
    let stalledS = 0;
    let worstStall = 0;
    for (let t = 0; t < 12 * 3600; t++) {
      stepWorld(w);
      const trips = debugTrips(w);
      stalledS = trips === lastTrips ? stalledS + 1 : 0;
      worstStall = Math.max(worstStall, stalledS);
      lastTrips = trips;
      if (t % 10 !== 0) continue;
      const on = w.vehicles.filter((v) => v.state !== 'parked' && !v.entering);
      for (let i = 0; i < on.length; i++) {
        for (let k = i + 1; k < on.length; k++) {
          const a = on[i]!;
          const b = on[k]!;
          if (Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z) > 2 * L) continue;
          if (convexPolygonsOverlap(body(a), body(b))) overlaps++;
        }
      }
    }
    expect(w.vehicles).toHaveLength(10);
    expect(overlaps).toBe(0);
    expect(worstStall).toBeLessThan(600); // never 10 game minutes without a truck reaching an end
    const trips = [...w.debugTrucks!.trucks.values()].map((x) => x.trips);
    expect(Math.min(...trips)).toBeGreaterThanOrEqual(20);
  }, 60_000);

  it('refuses a new road shorter than 10 m', () => {
    expect(rules.road.minLengthM).toBe(10);
    const ctx = {
      money: 1e12,
      structures: [],
      map: null,
      rules: { ...rules, buildCost: { roadPerM2: 1 } },
    } as unknown as Parameters<typeof checkPlan>[1];
    const plan = (len: number) => ({
      items: [{ key: 1, action: 'build' as const, shape: road(100, -100, 100 + len, -100) }],
    });
    expect(checkPlan(plan(9), ctx).issues).toEqual([
      { key: 1, reason: 'Jalan terlalu pendek: paling pendek 10 m.' },
    ]);
    expect(checkPlan(plan(10), ctx).issues).toEqual([]);
  });

  it('a unit driving off the road to its spot goes on from there after load', () => {
    const { w, yardId } = chainTerminal([25, 25]);
    const rtg = addUnit(w, 'rtg-6-1', { x: QUAY.center.x - 15, z: QUAY.center.z - 60 });
    rtg.heading = QUAY.rotation;
    assignUnit(w, rtg.id, { at: 'yard', blockId: yardId });
    runUntil(w, () => rtg.parkAt !== undefined, 3600);
    stepWorld(w);
    const json = saveWorld(w, 'test');
    const loaded = loadWorld(json);
    expect(saveWorld(loaded, 'test')).toBe(json);
    const again = loaded.units.find((u) => u.id === rtg.id)!;
    expect(again.parkAt).toEqual(rtg.parkAt);
    for (let i = 0; i < 60; i++) {
      stepWorld(w);
      stepWorld(loaded);
    }
    expect(again.state).toBe('idle');
    expect(again.pos).toEqual(rtg.pos);
    expect(again.heading).toBe(rtg.heading);
  });

  it('says why a unit on its way has not moved for 30 game minutes', () => {
    const { w, yardId } = chainTerminal([25, 25]);
    // A truck that stopped for good in front of the yard, in the lane the RTG needs.
    const yardNode = serviceNodes(w.roadGraph, YARD, rules.road.joinToleranceM).arrive!;
    const quayNode = w.roadGraph.nodes.findIndex((n) => n.service && n.pos.x > 1900);
    stepWorld(w); // the traffic state of the new roads
    expect(spawnVehicle(w, 'terminal-truck', quayNode, yardNode)).not.toBeNull();
    const rtg = addUnit(w, 'rtg-6-1', { x: QUAY.center.x - 15, z: QUAY.center.z - 60 });
    rtg.heading = QUAY.rotation;
    runUntil(w, () => w.vehicles[0]!.state === 'arrived', 3600);
    assignUnit(w, rtg.id, { at: 'yard', blockId: yardId });
    const held = () => fleetView(w).units.find((u) => u.id === rtg.id)!.travelHeld;
    runUntil(w, () => w.vehicles.some((v) => v.id === rtg.id && v.speedMs === 0 && v.s > 0));
    const since = w.gameTime;
    runUntil(w, () => held() !== null, 4000);
    expect(held()).toBe('traffic');
    expect(w.gameTime - since).toBeGreaterThanOrEqual(rules.traffic.stuckAfterS - 60);
    // No road to its post: one of the pieces between the quay and the yard is gone.
    const other = chainTerminal([25, 25]);
    const hmc = addUnit(other.w, 'rtg-6-1', { x: QUAY.center.x - 15, z: QUAY.center.z - 60 });
    hmc.heading = QUAY.rotation;
    expect(assignUnit(other.w, hmc.id, { at: 'yard', blockId: other.yardId })).toEqual({
      ok: true,
    });
    const cut = other.w.structures.find(
      (s) => s.type === 'road' && s.center.x > CHAIN_X && s.center.x < CHAIN_X + 25,
    )!;
    const demolish: PlanItem = { key: 1, action: 'demolish', structureId: cut.id };
    expect(applyPlan(other.w, { items: [demolish] })).toEqual({ ok: true });
    const why = () => fleetView(other.w).units.find((u) => u.id === hmc.id)!.travelHeld;
    runUntil(other.w, () => why() !== null, 4000);
    expect(why()).toBe('noRoute');
    expect(hmc.state).toBe('traveling');
  });
});

/** The id of the test terminal's quay. */
function QUAY_ID(w: World): number {
  return w.structures.find((s) => s.type === 'quay')!.id;
}
