// The truck pools (GDD 3.5.1, TruckPoolShape): where an idle terminal truck
// parks, in a slot of the nearest pool with room (shared/truckPool.ts),
// until a job calls it (systems/jobs.ts, sendTrucksHome). Read from the
// structures and the trucks: nothing of its own is saved (a truck on its
// way to a slot keeps the slot in Unit.parkAt).
import { pointInPolygon, rectCorners } from '../shared/geometry';
import { poolSlots, type PoolSlot } from '../shared/truckPool';
import type { RulesData, Structure, TruckPoolShape, Unit, Vec2 } from '../shared/types';
import rulesJson from '../data/rules.json';
import { TRUCK_LENGTH_M } from './quays';
import type { World } from './world';

const rules: RulesData = rulesJson;

export type TruckPool = Structure & TruckPoolShape;

/** The truck pools the trucks can use: built, and reached by road from a gate. */
export function usablePools(w: World): TruckPool[] {
  const warned = new Set(w.pathWarnings.map((p) => p.targetId));
  return w.structures.filter((s): s is TruckPool => s.type === 'truckPool' && !warned.has(s.id));
}

/** The parking slots of a pool, front of each lane first. */
export function slotsOf(pool: TruckPool): PoolSlot[] {
  return poolSlots(pool, rules.truckPool, TRUCK_LENGTH_M);
}

/** The pool a point is in, if any. */
export function poolAt(w: World, p: Vec2): TruckPool | undefined {
  return w.structures.find(
    (s): s is TruckPool =>
      s.type === 'truckPool' &&
      pointInPolygon(p, rectCorners(s.center, s.rotation, s.lengthM, s.widthM)),
  );
}

/**
 * Where a terminal truck stands or is going to stand in a pool: its slot on
 * the way (parkAt), or where it stands when parked in one (no vehicle).
 */
export function poolSpotOf(w: World, u: Unit, onRoad: boolean): Vec2 | null {
  if (u.parkAt) return poolAt(w, u.parkAt) ? u.parkAt : null;
  if (onRoad) return null;
  return poolAt(w, u.pos) ? u.pos : null;
}
