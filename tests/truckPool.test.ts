// The truck pool (GDD 3.5.1): its slots, the plan check, idle terminal
// trucks driving home to park one behind another, and the save.
import { describe, expect, it } from 'vitest';
import rulesJson from '../src/data/rules.json';
import { angleToDir, pointInPolygon, rectCorners } from '../src/shared/geometry';
import { poolLayout, poolSlots } from '../src/shared/truckPool';
import type { RulesData, TruckPoolShape } from '../src/shared/types';
import { applyPlan } from '../src/sim/build';
import { TRUCK_LENGTH_M } from '../src/sim/quays';
import { loadWorld, saveWorld } from '../src/sim/save/serialize';
import {
  GATE,
  berthedShip,
  build,
  equippedTerminal,
  runTo,
  runUntil,
} from '../src/sim/testing/terminal';
import { unitTask } from '../src/sim/unitTask';
import type { World } from '../src/sim/world';

const rules = rulesJson as RulesData;
const PR = rules.truckPool;

/** South of the main road (z = -1000, 10 m wide), touching its edge, west of the yard. */
const POOL: TruckPoolShape = {
  type: 'truckPool',
  center: { x: 600, z: -1020 },
  rotation: 0,
  lengthM: 60,
  widthM: 30,
};

const near = (a: { x: number; z: number }, b: { x: number; z: number }) =>
  Math.hypot(a.x - b.x, a.z - b.z) < 0.01;

/** The idle trucks that stand parked in a slot of the pool. */
function parked(w: World, pool: TruckPoolShape) {
  const slots = poolSlots(pool, PR, TRUCK_LENGTH_M);
  return w.units.filter(
    (u) =>
      u.kind === 'terminalTruck' &&
      !u.parkAt &&
      !w.vehicles.some((v) => v.id === u.id) &&
      slots.some((s) => near(s.pos, u.pos)),
  );
}

describe('truck pool slots', () => {
  it('cuts the lot into lanes of trucks one behind another, all facing the way out', () => {
    const turned = { ...POOL, rotation: 0.7 };
    const slots = poolSlots(turned, PR, TRUCK_LENGTH_M);
    const { lanes, perLane } = poolLayout(turned, PR, TRUCK_LENGTH_M);
    expect(lanes).toBe(Math.floor((POOL.widthM - 2 * PR.edgeM) / PR.laneM));
    expect(slots).toHaveLength(lanes * perLane);
    const poly = rectCorners(turned.center, turned.rotation, turned.lengthM, turned.widthM);
    const d = angleToDir(turned.rotation);
    for (const s of slots) {
      expect(s.heading).toBe(turned.rotation);
      // The whole truck is on the lot.
      for (const k of [-1, 1]) {
        const end = {
          x: s.pos.x + (d.x * k * TRUCK_LENGTH_M) / 2,
          z: s.pos.z + (d.z * k * TRUCK_LENGTH_M) / 2,
        };
        expect(pointInPolygon(end, poly)).toBe(true);
      }
    }
    // Lane by lane, from the front: each next slot is one truck and a gap behind.
    const a = slots[0]!;
    const b = slots[1]!;
    const back = (a.pos.x - b.pos.x) * d.x + (a.pos.z - b.pos.z) * d.z;
    expect(back).toBeCloseTo(TRUCK_LENGTH_M + PR.gapM, 6);
    expect(b.lane).toBe(a.lane);
  });

  it('is refused when not one truck fits', () => {
    const w = equippedTerminal(0).w;
    const tiny = { ...POOL, lengthM: TRUCK_LENGTH_M, widthM: 30 };
    const r = applyPlan(w, { items: [{ key: 1, action: 'build', shape: tiny }] });
    expect(r).toMatchObject({ ok: false });
    if (!r.ok) expect(r.reason).toContain('Pool truk terlalu kecil');
  });
});

describe('trucks at home', () => {
  it('drives idle trucks to free slots of the pool, where they park facing the way out', () => {
    const { w, trucks } = equippedTerminal(3);
    const [poolId] = build(w, POOL);
    expect(w.pathWarnings).toEqual([]);
    expect(w.structures.find((s) => s.id === poolId)?.name).toBe('Pool Truk 1');
    runUntil(w, () => parked(w, POOL).length === 3, 20_000);
    const spots = trucks.map((t) => `${t.pos.x.toFixed(2)},${t.pos.z.toFixed(2)}`);
    expect(new Set(spots).size).toBe(3); // one slot each
    for (const t of trucks) {
      expect(t.heading).toBe(POOL.rotation);
      expect(unitTask(w, t)).toBe('Parkir di Pool Truk 1, menunggu tugas');
    }
    // The front slots fill first.
    const slots = poolSlots(POOL, PR, TRUCK_LENGTH_M);
    expect(trucks.some((t) => near(t.pos, slots[0]!.pos))).toBe(true);
  });

  it('calls a truck from the pool for a job and sends it home again after', () => {
    const { w, trucks } = equippedTerminal(1);
    build(w, POOL);
    const truck = trucks[0]!;
    runUntil(w, () => parked(w, POOL).length === 1, 20_000);
    berthedShip(w, 1);
    runUntil(w, () => truck.truckJobs !== undefined);
    runUntil(w, () => !pointInPolygon(truck.pos, rectCorners(POOL.center, 0, 60, 30)));
    runUntil(w, () => w.jobs.every((j) => j.kind !== 'discharge'));
    runUntil(w, () => parked(w, POOL).length === 1, 20_000);
    expect(truck.state).toBe('idle');
  });

  it('keeps the trucks where they are without a pool', () => {
    const { w, trucks } = equippedTerminal(1);
    runTo(w, w.gameTime + 600); // no pool: it waits where it is
    expect(trucks[0]!.pos).toEqual(GATE.center);
    expect(unitTask(w, trucks[0]!)).toBe('Menunggu tugas');
  });

  it('saves a truck on its way home and goes on the same after load', () => {
    const { w } = equippedTerminal(2);
    build(w, POOL);
    runUntil(w, () => w.units.some((u) => u.parkAt !== undefined), 20_000);
    const json = saveWorld(w, '2026-12-22T00:00:00Z');
    const loaded = loadWorld(json);
    expect(saveWorld(loaded, '2026-12-22T00:00:00Z')).toBe(json);
    expect(loaded.structures.some((s) => s.type === 'truckPool')).toBe(true);
    runUntil(w, () => parked(w, POOL).length === 2, 20_000);
    runUntil(loaded, () => parked(loaded, POOL).length === 2, 20_000);
    expect(loaded.units.map((u) => u.pos)).toEqual(w.units.map((u) => u.pos));
  });
});
