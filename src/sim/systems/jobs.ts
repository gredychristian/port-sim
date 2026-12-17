// System: the job queue (GDD 3.6.3 and 3.3, docs/architecture.md section
// 6, Task 18). Every container move is a Job in world.jobs (saved).
//
// Import, one container at a time:
// 1. discharge (stage quay): a ship berths and every container on board
//    becomes a job (sim/cargo.ts queueDischarge). A free HMC posted to that
//    quay takes a container on top of a stack, the bay nearest to it
//    first, when it also gets a free terminal truck of the pool (the one
//    nearest to the quay) and a stack in an import yard block (the nearest
//    block with room, systems/yard.ts). The crane works (systems/cranes.ts);
//    the truck drives to the quay and stands under the crane.
// 2. toYard: the container is on the truck; it drives to the block and
//    stands in the drive lane, level with the stack (stage yard).
// 3. yard: a yard machine stacks it (systems/yard.ts); the truck is free
//    and waits where it stands for its next job. The container now waits
//    for its owner: a pickup job (stage waiting).
// 4. When the pickup is due, the cargo owner's truck comes in from the
//    city (systems/gate.ts), drives through the gate to the block (toBlock),
//    is loaded by a yard machine (yard), drives out through the gate (out),
//    and leaves the map with the container: it is gone.
// Every job goes to the nearest free machine (GDD 3.6.3).
//
// Trucks drive on the road graph as vehicles (systems/vehicles.ts) and
// leave the road where they are served, standing at their service spot.
// A terminal truck is a unit (its position is saved). A cargo owner's
// truck is not: the job keeps where it is (truckPos), so after load, or
// when the roads changed, a truck finds the road again from there.
//
// Runs after the units, before the cranes (docs/architecture.md section 6).
import { MOVER_STRIDE, MoverKind, type TruckLoad } from '../../shared/protocol';
import { reachable, targetNode } from '../../shared/roadGraph';
import type {
  ContainerSize,
  Job,
  RulesData,
  Ship,
  Structure,
  Unit,
  Vec2,
} from '../../shared/types';
import rulesJson from '../../data/rules.json';
import { removeContainer } from '../cargo';
import { EXTERNAL_TRUCK_ID, equipmentItem } from '../equipment';
import { goodGates } from '../nav/roadGraph';
import { alongOf, stretchClear, stretchOf, takeUnit } from '../rail';
import type { World } from '../world';
import { bayPoint, craneGoal, cranePoint, cranesOn, isCrane, truckSpotAt } from './cranes';
import type { ShipWork } from './ships';
import { quayOf } from './tugs';
import { startNode } from './units';
import { removeVehicle, setVehicleGoal, spawnVehicle, type Vehicle } from './vehicles';
import { chooseStack, importBlocks, laneSpot, yardShapeOf } from './yard';

const rules: RulesData = rulesJson;

/** Free cranes look for a new container this often (game seconds): finding a stack is not cheap. */
export const DISPATCH_EVERY_S = 5;

const dist = (a: Vec2, b: Vec2) => Math.hypot(b.x - a.x, b.z - a.z);

export function isTerminalTruck(u: Unit): boolean {
  return equipmentItem(u.equipmentId)?.kind === 'terminalTruck';
}

/** Terminal trucks of the pool that have arrived (working or not). */
function poolTrucks(w: World): Unit[] {
  return w.units.filter(
    (u) =>
      isTerminalTruck(u) && u.post?.at === 'pool' && (u.state === 'idle' || u.state === 'working'),
  );
}

/** The free terminal truck of the pool nearest to p; ties go to the lower id. */
function freeTruck(w: World, p: Vec2): Unit | undefined {
  let best: Unit | undefined;
  let bestDist = Infinity;
  for (const u of poolTrucks(w)) {
    if (u.state !== 'idle' || u.jobId !== undefined) continue;
    const d = dist(u.pos, p);
    if (d < bestDist) {
      best = u;
      bestDist = d;
    }
  }
  return best;
}

// ---- Driving ----

/** Something that drives: a terminal truck (a unit), or a cargo owner's truck. */
interface Driver {
  id: number;
  equipmentId: string;
  pos: Vec2;
  heading: number;
}

/**
 * Drives toward a road node. Starts on the road from where it stands when
 * it has no vehicle (later, when there is no room yet). True once it has
 * arrived; then its vehicle leaves the road, unless keep (it drives on).
 */
