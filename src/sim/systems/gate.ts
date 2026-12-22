// System: the terminal gate (GDD 3.3 and 3.5.4.1). Bought equipment that
// comes by road (equipment.json delivery.by "road") drives in from the
// city, and so do the cargo owners' trucks that pick up import containers
// (Task 18, systems/jobs.ts).
//
// When batches of a road order are due (systems/deliveries.ts), their
// units come one at a time: at most one new vehicle per step, when there
// is room on the road. Each appears at the city entry (a road node that
// touches a city road of the map) nearest to a gate trucks can use, and
// drives to that gate as a unit that is delivering; systems/units.ts parks
// it in the gate. It does not pop up at the entry: it drives along the city
// road there first, rules.json deliveries.roadApproachM in its right-hand
// lane, from the side with the longer stretch of road (cityApproach), so the
// player sees it coming. On a map without city roads, units appear right in the
// gate. With no usable gate the units wait at the dealer (OrderView.held).
//
// A cargo owner's truck comes the same way, one per step at most, when its
// pickup job is due (startAt) and no unit came in this step. It is a
// vehicle only (EXTERNAL_TRUCK_ID), not a unit; the job drives it on.
// A shipper's truck bringing an export container (a receive job, Task 19)
// comes the same way, once a stack in an export block has room for it (the
// stack is kept for it). Finding one costs a search, so receive trucks are
// looked for every RECEIVE_EVERY_S only.
//
// Export slots go by ship order (GDD 4.3): the berthed ships first (the
// earliest tied up first), then the others by their contract's arrival.
// A shipper's truck for a ship is called only while the free slots left in
// the working export blocks, per size, still hold every export container
// of the ships before it that is not in the terminal yet (the lanes of a
// block are either 20 ft or 40 ft, so each size counts alone), and room to
// dig one out of a full stack while those ships still have that size to
// come or to load. So the yard never fills with the next ship's boxes
// while the ship at the quay still waits for its own.
//
// Runs after the vehicles drive (docs/architecture.md section 6).
import { mapHasCityRoads, reachable, targetNode } from '../../shared/roadGraph';
import type {
  ContainerSize,
  GameMap,
  Vec2,
  EquipmentOrder,
  GateShape,
  Job,
  RulesData,
  Structure,
  Unit,
  YardStack,
} from '../../shared/types';
import rulesJson from '../../data/rules.json';
import { moveContainer } from '../cargo';
import { EXTERNAL_TRUCK_ID, equipmentItem } from '../equipment';
import { newUnitName } from '../naming';
import { goodGates } from '../nav/roadGraph';
import type { World } from '../world';
import { dueUnits } from './deliveries';
import { spawnVehicle } from './vehicles';
import { blocksFor, chooseStack, roomIn, topTier } from './yard';

/** Shippers' trucks with export containers are looked for this often (game seconds). */
export const RECEIVE_EVERY_S = 5;

const rules: RulesData = rulesJson;

/** Why units from the dealer wait: no gate trucks can use. */
export const NO_GATE = 'Menunggu gate yang tersambung ke jalan kota.';

/** Where units from the dealer come in: from start (null = right in the gate) to the gate. */
export interface DealerEntry {
  start: number | null;
  goal: number; // the gate's road node
  gate: Structure & GateShape;
}

/**
 * Where units from the dealer come in now: the first usable gate (in build
 * order) that a city entry can reach, from the entry nearest to it. Or why
 * they cannot come.
 */
export function dealerEntry(w: World): DealerEntry | string {
  const g = w.roadGraph;
  const hasCity = mapHasCityRoads(w.map);
  for (const gate of goodGates(w)) {
    const goal = targetNode(g, gate, rules.road.joinToleranceM);
    if (goal === null) continue;
    if (!hasCity) return { start: null, goal, gate };
    const toGate = reachable(g, [goal], 'backward');
    let start: number | null = null;
    let bestDist = Infinity;
    g.nodes.forEach((n, i) => {
      if (!n.entry || !toGate[i]) return;
      const d = Math.hypot(n.pos.x - gate.center.x, n.pos.z - gate.center.z);
      if (d < bestDist) {
        bestDist = d;
        start = i;
      }
    });
    if (start === null) continue;
    // A gate right on a city road: the units appear in it.
    return { start: start === goal ? null : start, goal, gate };
  }
  return NO_GATE;
}

/** A city road closer than this to an entry counts as the one it touches (meters past its half width). */
const APPROACH_REACH_M = 30;

/**
 * The way in along the city road to a city entry at `at`: up to lengthM
 * of the road from the side where it runs on longer, ending at the point
 * of the road nearest the entry, in the right-hand lane (a quarter of the
 * road's width right of its middle). Null when no city road is near.
 */
