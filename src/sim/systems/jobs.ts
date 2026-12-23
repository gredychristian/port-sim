// System: the job queue (GDD 3.6.3 and 3.3, docs/architecture.md section
// 6, Tasks 18 and 19). Every container move is a Job in world.jobs (saved).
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
//
// Export, the other way (Task 19):
// 1. receive: a container booked on a ship waits at its shipper (sim/cargo.ts
//    bookExports). When due, the shipper's truck comes in from the city
//    with it (systems/gate.ts, a stack in an export block is kept for it),
//    through the gate to the block (toBlock); a yard machine stacks it
//    (yard); the empty truck drives out through the gate (out) and leaves.
//    The container now waits for its ship: a load job (stage waiting).
// 2. load: once its ship is berthed and unloaded (no discharge left), an
//    HMC posted to that quay gets it (startLoads), with its place on board
//    (sim/cargo.ts stowSpots: the lowest stack for its size; the one nearest
//    the crane on a tie) and a free terminal truck. Each crane gets at most
//    rules.json jobs.loadsPerCrane trucks at a time (two 20 ft on one truck
//    are one load). The truck drives to the block
//    (toBlock); a yard machine digs the container out and puts it on the
//    truck (yard); the truck drives to the quay and stands under the crane
//    (quay); the crane puts it on board (systems/cranes.ts).
// 3. The ship leaves once nothing is left to take off or to put on board
//    (sim/cargo.ts shipsAtWork). A ship that left angry from the anchorage
//    takes nothing: its containers still at their shippers are dropped, and
//    those already in the yard go back out to their owners (pickup).
// Hatch covers (Task 34, sim/hatches.ts): free cranes take the cover moves
// first (startHatchMoves). A container in a hold comes off only with its
// cover on the quay; one on deck only with the cover on. A load is planned
// in the hold until the ship's hold part of its exports is reached, then
// on deck; a hold whose cover is off already comes first.
// Every job goes to the nearest free machine (GDD 3.6.3).
//
// Crane zones (GDD 3.6.3): the 40 ft bays of the ships berthed at a quay,
// in order along it, are shared out to the cranes ready there (not broken,
// not waiting for a service), in order along the quay, as runs of about
// the same number of bays (planQuay). A crane takes discharges and cover
// moves in its own zone while its zone has any, and loads in its zone
// first; then it helps the other zones, if its way is safe: an idle crane
// with work left in its own zone does not make way for a helper. An idle
// crane does make way for a crane working in its own zone (sim/rail.ts).
//
// Two 20 ft on one truck (GDD 3.5, Task 39). A terminal truck carries 2
// TEU: one 40 ft, or two 20 ft with the same destination (Unit.truckJobs,
// Job.truckSlot: the fore and aft halves of its chassis). The pair is
// made when the first job starts, from what is ready then; with none
// ready the truck goes with one, it never waits for a second.
// - discharge: a second 20 ft off the same ship, on top of its stack,
//   whose crane spot is within rules.json jobs.pairAlongM of the first,
//   with a stack in the same yard block. It is kept for the crane
//   (cranes.ts keptDischarge), which takes it right after the first; the
//   truck stands under the crane until both are on, then drives to the block.
// - load: a second 20 ft for the same ship from the same yard block, with
//   a place on board within pairAlongM of the first's. loadsPerCrane counts
//   trucks, so the second never needs room of its own. The truck takes
//   both in the block, then drives to the crane.
// The HMC still lifts one container per move (no twin lift); the yard
// machines too. A cargo owner's truck brings or takes one container.
//
// Trucks drive on the road graph as vehicles (systems/vehicles.ts) and
// leave the road where they are served, standing at their service spot.
// On a quay a terminal truck drives the quay's lanes instead (sim/
// quayTraffic.ts): in from the road node, straight along the passing lane
// to its stop under the crane, and, once served, on through the U-turn and
// back along the return lane to the road node. A free truck on a quay
// drives off it the same way, and waits at the road node.
// A terminal truck is a unit (its position is saved). A cargo owner's
// truck is not: the job keeps where it is (truckPos), so after load, or
// when the roads changed, a truck finds the road again from there.
//
// Runs after the units, before the cranes (docs/architecture.md section 6).
import {
  MOVER_STRIDE,
  MoverKind,
  type ExportStockView,
  type ShipView,
  type TruckLoad,
} from '../../shared/protocol';
import { reachable, serviceNodes } from '../../shared/roadGraph';
import type {
  Container,
  ContainerSize,
  Job,
  RulesData,
  Ship,
  Structure,
  Unit,
  Vec2,
  YardStack,
} from '../../shared/types';
import { SIM_DT } from '../../shared/time';
import rulesJson from '../../data/rules.json';
import { bay40Of, isDeckTier, stowageTeu } from '../../shared/shipStowage';
import { removeContainer, stowSpots, type StowSpot } from '../cargo';
import {
  bayCenter,
  bayLoads,
  exportPlan,
  hatchMoveWanted,
  holdOpen,
  takeHatchMove,
  type BayLoads,
} from '../hatches';
import { EXTERNAL_TRUCK_ID, equipmentItem } from '../equipment';
import { goodGates } from '../nav/roadGraph';
import { moveToward, unitSpeedMs } from '../offRoad';
import { driveToQuayStop, leaveQuay } from '../quayTraffic';
import { TRUCK_LENGTH_M } from '../quays';
import {
  driveToYardStop,
  exitNode as yardExitNode,
  findTrips,
  leaveYard,
  onYardPath,
  pruneYardTrips,
  yardEntryFree,
  type YardDrive,
} from '../yardTraffic';
import { isLegacyYard } from '../../shared/yard';
import { poolAt, poolSpotOf, slotsOf, usablePools } from '../truckPools';
import {
  alongOf,
  canClaim,
  halfLengthM,
  stretchOf,
  takeTruck,
  takeUnit,
  type RailMachine,
  type Stretch,
} from '../rail';
import type { World } from '../world';
import {
  bayPoint,
  craneIdle,
  craneOnRail,
  craneStretch,
  cranePoint,
  cranesOn,
  dischargeTruckSpot,
  isCrane,
  keptDischarge,
  loadTruckSpot,
  loadTrucksOf,
  quayRail,
  shipBayPoint,
} from './cranes';
import { cargoHeld, nextUnloadAt } from './deliveries';
import { dealerEntry } from './gate';
import { isDown, takesWork } from './maintenance';
import type { ShipWork } from './ships';
import { shipClassOf } from './ships';
import { fetchHeld, quayOf, type Quay } from './tugs';
import { startNode } from './units';
import { removeVehicle, setVehicleGoal, spawnVehicle, vehicleSpec, type Vehicle } from './vehicles';
import { cranesStopped } from './weather';
import {
  blockWorks,
  blocksFor,
  chooseStack,
  jobStack,
  laneSpot,
  machinesIn,
  stackIn,
  yardShapeOf,
  yardStackAlong,
  type YardShape,
} from './yard';

const rules: RulesData = rulesJson;

/** A cargo owner's truck: its length and top speed (rules.json gateTrucks). */
const ownerTruckSpec = vehicleSpec(EXTERNAL_TRUCK_ID);

/** Free cranes look for a new container this often (game seconds): finding a stack is not cheap. */
export const DISPATCH_EVERY_S = 5;

const dist = (a: Vec2, b: Vec2) => Math.hypot(b.x - a.x, b.z - a.z);

export function isTerminalTruck(u: Unit): boolean {
  return equipmentItem(u.equipmentId)?.kind === 'terminalTruck';
}

/** Terminal trucks of the pool that have arrived (working or not, broken or being serviced too). */
function poolTrucks(w: World): Unit[] {
  return w.units.filter(
    (u) =>
      isTerminalTruck(u) &&
      u.post?.at === 'pool' &&
      (u.state === 'idle' || u.state === 'working' || isDown(u)),
  );
}