function driveTo(
  w: World,
  vehicles: Map<number, Vehicle>,
  d: Driver,
  goal: number,
  keep = false,
): boolean {
  const v = vehicles.get(d.id);
  if (!v) {
    const start = startNode(w, d.pos);
    if (start === null) return false;
    if (start === goal) return true;
    const nv = spawnVehicle(w, d.equipmentId, start, goal, d.id);
    if (nv) {
      vehicles.set(nv.id, nv);
      d.pos = { ...nv.pos };
      d.heading = nv.heading;
    }
    return false;
  }
  d.pos = { ...v.pos };
  d.heading = v.heading;
  if (v.state === 'arrived' && v.goal === goal) {
    if (!keep) {
      removeVehicle(w, v.id);
      vehicles.delete(v.id);
    }
    return true;
  }
  if (v.goal !== goal) setVehicleGoal(w, v, goal);
  else if ((v.state === 'noRoute' || v.state === 'idle') && w.gameTime % rules.jobs.retryS === 0) {
    setVehicleGoal(w, v, goal, true);
  }
  return false;
}

function nodeOf(w: World, s: Structure | undefined): number | null {
  return s ? targetNode(w.roadGraph, s, rules.road.joinToleranceM) : null;
}

/** The gate a cargo owner's truck drives through: the usable gate nearest to it. */
function gateNode(w: World, p: Vec2): number | null {
  let best: number | null = null;
  let bestDist = Infinity;
  for (const g of goodGates(w)) {
    const node = nodeOf(w, g);
    const d = dist(g.center, p);
    if (node !== null && d < bestDist) {
      best = node;
      bestDist = d;
    }
  }
  return best;
}

/**
 * Where a cargo owner's truck leaves the map after the gate: the city
 * entry nearest to the gate that it can reach. The gate itself on a map
 * without city roads.
 */
function exitNode(w: World, gate: number): number {
  const g = w.roadGraph;
  const from = reachable(g, [gate], 'forward');
  const at = g.nodes[gate]!.pos;
  let best = gate;
  let bestDist = Infinity;
  g.nodes.forEach((n, i) => {
    if (!n.entry || !from[i]) return;
    const d = dist(n.pos, at);
    if (d < bestDist) {
      best = i;
      bestDist = d;
    }
  });
  return best;
}

// ---- Starting discharges ----

/** Containers on top of their stack on board: the only ones a crane may take. */
function onTop(w: World, jobs: readonly Job[]): Set<number> {
  const top = new Map<string, { id: number; tier: number }>();
  for (const j of jobs) {
    const c = w.containers.get(j.containerId);
    if (c?.loc.at !== 'ship') continue;
    const k = `${c.loc.shipId}:${c.loc.bay}:${c.loc.row}`;
    const t = top.get(k);
    if (!t || c.loc.tier > t.tier) top.set(k, { id: c.id, tier: c.loc.tier });
  }
  return new Set([...top.values()].map((t) => t.id));
}

/**
 * Free cranes take containers from the ships at their quay, each with a
 * free truck and a stack in the yard. Every DISPATCH_EVERY_S.
 */
function startDischarges(w: World): void {
  if (w.gameTime % DISPATCH_EVERY_S !== 0) return;
  const quayJobs = w.jobs.filter((j) => j.kind === 'discharge' && j.stage === 'quay');
  const queued = quayJobs.filter((j) => j.craneId === undefined);
  if (queued.length === 0) return;
  const top = onTop(w, quayJobs);
  const stacks = new Map<ContainerSize, ReturnType<typeof chooseStack>>();
  for (const crane of w.units) {
    if (!isCrane(crane) || crane.state !== 'idle' || crane.jobId !== undefined) continue;
    if (crane.post?.at !== 'quay') continue;
    const quay = quayOf(w, crane.post.quayId);
    if (!quay) continue;
    const ships = new Set(w.ships.filter((s) => s.berthId === quay.id).map((s) => s.id));
    // The other cranes of the quay: where they stand and where they go.
    const others = cranesOn(w, quay.id)
      .filter((o) => o !== crane)
      .map((o) => {
        const job = o.jobId !== undefined ? w.jobs.find((j) => j.id === o.jobId) : undefined;
        const goal = job ? craneGoal(w, o, job) : null;
        return stretchOf(o, alongOf(quay, o.pos), alongOf(quay, goal ?? o.pos));
      });
    const from = alongOf(quay, crane.pos);
    const options = queued
      .filter((j) => j.craneId === undefined && ships.has(j.shipId ?? 0) && top.has(j.containerId))
      .flatMap((j) => {
        const c = w.containers.get(j.containerId)!;
        const at = bayPoint(w, c);
        if (!at || c.loc.at !== 'ship') return [];
        const to = alongOf(quay, cranePoint(quay, crane, at));
        return [{ j, c, to, d: Math.abs(to - from), tier: c.loc.tier }];
      })
      .sort((a, b) => a.d - b.d || b.tier - a.tier || a.j.id - b.j.id);
    for (const o of options) {
      if (!stretchClear(stretchOf(crane, from, o.to), others, rules.jobs.unitGapM)) continue;
      const truck = freeTruck(w, quay.center);
      if (!truck) return; // no truck: nothing can start
      if (!stacks.has(o.c.size)) stacks.set(o.c.size, chooseStack(w, o.c.size, quay.center));
      const to = stacks.get(o.c.size);
      if (!to) continue; // no room for this size; maybe for the other
      o.j.craneId = crane.id;
      o.j.truckId = truck.id;
      o.j.to = to;
      takeUnit(crane, o.j);
      takeUnit(truck, o.j);
      top.delete(o.c.id);
      stacks.clear(); // the stack is kept now: find the next one again
      break;
    }
  }
}