export function cityApproach(map: GameMap, at: Vec2, lengthM: number): Vec2[] | null {
  let best: { pts: Vec2[]; k: number; f: number; dist: number; width: number } | null = null;
  for (const road of map.roads) {
    const pts = road.points.map(([x, z]) => ({ x, z }));
    for (let k = 0; k + 1 < pts.length; k++) {
      const a = pts[k]!;
      const b = pts[k + 1]!;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len2 = dx * dx + dz * dz;
      const f =
        len2 > 0 ? Math.max(0, Math.min(1, ((at.x - a.x) * dx + (at.z - a.z) * dz) / len2)) : 0;
      const dist = Math.hypot(a.x + dx * f - at.x, a.z + dz * f - at.z);
      if (!best || dist < best.dist) best = { pts, k, f, dist, width: road.width };
    }
  }
  if (!best || best.dist > best.width / 2 + APPROACH_REACH_M) return null;
  const { pts, k, f } = best;
  const a = pts[k]!;
  const b = pts[k + 1]!;
  const near = { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f };
  // From the near point outward, one way or the other, up to lengthM.
  const walk = (step: 1 | -1): { pts: Vec2[]; lengthM: number } => {
    const out: Vec2[] = [near];
    let left = lengthM;
    let prev = near;
    for (let i = step === 1 ? k + 1 : k; i >= 0 && i < pts.length && left > 0; i += step) {
      const p = pts[i]!;
      const d = Math.hypot(p.x - prev.x, p.z - prev.z);
      if (d < 1e-6) continue;
      const take = Math.min(1, left / d);
      out.push({ x: prev.x + (p.x - prev.x) * take, z: prev.z + (p.z - prev.z) * take });
      left -= d * take;
      prev = p;
    }
    return { pts: out, lengthM: lengthM - left };
  };
  const ahead = walk(1);
  const back = walk(-1);
  const path = (back.lengthM > ahead.lengthM ? back : ahead).pts.reverse(); // driving toward near
  if (path.length < 2) return null;
  // Into its right-hand lane: right of the way it drives at each point.
  const off = best.width / 4;
  const dirAt = (i: number): Vec2 => {
    const p = path[Math.max(0, i - 1)]!;
    const q = path[Math.min(path.length - 1, Math.max(1, i))]!;
    const n = Math.hypot(q.x - p.x, q.z - p.z) || 1;
    return { x: (q.x - p.x) / n, z: (q.z - p.z) / n };
  };
  return path.map((p, i) => {
    const d = dirAt(i);
    // Right of a direction (x, z) seen from above is (-z, x).
    return { x: p.x - d.z * off, z: p.z + d.x * off };
  });
}

/** True for an order delivered by road, through a gate. */
export function comesByRoad(order: EquipmentOrder): boolean {
  return equipmentItem(order.equipmentId)?.delivery.by === 'road';
}

function newUnit(
  w: World,
  id: number,
  order: EquipmentOrder,
  at: Unit['pos'],
  heading: number,
): Unit {
  return {
    id,
    equipmentId: order.equipmentId,
    ...newUnitName(w, order.equipmentId),
    state: 'delivering',
    pos: { ...at },
    heading,
    condition: 1,
    hoursUsed: 0,
    boughtAt: order.orderedAt,
  };
}

/** One step of the gate: at most one unit from the dealer, or one cargo owner's truck, comes in. */
export function gate(w: World): void {
  const order = w.orders.find((o) => comesByRoad(o) && o.sent < dueUnits(w, o));
  if (!order) {
    ownerTruck(w);
    return;
  }
  const entry = dealerEntry(w);
  if (typeof entry === 'string') return;
  let unit: Unit;
  if (entry.start === null) {
    unit = newUnit(w, w.nextId++, order, entry.gate.center, entry.gate.rotation);
  } else {
    const approach = w.map
      ? cityApproach(w.map, w.roadGraph.nodes[entry.start]!.pos, rules.deliveries.roadApproachM)
      : null;
    const v = spawnVehicle(
      w,
      order.equipmentId,
      entry.start,
      entry.goal,
      approach ? { approach } : {},
    );
    if (!v) return; // no room on the road yet
    unit = newUnit(w, v.id, order, v.pos, v.heading);
  }
  w.units.push(unit); // the newest id: units stay in id order
  order.sent++;
}

/** Per ship and size: export containers still outside (come) and still in the yard to load (load). */
interface ExportsLeft {
  come: Record<ContainerSize, number>;
  load: Record<ContainerSize, number>;
}

/**
 * The ships with exports still to come in or to load, in the order their
 * export slots go: berthed ones first (by berthedSince), then by contract
 * arrival, then id.
 */
