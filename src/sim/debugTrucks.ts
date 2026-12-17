// Dev tool (docs/architecture.md section 14, Task 14): trucks that drive
// back and forth between a gate and the yard blocks, to see the traffic
// at work. Only in dev mode (the devSpawnTrucks command is refused in a
// production build), and never saved.
//
// New trucks appear one per step at a gate that the city roads reach
// (no path warning), when there is room. Each drives to a random yard
// block that a road reaches, parks there off the road for DWELL_S (as if
// loaded in the block's drive lane), drives back to a random good gate,
// parks in the gate, and so on. In a yard block it parks just inside the
// edge, at the spot nearest to where it stopped, so it seems to pull in
// rather than jump to the middle of the block.
//
// The numbers below belong to this tool, not to the game rules.
import { targetNode } from '../shared/roadGraph';
import { angleToDir } from '../shared/geometry';
import type { RectShape, RulesData, Vec2 } from '../shared/types';
import rulesJson from '../data/rules.json';
import {
  parkVehicle,
  removeVehicle,
  setVehicleGoal,
  spawnVehicle,
  unparkVehicle,
} from './systems/vehicles';
import type { World } from './world';

const rules: RulesData = rulesJson;

export const DEBUG_TRUCK_ID = 'terminal-truck';
/** Game seconds a truck waits at each end. */
export const DWELL_S = 45;
/** Most trucks one command may add. */
export const MAX_SPAWN = 100;
/** A truck without a route tries again this often (game seconds). */
const RETRY_S = 30;

/**
 * A place trucks drive to: its node on the road, and the spot they park
 * at; for a yard block its area, to park inside its edge instead.
 */
export interface DebugTarget {
  node: number;
  spot: Vec2;
  area?: RectShape;
}

/** Room kept between a parked truck's middle and the block edge, past half its length (meters). */
const PARK_MARGIN_M = 2;

/**
 * Where a truck that stopped at `from` parks in a yard block: the nearest
 * point to `from` that keeps the whole truck (any way round) inside the
 * block, PARK_MARGIN_M from its edges. The middle of a block too small.
 */
export function parkSpotIn(area: RectShape, from: Vec2, truckLengthM: number): Vec2 {
  const along = angleToDir(area.rotation);
  const left = angleToDir(area.rotation + Math.PI / 2);
  const dx = from.x - area.center.x;
  const dz = from.z - area.center.z;
  const inset = truckLengthM / 2 + PARK_MARGIN_M;
  const clamp = (v: number, half: number) => Math.max(-half, Math.min(half, v));
  const u = clamp(dx * along.x + dz * along.z, Math.max(0, area.lengthM / 2 - inset));
  const v = clamp(dx * left.x + dz * left.z, Math.max(0, area.widthM / 2 - inset));
  return {
    x: area.center.x + along.x * u + left.x * v,
    z: area.center.z + along.z * u + left.z * v,
  };
}

interface DebugTruck {
  toYard: boolean; // where it drives now
  target: DebugTarget; // that end
  waitUntil: number | null; // parked: gameTime it leaves
  trips: number; // ends reached so far
}

export interface DebugTrucks {
  pending: number; // trucks still to add
  trucks: Map<number, DebugTruck>; // by vehicle id
}

/** Gates and yard blocks that trucks can use: no path warning. Parked at their center. */
export function debugTargets(w: World): { gates: DebugTarget[]; yards: DebugTarget[] } {
  const warned = new Set(w.pathWarnings.map((p) => p.targetId));
  const gates: DebugTarget[] = [];
  const yards: DebugTarget[] = [];
  for (const s of w.structures) {
    if (warned.has(s.id) || (s.type !== 'gate' && s.type !== 'yardBlock')) continue;
    const node = targetNode(w.roadGraph, s, rules.road.joinToleranceM);
    if (node === null) continue;
    if (s.type === 'gate') gates.push({ node, spot: { ...s.center } });
    else yards.push({ node, spot: { ...s.center }, area: s });
  }
  return { gates, yards };
}

/** devSpawnTrucks: queues count new trucks. Returns why not, or null when fine. */
export function addDebugTrucks(w: World, count: number): string | null {
  if (!Number.isInteger(count) || count < 1 || count > MAX_SPAWN) {
    return `Jumlah truk harus 1 sampai ${MAX_SPAWN}.`;
  }
  const { gates, yards } = debugTargets(w);
  if (gates.length === 0 || yards.length === 0) {
    return 'Butuh gate yang tersambung ke jalan kota dan container yard yang tersambung ke gate.';
  }
  w.debugTrucks ??= { pending: 0, trucks: new Map() };
  w.debugTrucks.pending += count;
  return null;
}

/** devClearTrucks: takes every debug truck off the road. */
export function clearDebugTrucks(w: World): void {
  if (!w.debugTrucks) return;
  for (const id of w.debugTrucks.trucks.keys()) removeVehicle(w, id);
  w.debugTrucks = null;
}

const pick = (w: World, list: DebugTarget[]) => list[w.rng.int(0, list.length)]!;

/** One step of the tool, before the vehicles system drives. */
export function debugTrucksStep(w: World): void {
  const d = w.debugTrucks;
  if (!d) return;
  // Trucks taken off the road (no road near them after a rebuild) are gone.
  if (d.trucks.size > 0) {
    const alive = new Set(w.vehicles.map((v) => v.id));
    for (const id of d.trucks.keys()) if (!alive.has(id)) d.trucks.delete(id);
  }
  const { gates, yards } = debugTargets(w);
  if (gates.length === 0 || yards.length === 0) return;

  if (d.pending > 0) {
    const target = pick(w, yards);
    const v = spawnVehicle(w, DEBUG_TRUCK_ID, pick(w, gates).node, target.node);
    if (v) {
      d.trucks.set(v.id, { toYard: true, target, waitUntil: null, trips: 0 });
      d.pending--;
    }
  }

  for (const v of w.vehicles) {
    const truck = d.trucks.get(v.id);
    if (!truck) continue;
    if (v.state === 'arrived') {
      // Off the road, so it does not block the lane while it is served.
      const area = truck.target.area;
      parkVehicle(w, v, area ? parkSpotIn(area, v.pos, v.lengthM) : truck.target.spot);
      truck.waitUntil = w.gameTime + DWELL_S;
      truck.trips++;
    } else if (v.state === 'parked' && w.gameTime >= (truck.waitUntil ?? 0)) {
      // Back on the road toward the other end, once there is room.
      const target = pick(w, truck.toYard ? gates : yards);
      if (unparkVehicle(w, v, target.node)) {
        truck.toYard = !truck.toYard;
        truck.target = target;
        truck.waitUntil = null;
      }
    } else if ((v.state === 'noRoute' || v.state === 'idle') && w.gameTime % RETRY_S === 0) {
      truck.target = pick(w, truck.toYard ? yards : gates);
      setVehicleGoal(w, v, truck.target.node);
    }
  }
}

/** Ends reached by all debug trucks so far (for tests and the dev panel). */
export function debugTrips(w: World): number {
  let trips = 0;
  for (const t of w.debugTrucks?.trucks.values() ?? []) trips += t.trips;
  return trips;
}