// ---- Each step ----

/** One step of the job queue: start discharges, and drive the trucks of the jobs. */
export function jobs(w: World): void {
  if (w.jobs.length === 0) return;
  startDischarges(w);
  // The roads just changed: the vehicles system maps the vehicles onto the
  // new graph first (this step), so their goals mean something again.
  if (w.traffic.graph !== w.roadGraph) return;
  const vehicles = new Map(w.vehicles.map((v) => [v.id, v]));
  const done: Job[] = [];
  for (const job of w.jobs) {
    if (job.kind === 'discharge') driveTerminalTruck(w, vehicles, job);
    else if (driveOwnerTruck(w, vehicles, job)) done.push(job);
  }
  if (done.length > 0) w.jobs = w.jobs.filter((j) => !done.includes(j));
}

/** The terminal truck of a discharge job: to the crane, then to the yard block. */
function driveTerminalTruck(w: World, vehicles: Map<number, Vehicle>, job: Job): void {
  if (job.truckParked || job.truckId === undefined) return;
  if (job.stage !== 'quay' && job.stage !== 'toYard') return;
  const truck = w.units.find((u) => u.id === job.truckId);
  if (!truck) return;
  if (job.stage === 'quay') {
    const crane = w.units.find((u) => u.id === job.craneId);
    const quay = crane?.post?.at === 'quay' ? quayOf(w, crane.post.quayId) : undefined;
    const node = nodeOf(w, quay);
    if (!crane || !quay || node === null) return;
    if (driveTo(w, vehicles, truck, node)) {
      truck.pos = truckSpotAt(w, quay, crane, truck);
      truck.heading = quay.rotation;
      job.truckParked = true;
    }
    return;
  }
  const c = w.containers.get(job.containerId);
  const to = job.to;
  const node = to ? nodeOf(w, yardShapeOf(w, to.blockId)) : null;
  if (!c || !to || node === null) return;
  if (driveTo(w, vehicles, truck, node)) {
    const spot = laneSpot(w, to, c.size);
    if (spot) truck.pos = spot;
    truck.heading = yardShapeOf(w, to.blockId)!.rotation;
    job.truckParked = true;
    job.stage = 'yard';
  }
}

/**
 * The cargo owner's truck of a pickup job: in through the gate to the
 * block, then out through the gate to the city. True when it has left the
 * map with the container (the job is done).
 */