function shipOrder(w: World, ids: Iterable<number>): number[] {
  const key = (id: number): [number, number] => {
    const ship = w.ships.find((s) => s.id === id);
    if (ship?.berthedSince !== undefined && ship.state === 'berthed') return [0, ship.berthedSince];
    const contract = w.contracts.active.find((c) => c.shipId === id);
    return [1, contract?.arriveAt ?? (ship ? 0 : Infinity)];
  };
  return [...ids].sort((a, b) => {
    const [ra, ta] = key(a);
    const [rb, tb] = key(b);
    return ra - rb || ta - tb || a - b;
  });
}

/**
 * Per ship, whether a shipper's truck with an export container of each size
 * may be called now: the free export slots left must still hold the earlier
 * ships' containers that have not come in, and, while an earlier ship still
 * has containers of that size to come or to load, room to dig one out of a full stack
 * (top tier - 1 slots for the rehandles).
 */
function exportAllowed(
  w: World,
  p: { x: number; z: number },
): Map<number, Record<ContainerSize, boolean>> {
  const left = new Map<number, ExportsLeft>();
  for (const job of w.jobs) {
    if (job.shipId === undefined) continue;
    const come = job.kind === 'receive' && job.stage === 'waiting';
    const load = job.kind === 'load' && (job.stage === 'waiting' || job.stage === 'yard');
    if (!come && !load) continue;
    const c = w.containers.get(job.containerId);
    if (!c) continue;
    let n = left.get(job.shipId);
    if (!n) left.set(job.shipId, (n = { come: { 20: 0, 40: 0 }, load: { 20: 0, 40: 0 } }));
    n[come ? 'come' : 'load'][c.size]++;
  }
  const room = { 20: 0, 40: 0 };
  let dig = 0; // slots one rehandle of a full stack needs
  for (const b of blocksFor(w, 'export', p)) {
    room[20] += roomIn(w, b.id, 20);
    room[40] += roomIn(w, b.id, 40);
    dig = Math.max(dig, topTier(w, b.id) - 1);
  }
  const out = new Map<number, Record<ContainerSize, boolean>>();
  const come = { 20: 0, 40: 0 };
  const load = { 20: 0, 40: 0 };
  const allowed = (z: ContainerSize) => room[z] - come[z] - (come[z] + load[z] > 0 ? dig : 0) >= 1;
  for (const id of shipOrder(w, left.keys())) {
    out.set(id, { 20: allowed(20), 40: allowed(40) });
    const n = left.get(id)!;
    for (const z of [20, 40] as const) {
      come[z] += n.come[z];
      load[z] += n.load[z];
    }
  }
  return out;
}

/**
 * The cargo owner's truck of the first pickup or receive job that is due
 * (and, for a receive, has a stack to go to) comes in from the city.
 */
function ownerTruck(w: World): void {
  const receiveNow = w.gameTime % RECEIVE_EVERY_S === 0;
  let entry: DealerEntry | string | null = null;
  const stacks = new Map<ContainerSize, YardStack | null>();
  let allowed: Map<number, Record<ContainerSize, boolean>> | null = null;
  for (const job of w.jobs) {
    if (job.stage !== 'waiting' || job.startAt === undefined || job.startAt > w.gameTime) continue;
    if (job.kind !== 'pickup' && !(job.kind === 'receive' && receiveNow)) continue;
    entry ??= dealerEntry(w);
    if (typeof entry === 'string') return;
    if (job.kind === 'pickup') {
      if (spawnTruck(w, job, entry)) job.stage = 'toBlock';
      return;
    }
    const c = w.containers.get(job.containerId);
    if (!c) continue;
    allowed ??= exportAllowed(w, entry.gate.center);
    if (job.shipId !== undefined && allowed.get(job.shipId)?.[c.size] === false) continue;
    if (!stacks.has(c.size))
      stacks.set(c.size, chooseStack(w, c.size, entry.gate.center, 'export'));
    const to = stacks.get(c.size);
    if (!to) continue; // no room for this size; maybe for the other
    if (!spawnTruck(w, job, entry)) return;
    job.to = to;
    moveContainer(w, c, { at: 'gateTruck', truckId: job.truckId! });
    job.stage = 'toBlock';
    return;
  }
}

/** Puts the job's truck on the road at the city entry (or in the gate). False when there is no room yet. */
function spawnTruck(w: World, job: Job, entry: DealerEntry): boolean {
  if (entry.start === null) {
    // It appears right in the gate.
    job.truckId = w.nextId++;
    job.truckPos = { ...entry.gate.center };
    job.truckHeading = entry.gate.rotation;
    job.passedGate = true;
    return true;
  }
  // It drives on through the gate (systems/jobs.ts driveOwnerTruck).
  const v = spawnVehicle(w, EXTERNAL_TRUCK_ID, entry.start, entry.goal, { through: true });
  if (!v) return false; // no room on the road yet
  job.truckId = v.id;
  job.truckPos = { ...v.pos };
  job.truckHeading = v.heading;
  return true;
}