/** The free terminal truck of the pool nearest to p; ties go to the lower id. */
function freeTruck(w: World, p: Vec2): Unit | undefined {
  let best: Unit | undefined;
  let bestDist = Infinity;
  for (const u of poolTrucks(w)) {
    if (u.state !== 'idle' || u.truckJobs !== undefined || !takesWork(u)) continue;
    const d = dist(u.pos, p);
    if (d < bestDist) {
      best = u;
      bestDist = d;
    }
  }
  return best;
}

/** How many TEU a terminal truck carries (equipment.json teuCapacity): 2 = two 20 ft. */
function truckTeu(truck: Unit): number {
  return equipmentItem(truck.equipmentId)?.specs.teuCapacity ?? 1;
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
 * Drives toward a road node. Sets off onto the road from where it stands
 * when it has no vehicle (the vehicle's lead: it waits there for room).
 * True once it has arrived; then its vehicle leaves the road, unless keep
 * (it drives on through that node).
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
    // From the end of a yard's truck lane: by its leave node (sim/yardTraffic.ts).
    const start = yardExitNode(w, d.id) ?? startNode(w, d.pos);
    if (start === null) return false;
    if (start === goal) return true;
    const nv = spawnVehicle(w, d.equipmentId, start, goal, {
      id: d.id,
      from: d.pos,
      heading: d.heading,
      through: keep,
    });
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
  if (v.goal !== goal) setVehicleGoal(w, v, goal, false, keep);
  else if ((v.state === 'noRoute' || v.state === 'idle') && w.gameTime % rules.jobs.retryS === 0) {
    setVehicleGoal(w, v, goal, true, keep);
  }
  return false;
}

/**
 * A terminal truck that came by road to a block drives off the road to its
 * spot in the drive lane, straight and at its own speed (Unit.parkAt). True
 * once it stands there, facing along the block.
 */
function laneArrive(
  w: World,
  vehicles: Map<number, Vehicle>,
  truck: Unit,
  node: number,
  spot: Vec2,
  heading: number,
): boolean {
  // Still on its way off the road to this very spot (a spot left over from
  // another job is dropped: it goes by road first).
  const off = truck.parkAt !== undefined && dist(truck.parkAt, spot) < 0.01;
  if (!off) {
    delete truck.parkAt;
    if (!driveTo(w, vehicles, truck, node)) return false;
  }
  truck.parkAt = spot;
  if (!moveToward(truck, spot, unitSpeedMs(truck) * SIM_DT)) return false;
  delete truck.parkAt;
  truck.heading = heading;
  return true;
}

/** A terminal truck's size and speed in a yard's truck lane. */
function unitDrive(truck: Unit): YardDrive {
  return { lengthM: vehicleSpec(truck.equipmentId).lengthM, speedMs: unitSpeedMs(truck) };
}

/** A cargo owner's truck's size and speed in a yard's truck lane. */
const ownerDrive: YardDrive = {
  lengthM: ownerTruckSpec.lengthM,
  speedMs: ownerTruckSpec.topSpeedMs,
};

/**
 * A truck on its way to a new container yard (sim/yardTraffic.ts): by
 * road to its arrive node, where it waits on the road (in the queue)
 * until the start of the truck lane is free, then along the lane to its
 * stop level with `spot`. True while it stands there.
 */
function toYardStop(
  w: World,
  vehicles: Map<number, Vehicle>,
  d: Driver,
  block: YardShape,
  node: number,
  spot: Vec2,
  drive: YardDrive,
): boolean {
  // One on the road (its vehicle) goes by road, even standing at the yard's end
  // (where the road touches its end buffer, GDD 4.3.3).
  if (vehicles.has(d.id) || !onYardPath(w, d, block)) {
    if (!driveTo(w, vehicles, d, node, true)) return false;
    if (!yardEntryFree(w, block.id, d.id, drive.lengthM)) return false;
    const v = vehicles.get(d.id);
    if (v) {
      removeVehicle(w, v.id);
      vehicles.delete(v.id);
    }
  }
  return driveToYardStop(w, d, block, spot, drive, SIM_DT);
}

/**
 * A truck about to go somewhere: out of the new yard it stands in first,
 * along its truck lane to the end (sim/yardTraffic.ts), unless it goes to
 * that yard again (stayIn). True when it may go.
 */
function offYard(
  w: World,
  vehicles: Map<number, Vehicle>,
  d: Driver,
  drive: YardDrive,
  stayIn?: YardShape,
): boolean {
  if (vehicles.has(d.id)) return true;
  if (stayIn && !isLegacyYard(stayIn) && onYardPath(w, d, stayIn)) return true;
  return leaveYard(w, d, drive, SIM_DT);
}

/** Where vehicles come to a place (a yard block: its one-way entry, shared/roadGraph.ts). */
function nodeOf(w: World, s: Structure | undefined): number | null {
  return s ? serviceNodes(w.roadGraph, s, rules.road.joinToleranceM).arrive : null;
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

/**
 * Containers on top of their stack on board (a stack in the hold and one
 * on deck are apart: the cover is between them): the only ones a crane may take.
 */
function onTop(w: World, jobs: readonly Job[]): Set<number> {
  const top = new Map<string, { id: number; tier: number }>();
  const decks = new Map<number, number>(); // ship id -> its hold tiers (deck tiers are above)
  for (const s of w.ships) decks.set(s.id, shipClassOf(s.classId)?.stowage.hold.tiers ?? 0);
  for (const j of jobs) {
    const c = w.containers.get(j.containerId);
    if (c?.loc.at !== 'ship') continue;
    const deck = c.loc.tier > (decks.get(c.loc.shipId) ?? 0);
    const k = `${c.loc.shipId}:${c.loc.bay}:${c.loc.row}:${deck ? 1 : 0}`;
    const t = top.get(k);
    if (!t || c.loc.tier > t.tier) top.set(k, { id: c.id, tier: c.loc.tier });
  }
  return new Set([...top.values()].map((t) => t.id));
}

/**
 * True when a container on board may come off now: one on deck always
 * (its cover is on), one in the hold only with its cover on the quay.
 */
function canComeOff(w: World, c: Container): boolean {
  if (c.loc.at !== 'ship') return false;
  const shipId = c.loc.shipId;
  const ship = w.ships.find((s) => s.id === shipId);
  const cls = ship && shipClassOf(ship.classId);
  if (!ship?.hatches || !cls) return true;
  if (isDeckTier(cls.stowage, c.loc.tier)) return true;
  return holdOpen(ship.hatches[bay40Of(c.loc.bay)]);
}

// ---- Hatch covers ----

/** The cover moves a berthed ship needs now (sim/hatches.ts hatchMoveWanted). */
export function hatchMovesOf(w: World, ship: Ship): { p: number; op: 'open' | 'close' }[] {
  const cls = shipClassOf(ship.classId);
  if (!cls || !ship.hatches || ship.state !== 'berthed') return [];
  const loads = bayLoads(w, ship, cls);
  const plan = exportPlan(w, ship, cls);
  const room = new Map<ContainerSize, Set<number>>(); // size -> 40 ft bays whose hold takes one
  const holdRoom = (p: number, sizes: Set<ContainerSize>) =>
    [...sizes].some((size) => {
      let bays = room.get(size);
      if (!bays) {
        bays = new Set(
          stowSpots(w, ship, size, loads)
            .filter((s) => !s.deck)
            .map((s) => bay40Of(s.bay)),
        );
        room.set(size, bays);
      }
      return bays.has(p);
    });
  const out: { p: number; op: 'open' | 'close' }[] = [];
  ship.hatches.forEach((h, p) => {
    const op = hatchMoveWanted(h, p, loads, plan, holdRoom);
    if (op) out.push({ p, op });
  });
  return out;
}

// ---- Crane zones ----

/** What the dispatchers know of one quay in one dispatch (planQuay). */
interface QuayPlan {
  quay: Quay;
  /** "shipId:p" (a 40 ft bay of a berthed ship) -> the crane whose zone it is. */
  zones: Map<string, number>;
  /** Cranes whose zone still has a discharge that no crane has taken. */
  dischargeLeft: Set<number>;
  /** Cranes whose zone still has a cover move wanted. */
  coverLeft: Set<number>;
  /** The cover moves of each berthed ship (hatchMovesOf), until a crane takes one. */
  covers: Map<number, { p: number; op: 'open' | 'close' }[]>;
}

/** The plans of the quays in one dispatch, made when first needed. */
type QuayPlans = Map<number, QuayPlan>;

const zoneKey = (shipId: number | undefined, p: number) => `${shipId ?? 0}:${p}`;

/** The cover moves a ship needs, from the plan (worked out once per dispatch). */
function coversOf(w: World, plan: QuayPlan, ship: Ship): { p: number; op: 'open' | 'close' }[] {
  let list = plan.covers.get(ship.id);
  if (!list) {
    list = hatchMovesOf(w, ship);
    plan.covers.set(ship.id, list);
  }
  return list;
}

/**
 * The crane zones of a quay (see the top): the 40 ft bays of its berthed
 * ships in order along the quay, shared out as runs of about the same
 * number of bays to the cranes ready there, in order along the quay.
 */
function planQuay(w: World, quay: Quay): QuayPlan {
  const plan: QuayPlan = {
    quay,
    zones: new Map(),
    dischargeLeft: new Set(),
    coverLeft: new Set(),
    covers: new Map(),
  };
  const ready = cranesOn(w, quay.id)
    .filter((u) => !isDown(u) && takesWork(u))
    .map((u) => ({ u, at: alongOf(quay, u.pos) }))
    .sort((a, b) => a.at - b.at || a.u.id - b.u.id);
  const ships = w.ships.filter((s) => s.berthId === quay.id && s.state === 'berthed');
  const bays: { key: string; at: number }[] = [];
  for (const ship of ships) {
    const cls = shipClassOf(ship.classId);
    if (!cls) continue;
    for (let p = 0; p < cls.stowage.bays40; p++) {
      bays.push({ key: zoneKey(ship.id, p), at: alongOf(quay, bayCenter(ship, cls, p)) });
    }
  }
  if (ready.length === 0 || bays.length === 0) return plan;
  bays.sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  bays.forEach((b, i) => {
    plan.zones.set(b.key, ready[Math.floor((i * ready.length) / bays.length)]!.u.id);
  });
  const ids = new Set(ships.map((s) => s.id));
  for (const j of w.jobs) {
    if (j.kind !== 'discharge' || j.stage !== 'quay' || j.craneId !== undefined) continue;
    if (!ids.has(j.shipId ?? 0)) continue;
    const c = w.containers.get(j.containerId);
    if (c?.loc.at !== 'ship') continue;
    const owner = plan.zones.get(zoneKey(j.shipId, bay40Of(c.loc.bay)));
    if (owner !== undefined) plan.dischargeLeft.add(owner);
  }
  for (const ship of ships) {
    for (const { p } of coversOf(w, plan, ship)) {
      const owner = plan.zones.get(zoneKey(ship.id, p));
      if (owner !== undefined) plan.coverLeft.add(owner);
    }
  }
  return plan;
}

function planOf(w: World, plans: QuayPlans, quay: Quay): QuayPlan {
  let plan = plans.get(quay.id);
  if (!plan) {
    plan = planQuay(w, quay);
    plans.set(quay.id, plan);
  }
  return plan;
}

/** True when 40 ft bay p of a ship is in the crane's zone (or the ship has no zones). */
function inZone(plan: QuayPlan, crane: Unit, shipId: number | undefined, p: number): boolean {
  const owner = plan.zones.get(zoneKey(shipId, p));
  return owner === undefined || owner === crane.id;
}

/**
 * What a free crane may take along its quay (sim/rail.ts canClaim): the
 * other cranes are worked out once per crane. helping = work outside its
 * zone: idle cranes with work left in their own zone do not make way then.
 */
interface CraneWay {
  mayTake(s: Stretch, helping: boolean): boolean;
}

function craneWay(w: World, plan: QuayPlan, crane: Unit): CraneWay {
  const me = craneOnRail(w, plan.quay, crane, false);
  let rail: RailMachine[] | null = null;
  let helpRail: RailMachine[] | null = null;
  const gap = rules.jobs.unitGapM;
  return {
    mayTake(s, helping) {
      if (helping) {
        helpRail ??= quayRail(
          w,
          plan.quay,
          crane,
          true,
          (u) => plan.dischargeLeft.has(u.id) || plan.coverLeft.has(u.id),
        );
        return canClaim(me, s, helpRail, gap);
      }
      rail ??= quayRail(w, plan.quay, crane);
      return canClaim(me, s, rail, gap);
    },
  };
}

/** Free cranes take the cover moves of the ships at their quay. Every DISPATCH_EVERY_S. */
function startHatchMoves(w: World, plans: QuayPlans): void {
  if (w.gameTime % DISPATCH_EVERY_S !== 0) return;
  const berthed = w.ships.filter((s) => s.state === 'berthed' && s.hatches);
  if (berthed.length === 0) return;
  for (const crane of w.units) {
    if (!isCrane(crane) || crane.state !== 'idle' || crane.jobId !== undefined) continue;
    if (crane.post?.at !== 'quay' || !takesWork(crane) || keptDischarge(w, crane)) continue;
    const quay = quayOf(w, crane.post.quayId);
    if (!quay) continue;
    const ships = berthed.filter((s) => s.berthId === quay.id);
    if (ships.length === 0) continue;
    const plan = planOf(w, plans, quay);
    const way = craneWay(w, plan, crane);
    const took = takeHatchMove(
      w,
      {
        crane,
        quay,
        alongAt: (p) => alongOf(quay, cranePoint(w, quay, crane, p)),
        mayTake: (s, helping) => way.mayTake(s, helping),
        inZone: (ship, p) => inZone(plan, crane, ship.id, p),
      },
      ships,
      (ship) => coversOf(w, plan, ship),
    );
    if (took) plan.covers.clear(); // the cover is taken: the moves are worked out again
  }
}

/** A container a crane could take off now, and where the crane stands for it (along the quay). */
interface DischargeOption {
  j: Job;
  c: Container;
  to: number;
  d: number;
  tier: number;
  mine: boolean; // in the crane's zone
}

/**
 * A second 20 ft for the truck of `first` (GDD 3.5): off the same ship,
 * on top of its stack, its crane spot within jobs.pairAlongM of the
 * first's and the crane's way there one it may take, with a stack in the
 * first's yard block. The nearest such; null when there is none, or the
 * block has no room for it.
 */
function dischargePartner(
  w: World,
  crane: Unit,
  first: DischargeOption,
  options: readonly DischargeOption[],
  top: Set<number>,
  way: CraneWay,
): (DischargeOption & { stack: YardStack }) | null {
  const blockId = first.j.to?.blockId;
  if (blockId === undefined) return null;
  const candidates = options
    .filter(
      (p) =>
        p !== first &&
        p.c.size === 20 &&
        p.j.craneId === undefined &&
        p.j.shipId === first.j.shipId &&
        top.has(p.c.id) &&
        Math.abs(p.to - first.to) <= rules.jobs.pairAlongM,
    )
    .sort((a, b) => Math.abs(a.to - first.to) - Math.abs(b.to - first.to) || a.j.id - b.j.id);
  for (const p of candidates) {
    const s = stretchOf(crane, Math.min(first.to, p.to), Math.max(first.to, p.to));
    if (!way.mayTake(s, !p.mine)) continue;
    // The first's stack is kept already; in a new yard the second goes beside it.
    const stack = stackIn(w, blockId, 20, undefined, undefined, first.j.to);
    return stack ? { ...p, stack } : null;
  }
  return null;
}

/**
 * Free cranes take containers from the ships at their quay, each with a
 * free truck and a stack in the yard, and a second 20 ft for the same
 * truck when one is ready (dischargePartner). Every DISPATCH_EVERY_S.
 */
function startDischarges(w: World, plans: QuayPlans): void {
  if (w.gameTime % DISPATCH_EVERY_S !== 0) return;
  const quayJobs = w.jobs.filter((j) => j.kind === 'discharge' && j.stage === 'quay');
  const queued = quayJobs.filter((j) => j.craneId === undefined);
  if (queued.length === 0) return;
  const top = onTop(w, quayJobs);
  const stacks = new Map<ContainerSize, ReturnType<typeof chooseStack>>();
  for (const crane of w.units) {
    if (!isCrane(crane) || crane.state !== 'idle' || crane.jobId !== undefined) continue;
    if (crane.post?.at !== 'quay' || !takesWork(crane) || keptDischarge(w, crane)) continue;
    const quay = quayOf(w, crane.post.quayId);
    if (!quay) continue;
    const ships = new Set(w.ships.filter((s) => s.berthId === quay.id).map((s) => s.id));
    const plan = planOf(w, plans, quay);
    // Its own zone while it has work there; else it helps the others.
    const ownLeft = plan.dischargeLeft.has(crane.id);
    const way = craneWay(w, plan, crane);
    const from = alongOf(quay, crane.pos);
    const options: DischargeOption[] = queued
      .filter((j) => j.craneId === undefined && ships.has(j.shipId ?? 0) && top.has(j.containerId))
      .flatMap((j) => {
        const c = w.containers.get(j.containerId)!;
        const at = bayPoint(w, c);
        if (!at || c.loc.at !== 'ship' || !canComeOff(w, c)) return [];
        const mine = inZone(plan, crane, j.shipId, bay40Of(c.loc.bay));
        if (ownLeft && !mine) return [];
        const to = alongOf(quay, cranePoint(w, quay, crane, at));
        return [{ j, c, to, d: Math.abs(to - from), tier: c.loc.tier, mine }];
      })
      .sort((a, b) => a.d - b.d || b.tier - a.tier || a.j.id - b.j.id);
    for (const o of options) {
      if (!way.mayTake(stretchOf(crane, from, o.to), !o.mine)) continue;
      const truck = freeTruck(w, quay.center);
      if (!truck) return; // no truck: nothing can start
      if (!stacks.has(o.c.size)) stacks.set(o.c.size, chooseStack(w, o.c.size, quay.center));
      const to = stacks.get(o.c.size);
      if (!to) continue; // no room for this size; maybe for the other
      o.j.craneId = crane.id;
      o.j.to = to; // kept now: the partner's stack is found after it
      takeUnit(crane, o.j);
      top.delete(o.c.id);
      const pair =
        o.c.size === 20 && truckTeu(truck) >= 2
          ? dischargePartner(w, crane, o, options, top, way)
          : null;
      takeTruck(truck, o.j, pair ? 'fore' : undefined);
      if (pair) {
        // Kept for this crane: it takes it right after the first (cranes.ts keptDischarge).
        pair.j.craneId = crane.id;
        pair.j.to = pair.stack;
        takeTruck(truck, pair.j, 'aft');
        top.delete(pair.c.id);
      }
      stacks.clear(); // the stacks are kept now: find the next one again
      break;
    }
  }
}

// ---- Starting loads ----

/** Ships still being unloaded: their loading has not started. */
function discharging(w: World): Set<number> {
  const out = new Set<number>();
  for (const j of w.jobs) {
    if (j.kind === 'discharge' && j.stage === 'quay' && j.shipId !== undefined) out.add(j.shipId);
  }
  return out;
}

/** Containers in each yard stack ("block:bay:row"), to know how many stand on top of one. */
function yardHeights(w: World): Map<string, number> {
  const out = new Map<string, number>();
  for (const c of w.containers.values()) {
    if (c.loc.at !== 'yard') continue;
    const k = `${c.loc.blockId}:${c.loc.bay}:${c.loc.row}`;
    out.set(k, (out.get(k) ?? 0) + 1);
  }
  return out;
}

/**
 * Free cranes take export containers for the ships at their quay that are
 * unloaded, each with its place on board and a free truck, up to
 * rules.json jobs.loadsPerCrane trucks per crane (two 20 ft on one truck
 * are one load). Every DISPATCH_EVERY_S.
 */
function startLoads(w: World, plans: QuayPlans): void {
  if (w.gameTime % DISPATCH_EVERY_S !== 0) return;
  const waiting = w.jobs.filter(
    (j) => j.kind === 'load' && j.stage === 'waiting' && j.craneId === undefined,
  );
  if (waiting.length === 0) return;
  const unloading = discharging(w);
  let heights: Map<string, number> | null = null;
  for (const crane of w.units) {
    if (!isCrane(crane) || crane.post?.at !== 'quay') continue;
    if (crane.state !== 'idle' && crane.state !== 'working') continue; // not there yet, or down
    if (!takesWork(crane)) continue; // waiting for its service
    const quay = quayOf(w, crane.post.quayId);
    if (!quay) continue;
    let way: CraneWay | null = null;
    for (const ship of w.ships) {
      if (ship.berthId !== quay.id || ship.state !== 'berthed' || unloading.has(ship.id)) continue;
      while (loadTrucksOf(w, crane) < rules.jobs.loadsPerCrane) {
        const mine = waiting.filter((j) => j.shipId === ship.id && j.craneId === undefined);
        if (mine.length === 0) break;
        heights ??= yardHeights(w);
        const plan = planOf(w, plans, quay);
        way ??= craneWay(w, plan, crane);
        const at = { quay, plan, way };
        const r = startLoad(w, at, crane, ship, mine, heights);
        if (r === 'noTruck') return; // no truck: nothing can start
        if (r === 'none') break;
        // A second 20 ft for the same ship from the same block, on the same truck
        // (still one load in loadsPerCrane).
        if (r.size !== 20 || truckTeu(r.truck) < 2) continue;
        const rest = waiting.filter((j) => j.shipId === ship.id && j.craneId === undefined);
        const pair = startLoad(w, at, crane, ship, rest, heights, r);
        if (typeof pair === 'object') r.job.truckSlot = 'fore';
      }
    }
  }
}

/** A load just given to a crane: its job, truck, size, block, and its crane spot along the quay. */
interface StartedLoad {
  job: Job;
  truck: Unit;
  size: ContainerSize;
  blockId: number;
  to: number;
}

/**
 * Gives a crane one load for a ship: the container easiest to fetch (none
 * on top of it, then the block nearest the quay, then the oldest job), at
 * the lowest place on board for its size, in its own zone first, whose bay
 * the crane may reach (sim/rail.ts: the busy cranes keep their stretches,
 * the idle ones make way; the nearest to it on a tie).
 * With `first`: the second 20 ft for its truck (aft on the chassis), from
 * its block, with a place on board within jobs.pairAlongM of its place.
 */
function startLoad(
  w: World,
  at: { quay: Quay; plan: QuayPlan; way: CraneWay },
  crane: Unit,
  ship: Ship,
  mine: readonly Job[],
  heights: Map<string, number>,
  first?: StartedLoad,
): StartedLoad | 'noTruck' | 'none' {
  const { quay, plan, way } = at;
  const own = craneStretch(w, quay, crane);
  const from = alongOf(quay, crane.pos);
  const options = mine
    .flatMap((j) => {
      const c = w.containers.get(j.containerId);
      if (c?.loc.at !== 'yard' || !blockWorks(w, c.loc.blockId)) return [];
      if (first && (c.size !== 20 || c.loc.blockId !== first.blockId)) return [];
      const block = yardShapeOf(w, c.loc.blockId);
      if (!block) return [];
      // In a new yard the second 20 ft stands near the first (its truck stops at the first's
      // stack in the one-way lane, sim/yardTraffic.ts): the yard machine carries it only so far.
      if (first && !isLegacyYard(block)) {
        const a = w.containers.get(first.job.containerId);
        const along = (x: Container) =>
          x.loc.at === 'yard' ? yardStackAlong(w, block, x.loc.bay, x.size) : null;
        const pa = a ? along(a) : null;
        const pc = along(c);
        if (pa === null || pc === null || Math.abs(pa - pc) > rules.jobs.pairAlongM) return [];
      }
      const k = `${c.loc.blockId}:${c.loc.bay}:${c.loc.row}`;
      const above = (heights.get(k) ?? c.loc.tier) - c.loc.tier;
      return [{ j, c, block, above, d: dist(block.center, quay.center) }];
    })
    .sort((a, b) => a.above - b.above || a.d - b.d || a.j.id - b.j.id);
  const spotsBySize = new Map<
    ContainerSize,
    (StowSpot & { to: number; d: number; mine: boolean })[]
  >();
  const cls = shipClassOf(ship.classId);
  let loads: BayLoads | undefined;
  let wantDeck = false;
  if (cls && ship.hatches) {
    loads = bayLoads(w, ship, cls);
    wantDeck = exportPlan(w, ship, cls).holdQuotaReached;
  }
  for (const o of options) {
    if (!spotsBySize.has(o.c.size)) {
      const spots = stowSpots(w, ship, o.c.size, loads).flatMap((s) => {
        const p = shipBayPoint(w, ship.id, s.bay, o.c.size);
        if (!p) return [];
        const to = alongOf(quay, cranePoint(w, quay, crane, p));
        const mine = inZone(plan, crane, ship.id, bay40Of(s.bay));
        return [{ ...s, to, d: Math.abs(to - from), mine }];
      });
      // The part wanted now first (the hold until its share is reached), the
      // crane's own zone, a hold already open before one still to open, then
      // the lowest, the nearest.
      spots.sort(
        (a, b) =>
          Number(a.deck !== wantDeck) - Number(b.deck !== wantDeck) ||
          Number(b.mine) - Number(a.mine) ||
          Number(a.opens) - Number(b.opens) ||
          a.height - b.height ||
          a.d - b.d ||
          a.bay - b.bay ||
          a.row - b.row,
      );
      spotsBySize.set(o.c.size, spots);
    }
    const spot = spotsBySize.get(o.c.size)!.find((s) => {
      if (first && Math.abs(s.to - first.to) > rules.jobs.pairAlongM) return false;
      const here = stretchOf(crane, s.to, s.to);
      const want = { lo: Math.min(own.lo, here.lo), hi: Math.max(own.hi, here.hi) };
      return way.mayTake(want, !s.mine);
    });
    if (!spot) continue; // no room it can reach for this size; maybe for the other
    const truck = first?.truck ?? freeTruck(w, o.block.center);
    if (!truck) return 'noTruck';
    o.j.craneId = crane.id;
    o.j.toShip = { bay: spot.bay, row: spot.row, deck: spot.deck };
    o.j.stage = 'toBlock';
    takeTruck(truck, o.j, first ? 'aft' : undefined);
    return { job: o.j, truck, size: o.c.size, blockId: o.block.id, to: spot.to };
  }
  return 'none';
}

/**
 * Exports of ships that will not take them (the ship left angry, or is
 * gone; not the ship of an accepted contract still to come): those still at their shippers are dropped, those in the yard go
 * back out to their owners (a pickup, due now).
 */
function dropExports(w: World): void {
  if (w.gameTime % DISPATCH_EVERY_S !== 0) return;
  let dropped: Job[] | null = null;
  for (const j of w.jobs) {
    if (j.stage !== 'waiting' || (j.kind !== 'receive' && j.kind !== 'load')) continue;
    const ship = w.ships.find((s) => s.id === j.shipId);
    if (ship && !ship.leftAngry) continue;
    // The ship of an accepted contract that has not come yet: its exports wait for it.
    if (!ship && w.contracts.active.some((c) => c.shipId === j.shipId)) continue;
    if (j.kind === 'receive') {
      const c = w.containers.get(j.containerId);
      if (c) removeContainer(w, c);
      (dropped ??= []).push(j);
    } else {
      j.kind = 'pickup';
      delete j.shipId;
      j.startAt = w.gameTime;
    }
  }
  if (dropped) {
    const gone = dropped;
    w.jobs = w.jobs.filter((j) => !gone.includes(j));
  }
}

// ---- Each step ----

/** One step of the job queue: start discharges and loads, and drive the trucks of the jobs. */
export function jobs(w: World): void {
  // Wind over the cranes' limit (systems/weather.ts): no new crane work
  // starts, so no truck is sent to wait under a crane that stands still.
  const stopped = cranesStopped(w);
  const plans: QuayPlans = new Map(); // the crane zones, worked out when first needed
  if (!stopped) startHatchMoves(w, plans); // a cover may need closing with no container left
  freeTrucksOffQuays(w);
  if (w.traffic.graph === w.roadGraph) {
    const vehicles = new Map(w.vehicles.map((v) => [v.id, v]));
    keepYardTrips(w, vehicles);
    freeTrucksOffYards(w, vehicles);
  }
  sendTrucksHome(w);
  if (w.jobs.length === 0) return;
  dropExports(w);
  if (!stopped) {
    startDischarges(w, plans);
    startLoads(w, plans);
  }
  // The roads just changed: the vehicles system maps the vehicles onto the
  // new graph first (this step), so their goals mean something again.
  if (w.traffic.graph !== w.roadGraph) return;
  const vehicles = new Map(w.vehicles.map((v) => [v.id, v]));
  const byId = new Map(w.jobs.map((j) => [j.id, j]));
  const driven = new Set<number>(); // terminal trucks driven this step (once each, by their load)
  const done: Job[] = [];
  for (const job of w.jobs) {
    if (job.kind === 'discharge' || job.kind === 'load') {
      if (job.truckId === undefined || driven.has(job.truckId)) continue;
      driven.add(job.truckId);
      const truck = w.units.find((u) => u.id === job.truckId);
      if (!truck) continue;
      const load = (truck.truckJobs ?? []).flatMap((id) => byId.get(id) ?? []);
      if (job.kind === 'discharge') driveDischargeTruck(w, vehicles, truck, load);
      else driveLoadTruck(w, vehicles, truck, load);
    } else if (driveOwnerTruck(w, vehicles, job)) done.push(job);
  }
  if (done.length > 0) w.jobs = w.jobs.filter((j) => !done.includes(j));
}

/**
 * A terminal truck with load jobs (`load`, one or two 20 ft for one ship
 * from one block): to the block, where it stands for the yard machine
 * until its whole load is on, then to the crane at the quay, where it
 * stands until the crane has taken it all.
 */
function driveLoadTruck(w: World, vehicles: Map<number, Vehicle>, truck: Unit, load: Job[]): void {
  const toBlock = load.filter((j) => j.stage === 'toBlock');
  if (toBlock.length > 0) {
    const lead = toBlock[0]!;
    const c = w.containers.get(lead.containerId);
    if (c?.loc.at !== 'yard') return;
    const block = yardShapeOf(w, c.loc.blockId);
    const node = nodeOf(w, block);
    if (!block || node === null || !offQuay(w, vehicles, truck)) return;
    if (!offYard(w, vehicles, truck, unitDrive(truck), block)) return;
    const stack: YardStack = { blockId: block.id, bay: c.loc.bay, row: c.loc.row };
    const spot = laneSpot(w, stack, c.size) ?? truck.parkAt ?? truck.pos;
    const there = isLegacyYard(block)
      ? laneArrive(w, vehicles, truck, node, spot, block.rotation)
      : toYardStop(w, vehicles, truck, block, node, spot, unitDrive(truck));
    if (there) {
      for (const j of toBlock) {
        j.truckParked = true;
        j.stage = 'yard';
      }
    }
    return;
  }
  if (load.some((j) => j.stage === 'yard')) return; // still being loaded in the block
  const atQuay = load.filter((j) => j.stage === 'quay');
  if (atQuay.length === 0 || atQuay.some((j) => j.truckParked)) return; // stands under the crane
  const lead = atQuay[0]!;
  const crane = w.units.find((u) => u.id === lead.craneId);
  const quay = crane?.post?.at === 'quay' ? quayOf(w, crane.post.quayId) : undefined;
  if (!crane || !quay || !toQuay(w, vehicles, truck, quay)) return;
  if (driveToQuayStop(w, truck, quay, loadTruckSpot(w, quay, crane, truck, lead), SIM_DT)) {
    for (const j of atQuay) j.truckParked = true;
  }
}

/**
 * A terminal truck about to drive by road: off the quay it is on first
 * (sim/quayTraffic.ts). True when it may go.
 */
function offQuay(w: World, vehicles: Map<number, Vehicle>, truck: Unit): boolean {
  return vehicles.has(truck.id) || leaveQuay(w, truck, SIM_DT);
}

/**
 * A terminal truck on its way to a quay: by road to its node (off another
 * quay first). True once it is at the quay or on its lanes.
 */
function toQuay(w: World, vehicles: Map<number, Vehicle>, truck: Unit, quay: Quay): boolean {
  const trip = w.quayTrips.get(truck.id);
  if (trip?.quayId === quay.id) return true;
  if (trip && !leaveQuay(w, truck, SIM_DT)) return false;
  if (!offYard(w, vehicles, truck, unitDrive(truck))) return false;
  const node = nodeOf(w, quay);
  return node !== null && driveTo(w, vehicles, truck, node);
}

/**
 * A terminal truck with discharge jobs (one container, or two 20 ft for
 * one block): to the crane, where it stands until its whole load is on,
 * then to the yard block, where it stands for the yard machine.
 */
function driveDischargeTruck(
  w: World,
  vehicles: Map<number, Vehicle>,
  truck: Unit,
  load: Job[],
): void {
  const atQuay = load.filter((j) => j.stage === 'quay');
  if (atQuay.length > 0) {
    if (atQuay.some((j) => j.truckParked)) return; // stands under the crane
    const lead = atQuay[0]!;
    const crane = w.units.find((u) => u.id === lead.craneId);
    const quay = crane?.post?.at === 'quay' ? quayOf(w, crane.post.quayId) : undefined;
    if (!crane || !quay || !toQuay(w, vehicles, truck, quay)) return;
    const spot = dischargeTruckSpot(w, quay, crane, truck, lead);
    if (driveToQuayStop(w, truck, quay, spot, SIM_DT)) {
      for (const j of atQuay) j.truckParked = true;
    }
    return;
  }
  const going = load.filter((j) => j.stage === 'toYard');
  if (going.length === 0) return; // at the block
  const lead = going[0]!;
  const c = w.containers.get(lead.containerId);
  const to = lead.to;
  const block = to ? yardShapeOf(w, to.blockId) : undefined;
  const node = nodeOf(w, block);
  if (!c || !to || !block || node === null || !offQuay(w, vehicles, truck)) return;
  if (!offYard(w, vehicles, truck, unitDrive(truck), block)) return;
  const spot = laneSpot(w, to, c.size) ?? truck.parkAt ?? truck.pos;
  const there = isLegacyYard(block)
    ? laneArrive(w, vehicles, truck, node, spot, block.rotation)
    : toYardStop(w, vehicles, truck, block, node, spot, unitDrive(truck));
  if (there) {
    for (const j of going) {
      j.truckParked = true;
      j.stage = 'yard';
    }
  }
}

/**
 * The cargo owner's truck of a pickup or receive job: in through the gate
 * to the block, then out through the gate to the city. True when it has
 * left the map (the job is done): pickup with the container, receive empty.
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
  // Out of the yard's truck lane first (sim/yardTraffic.ts).
  if (job.stage === 'out' && !offYard(w, vehicles, d, ownerDrive)) {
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
        if (job.kind === 'pickup') removeContainer(w, c);
        return true;
      }
    }
  }
  if (job.stage === 'toBlock') {
    // pickup: where the container stands; receive: the stack kept for it.
    const stack: YardStack | undefined =
      job.kind === 'receive'
        ? job.to
        : c.loc.at === 'yard'
          ? { blockId: c.loc.blockId, bay: c.loc.bay, row: c.loc.row }
          : undefined;
    if (!stack) return false;
    const block = yardShapeOf(w, stack.blockId);
    const node = nodeOf(w, block);
    if (!block || node === null) return false;
    if (!isLegacyYard(block)) {
      // By road to the yard, then along its truck lane to its stop.
      const spot = laneSpot(w, stack, c.size) ?? d.pos;
      const at = toYardStop(w, vehicles, d, block, node, spot, ownerDrive);
      save();
      if (!at) return false;
      job.truckParked = true;
      job.stage = 'yard';
      return false;
    }
    // An old yard: by road to the block, then off the road straight to its spot in the drive lane.
    if (job.truckTo === undefined || vehicles.has(d.id)) {
      const at = driveTo(w, vehicles, d, node);
      save();
      if (!at) return false;
    }
    job.truckTo = laneSpot(w, stack, c.size) ?? job.truckTo ?? { ...d.pos };
    const there = moveToward(d, job.truckTo, ownerTruckSpec.topSpeedMs * SIM_DT);
    save();
    if (!there) return false;
    delete job.truckTo;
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
  if (job.kind === 'pickup') removeContainer(w, c);
  return true;
}

/**
 * Free terminal trucks on a quay (served, or standing there after load)
 * drive off it to its road node, where they wait for their next job.
 */
function freeTrucksOffQuays(w: World): void {
  for (const u of w.units) {
    if (u.truckJobs !== undefined || u.state !== 'idle' || !isTerminalTruck(u)) continue;
    if (u.post?.at !== 'pool') continue;
    if (!w.quayTrips.has(u.id) && !w.structures.some((s) => s.type === 'quay')) continue;
    leaveQuay(w, u, SIM_DT);
  }
}

/**
 * Free terminal trucks in a new yard's truck lane drive on out of it to
 * its leave node, where they wait for their next job (sim/yardTraffic.ts),
 * so they hold up no truck behind them.
 */
function freeTrucksOffYards(w: World, vehicles: Map<number, Vehicle>): void {
  for (const u of w.units) {
    if (u.truckJobs !== undefined || u.state !== 'idle' || !isTerminalTruck(u)) continue;
    if (u.post?.at !== 'pool' || vehicles.has(u.id) || w.quayTrips.has(u.id)) continue;
    const trip = w.yardTrips.get(u.id);
    if (trip?.done) {
      w.yardTrips.delete(u.id); // its job went: it waits at the leave node
      continue;
    }
    leaveYard(w, u, unitDrive(u), SIM_DT, true);
  }
}

/**
 * The trips of the yards' truck lanes, once a step (sim/yardTraffic.ts):
 * after load, the trucks in a yard find theirs again; trips of trucks that
 * drove off or are gone end.
 */
function keepYardTrips(w: World, vehicles: Map<number, Vehicle>): void {
  if (!w.yardTripsFound) {
    w.yardTripsFound = true;
    const parkedIn = (ids: readonly number[] | undefined) =>
      (ids ?? []).some((id) => {
        const j = w.jobs.find((x) => x.id === id);
        return j?.stage === 'yard' && j.truckParked === true;
      });
    const trucks = [
      ...w.units
        .filter((u) => isTerminalTruck(u) && !vehicles.has(u.id))
        .map((u) => ({ d: u, drive: unitDrive(u), parked: parkedIn(u.truckJobs) })),
      ...w.jobs
        .filter((j) => j.truckId !== undefined && j.truckPos && !vehicles.has(j.truckId))
        .map((j) => ({
          d: { id: j.truckId!, pos: j.truckPos!, heading: j.truckHeading ?? 0 },
          drive: ownerDrive,
          parked: j.stage === 'yard' && j.truckParked === true,
        })),
    ];
    findTrips(w, trucks);
  }
  if (w.yardTrips.size === 0) return;
  pruneYardTrips(w, (id) => {
    const v = vehicles.get(id);
    if (v) return v.pos;
    const u = w.units.find((x) => x.id === id);
    if (u) return u.pos;
    return w.jobs.find((j) => j.truckId === id)?.truckPos ?? null;
  });
}

/**
 * Idle terminal trucks drive home (GDD 3.5.1): to a free slot of the
 * nearest truck pool, by road to its node and then off the road to the
 * slot, where they stand facing the way out until a job calls them. A truck
 * keeps the slot it is on its way to (Unit.parkAt). Without a usable pool
 * they wait where their last job ended, as before.
 */
function sendTrucksHome(w: World): void {
  if (w.traffic.graph !== w.roadGraph) return; // the vehicles are mapped onto the new roads first
  const pools = usablePools(w);
  if (pools.length === 0) return;
  const vehicles = new Map(w.vehicles.map((v) => [v.id, v]));
  const trucks = w.units.filter(
    (u) =>
      isTerminalTruck(u) &&
      u.post?.at === 'pool' &&
      u.state === 'idle' &&
      u.truckJobs === undefined &&
      !w.quayTrips.has(u.id) && // still driving off a quay (freeTrucksOffQuays)
      !w.yardTrips.has(u.id), // still driving out of a yard (freeTrucksOffYards)
  );
  if (trucks.length === 0) return;
  // The spots taken in the pools: trucks parked there or on their way to one.
  const taken: Vec2[] = [];
  for (const u of w.units) {
    if (!isTerminalTruck(u)) continue;
    const spot = poolSpotOf(w, u, vehicles.has(u.id));
    if (spot) taken.push(spot);
  }
  const free = (p: Vec2) => taken.every((t) => dist(t, p) > TRUCK_LENGTH_M / 2);
  const slots = new Map(pools.map((pool) => [pool.id, slotsOf(pool)]));
  for (const u of trucks) {
    const onRoad = vehicles.has(u.id);
    let pool = u.parkAt ? poolAt(w, u.parkAt) : undefined;
    let slot = pool ? slots.get(pool.id)?.find((s) => dist(s.pos, u.parkAt!) < 0.01) : undefined;
    if (!pool || !slot) {
      if (!onRoad && poolAt(w, u.pos)) continue; // parked at home
      pool = undefined;
      slot = undefined;
      let best = Infinity;
      for (const p of pools) {
        const d = dist(p.center, u.pos);
        if (d >= best) continue;
        const s = slots.get(p.id)!.find((x) => free(x.pos));
        if (s) {
          pool = p;
          slot = s;
          best = d;
        }
      }
      if (!pool || !slot) continue; // every pool is full: it waits where it is
      taken.push(slot.pos);
    }
    const node = nodeOf(w, pool);
    if (node === null) continue;
    laneArrive(w, vehicles, u, node, slot.pos, slot.heading);
  }
}

// ---- For the snapshot and the ship panel ----

/** What each truck carries now (Snapshot.movers extra): container length by truck id (two 20 ft = 40). */
export function truckLoads(w: World): Map<number, TruckLoad> {
  const out = new Map<number, TruckLoad>();
  for (const j of w.jobs) {
    const c = w.containers.get(j.containerId);
    if (!c || j.truckId === undefined) continue;
    const on =
      (c.loc.at === 'unit' && c.loc.unitId === j.truckId) ||
      (c.loc.at === 'gateTruck' && c.loc.truckId === j.truckId);
    if (on) out.set(j.truckId, (out.get(j.truckId) ?? 0) + c.size >= 40 ? 40 : c.size);
  }
  return out;
}

/** The cargo owners' trucks standing still (off the road) for Snapshot.movers. */
export function ownerTruckMovers(w: World, loads: Map<number, TruckLoad>): Float32Array {
  const onRoad = new Set(w.vehicles.map((v) => v.id));
  const list = w.jobs.filter(
    (j) =>
      (j.kind === 'pickup' || j.kind === 'receive') &&
      j.truckId !== undefined &&
      j.truckPos &&
      !onRoad.has(j.truckId),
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

/** Export jobs still to go on board a ship: at the shipper, on the way in, in the yard, to the ship. */
function isExportLeft(j: Job): boolean {
  return j.kind === 'load' || (j.kind === 'receive' && j.stage !== 'out');
}

/**
 * Export containers in the yard per block and ship (load jobs whose
 * container stands in a block), by block id, then ship id.
 */
export function exportStock(w: World): ExportStockView[] {
  const counts = new Map<string, ExportStockView>();
  for (const j of w.jobs) {
    if (j.kind !== 'load' || j.shipId === undefined) continue;
    const c = w.containers.get(j.containerId);
    if (c?.loc.at !== 'yard') continue;
    const k = `${c.loc.blockId}:${j.shipId}`;
    const row = counts.get(k);
    if (row) {
      row.count++;
      continue;
    }
    const shipId = j.shipId;
    const shipName =
      w.ships.find((s) => s.id === shipId)?.name ??
      w.contracts.active.find((x) => x.shipId === shipId)?.shipName ??
      `Kapal #${shipId}`;
    counts.set(k, { blockId: c.loc.blockId, shipId, shipName, count: 1 });
  }
  return [...counts.values()].sort((a, b) => a.blockId - b.blockId || a.shipId - b.shipId);
}

/** The work of the ships, for the ship views (systems/ships.ts shipViews). */
export function shipWork(w: World): ShipWork {
  const onBoard = new Map<number, number>();
  const load = new Map<number, ShipView['load']>();
  const holdTiers = new Map<number, number>();
  for (const s of w.ships) {
    const st = shipClassOf(s.classId)?.stowage;
    holdTiers.set(s.id, st?.hold.tiers ?? 0);
    load.set(s.id, { deck: 0, hold: 0, teu: 0, capacityTeu: st ? stowageTeu(st) : 0 });
  }
  for (const c of w.containers.values()) {
    if (c.loc.at !== 'ship') continue;
    if (c.flow === 'import') onBoard.set(c.loc.shipId, (onBoard.get(c.loc.shipId) ?? 0) + 1);
    const l = load.get(c.loc.shipId);
    if (!l) continue;
    if (c.loc.tier > (holdTiers.get(c.loc.shipId) ?? 0)) l.deck += 1;
    else l.hold += 1;
    l.teu += c.size / 20;
  }
  const exports = new Map<number, number>();
  for (const j of w.jobs) {
    if (j.shipId !== undefined && isExportLeft(j)) {
      exports.set(j.shipId, (exports.get(j.shipId) ?? 0) + 1);
    }
  }
  return {
    onBoard,
    load,
    exports,
    held: (ship) => (ship.state === 'anchored' ? fetchHeld(w, ship) : workHeld(w, ship)),
    cargo: (ship) => ({ nextAt: nextUnloadAt(ship), held: cargoHeld(w, ship) }),
  };
}

/** "20 ft", "40 ft", or nothing for both sizes: the sizes a full yard has no room for. */
function fullText(full: ContainerSize[]): string {
  return full.length === 1 ? ` untuk container ${full[0]} ft` : '';
}

/** The sizes of the jobs' containers, smallest first. */
function sizesOf(w: World, list: readonly Job[]): ContainerSize[] {
  const out = new Set<ContainerSize>();
  for (const j of list) {
    const c = w.containers.get(j.containerId);
    if (c) out.add(c.size);
  }
  return [...out].sort((a, b) => a - b);
}

/**
 * The broken (or serviced) crane that stands between every ready crane of
 * the quay and every bay of the ship, so none can reach it; or null.
 */
function craneInTheWay(quay: Quay, ship: Ship, cranes: readonly Unit[]): Unit | null {
  const down = cranes.filter(isDown);
  const ready = cranes.filter((u) => !isDown(u));
  const cls = shipClassOf(ship.classId);
  if (down.length === 0 || ready.length === 0 || !cls) return null;
  const bays = Array.from({ length: cls.stowage.bays40 }, (_, p) =>
    alongOf(quay, bayCenter(ship, cls, p)),
  );
  const between = (u: Unit, a: number, b: number) => {
    const at = alongOf(quay, u.pos);
    const half = halfLengthM(u);
    return at + half > Math.min(a, b) && at - half < Math.max(a, b);
  };
  let blocker: Unit | null = null;
  for (const crane of ready) {
    const from = alongOf(quay, crane.pos);
    for (const bay of bays) {
      const inWay = down.find((d) => between(d, from, bay));
      if (!inWay) return null; // this crane reaches this bay
      blocker ??= inWay;
    }
  }
  return blocker;
}

/** The block a terminal truck's job stands in to be served there (stage yard), or null. */
function waitingBlock(w: World, j: Job): number | null {
  if (j.stage !== 'yard' || !j.truckParked || (j.kind !== 'discharge' && j.kind !== 'load')) {
    return null;
  }
  return jobStack(w, j)?.blockId ?? null;
}

/**
 * Why a berthed ship's containers cannot come off, or go on board, now, or
 * what the work waits for (shown in the ship panel, and in the flow card
 * once the work stalls, ShipView.stalled); null when nothing holds it.
 * In order: no HMC, all HMC down, wind, no trucks, no yard or no room in it
 * (per size), a broken HMC in the way, a truck waiting in a block whose
 * machines are down, cranes waiting for trucks (and the trucks for the
 * yard machines), exports still to come in by road.
 */
export function workHeld(w: World, ship: Ship): string | null {
  const quay = quayOf(w, ship.berthId);
  if (!quay) return null;
  const cranes = cranesOn(w, quay.id);
  if (cranes.length === 0) return 'Belum ada HMC yang ditugaskan di dermaga ini.';
  if (cranes.every(isDown)) return 'Semua HMC di dermaga ini sedang rusak atau diservis.';
  if (cranesStopped(w)) {
    return `Angin ${w.weather.windMs} m/s di atas batas aman: HMC berhenti sampai angin reda.`;
  }
  const trucks = poolTrucks(w);
  if (trucks.length === 0) return 'Belum ada truk terminal yang ditugaskan ke pool.';
  if (trucks.every(isDown)) return 'Semua truk terminal sedang rusak atau diservis.';
  const mine = w.jobs.filter((j) => j.shipId === ship.id);
  const left = mine.filter(isExportLeft);
  // Jobs no crane has taken yet: what the cranes could start.
  let queued: Job[];
  if (discharging(w).has(ship.id)) {
    if (blocksFor(w, 'import', quay.center).length === 0) {
      return 'Belum ada container yard impor yang tersambung jalan dan punya RTG atau reach stacker.';
    }
    queued = mine.filter(
      (j) => j.kind === 'discharge' && j.stage === 'quay' && j.craneId === undefined,
    );
    const full = sizesOf(w, queued).filter((size) => !chooseStack(w, size, quay.center));
    if (full.length > 0) return `Container yard impor penuh${fullText(full)}.`;
  } else if (left.some((j) => j.kind === 'load')) {
    // In the yard: held only when none can be fetched (and none is on its way).
    const loads = left.filter((j) => j.kind === 'load');
    const stuck = (j: Job) => {
      const c: Container | undefined = w.containers.get(j.containerId);
      return j.stage === 'waiting' && c?.loc.at === 'yard' && !blockWorks(w, c.loc.blockId);
    };
    if (loads.every(stuck)) {
      return 'Container ekspor ada di container yard yang tidak tersambung jalan atau tanpa RTG atau reach stacker.';
    }
    queued = loads.filter((j) => j.stage === 'waiting' && j.craneId === undefined && !stuck(j));
  } else {
    queued = [];
  }

  const blocker = craneInTheWay(quay, ship, cranes);
  if (blocker) return `HMC terhalang ${blocker.name} yang rusak atau diservis.`;

  // A truck of this ship stands in a block whose yard machines are all down.
  for (const j of mine) {
    const blockId = waitingBlock(w, j);
    if (blockId === null) continue;
    const machines = machinesIn(w, blockId);
    if (machines.length > 0 && machines.every(isDown)) {
      const name = yardShapeOf(w, blockId)?.name ?? 'container yard';
      return `Menunggu alat CY: RTG atau reach stacker di ${name} sedang rusak atau diservis.`;
    }
  }

  // Work ready for an idle crane, but no free truck to carry it.
  const idleCrane = cranes.some((u) => !isDown(u) && takesWork(u) && craneIdle(w, u));
  const truckFree = trucks.some(
    (u) => u.state === 'idle' && u.truckJobs === undefined && takesWork(u),
  );
  if (queued.length > 0 && idleCrane && !truckFree) {
    // Most trucks stand in one block, waiting for its machines: the machines hold the work.
    const waitingIn = new Map<number, number>();
    for (const u of trucks) {
      const first = u.truckJobs?.[0];
      const j = first === undefined ? undefined : w.jobs.find((x) => x.id === first);
      const blockId = j ? waitingBlock(w, j) : null;
      if (blockId !== null) waitingIn.set(blockId, (waitingIn.get(blockId) ?? 0) + 1);
    }
    let busiest: [number, number] | null = null;
    for (const e of waitingIn) if (!busiest || e[1] > busiest[1]) busiest = e;
    if (busiest && busiest[1] * 2 >= trucks.length) {
      const name = yardShapeOf(w, busiest[0])?.name ?? 'container yard';
      return `Menunggu alat CY: truk terminal antre untuk dilayani di ${name}.`;
    }
    return 'Menunggu truk terminal: semua truk sedang bekerja.';
  }

  if (left.length === 0 || left.some((j) => j.kind === 'load') || discharging(w).has(ship.id)) {
    return null;
  }
  // Only containers still to come in through the gate.
  const entry = dealerEntry(w);
  if (typeof entry === 'string') return entry;
  if (blocksFor(w, 'export', entry.gate.center).length === 0) {
    return 'Belum ada container yard ekspor yang tersambung jalan dan punya RTG atau reach stacker.';
  }
  const coming = left.filter((j) => j.kind === 'receive' && j.stage === 'waiting');
  const full = sizesOf(w, coming).filter(
    (size) => !chooseStack(w, size, entry.gate.center, 'export'),
  );
  if (full.length > 0) return `Container yard ekspor penuh${fullText(full)}.`;
  return `Menunggu ${left.length} container ekspor dari truk pemilik barang.`;
}