function driveOwnerTruck(w: World, vehicles: Map<number, Vehicle>, job: Job): boolean {
  if (job.stage !== 'toBlock' && job.stage !== 'out') return false;
  if (job.truckId === undefined || !job.truckPos) return false;
  const c = w.containers.get(job.containerId);
  if (!c) return true;
  const d: Driver = {
    id: job.truckId,
    equipmentId: EXTERNAL_TRUCK_ID,
    pos: job.truckPos,
    heading: job.truckHeading ?? 0,
  };
  const save = () => {
    job.truckPos = d.pos;
    job.truckHeading = d.heading;
  };
  // On its way: follow it (finding the gate and the exit again each step costs a search).
  const v = vehicles.get(d.id);
  if (v?.state === 'driving') {
    d.pos = { ...v.pos };
    d.heading = v.heading;
    save();
    return false;
  }
  if (!job.passedGate) {
    const gate = gateNode(w, d.pos);
    if (gate === null) return false;
    // Through the gate: it does not stop there.
    const at = driveTo(w, vehicles, d, gate, true);
    save();
    if (!at) return false;
    job.passedGate = true;
    if (job.stage === 'out') {
      const exit = exitNode(w, gate);
      if (exit === gate) {
        // No city roads: it leaves the map right at the gate.
        const v = vehicles.get(d.id);
        if (v) removeVehicle(w, v.id);
        removeContainer(w, c);
        return true;
      }
    }
  }
  if (job.stage === 'toBlock') {
    if (c.loc.at !== 'yard') return false;
    const block = yardShapeOf(w, c.loc.blockId);
    const node = nodeOf(w, block);
    if (!block || node === null) return false;
    const at = driveTo(w, vehicles, d, node);
    save();
    if (!at) return false;
    const spot = laneSpot(w, { blockId: block.id, bay: c.loc.bay, row: c.loc.row }, c.size);
    job.truckPos = spot ?? d.pos;
    job.truckHeading = block.rotation;
    job.truckParked = true;
    job.stage = 'yard';
    return false;
  }
  // out: past the gate, to the city entry, where it leaves the map.
  const gate = gateNode(w, d.pos);
  const exit = gate === null ? null : exitNode(w, gate);
  if (exit === null) return false;
  const at = driveTo(w, vehicles, d, exit);
  save();
  if (!at) return false;
  removeContainer(w, c);
  return true;
}

// ---- For the snapshot and the ship panel ----

/** What each truck carries now (Snapshot.movers extra): container size by truck id. */
export function truckLoads(w: World): Map<number, TruckLoad> {
  const out = new Map<number, TruckLoad>();
  for (const j of w.jobs) {
    const c = w.containers.get(j.containerId);
    if (!c || j.truckId === undefined) continue;
    const on =
      (c.loc.at === 'unit' && c.loc.unitId === j.truckId) ||
      (c.loc.at === 'gateTruck' && c.loc.truckId === j.truckId);
    if (on) out.set(j.truckId, c.size);
  }
  return out;
}

/** The cargo owners' trucks standing still (off the road) for Snapshot.movers. */
export function ownerTruckMovers(w: World, loads: Map<number, TruckLoad>): Float32Array {
  const onRoad = new Set(w.vehicles.map((v) => v.id));
  const list = w.jobs.filter(
    (j) => j.kind === 'pickup' && j.truckId !== undefined && j.truckPos && !onRoad.has(j.truckId),
  );
  const out = new Float32Array(list.length * MOVER_STRIDE);
  list.forEach((j, i) => {
    const o = i * MOVER_STRIDE;
    out[o] = j.truckId!;
    out[o + 1] = MoverKind.externalTruck;
    out[o + 2] = j.truckPos!.x;
    out[o + 3] = j.truckPos!.z;
    out[o + 4] = j.truckHeading ?? 0;
    out[o + 5] = loads.get(j.truckId!) ?? 0;
  });
  return out;
}

/** The unloading of the ships, for the ship views (systems/ships.ts shipViews). */
export function shipWork(w: World): ShipWork {
  const onBoard = new Map<number, number>();
  for (const c of w.containers.values()) {
    if (c.loc.at === 'ship') onBoard.set(c.loc.shipId, (onBoard.get(c.loc.shipId) ?? 0) + 1);
  }
  return { onBoard, held: (ship) => dischargeHeld(w, ship) };
}

/**
 * Why a berthed ship's containers cannot come off now (shown in the ship
 * panel), or null when nothing holds them.
 */
export function dischargeHeld(w: World, ship: Ship): string | null {
  const quay = quayOf(w, ship.berthId);
  if (!quay) return null;
  if (cranesOn(w, quay.id).length === 0) {
    return 'Belum ada HMC yang ditugaskan di dermaga ini.';
  }
  if (poolTrucks(w).length === 0) return 'Belum ada truk terminal yang ditugaskan ke pool.';
  if (importBlocks(w, quay.center).length === 0) {
    return 'Belum ada container yard impor yang tersambung jalan dan punya RTG atau reach stacker.';
  }
  if (!chooseStack(w, 20, quay.center) && !chooseStack(w, 40, quay.center)) {
    return 'Container yard impor penuh.';
  }
  return null;
}
