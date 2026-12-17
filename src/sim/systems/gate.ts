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
// it in the gate. On a map without city roads, units appear right in the
// gate. With no usable gate the units wait at the dealer (OrderView.held).
//
// A cargo owner's truck comes the same way, one per step at most, when its
// pickup job is due (startAt) and no unit came in this step. It is a
// vehicle only (EXTERNAL_TRUCK_ID), not a unit; the job drives it on.
//
// Runs after the vehicles drive (docs/architecture.md section 6).
import { mapHasCityRoads, reachable, targetNode } from '../../shared/roadGraph';
import type { EquipmentOrder, GateShape, RulesData, Structure, Unit } from '../../shared/types';
import rulesJson from '../../data/rules.json';
import { EXTERNAL_TRUCK_ID, equipmentItem } from '../equipment';
import { goodGates } from '../nav/roadGraph';
import type { World } from '../world';
import { dueUnits } from './deliveries';
import { spawnVehicle } from './vehicles';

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

/** True for an order delivered by road, through a gate. */
export function comesByRoad(order: EquipmentOrder): boolean {
  return equipmentItem(order.equipmentId)?.delivery.by === 'road';
}

function newUnit(id: number, order: EquipmentOrder, at: Unit['pos'], heading: number): Unit {
  return {
    id,
    equipmentId: order.equipmentId,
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
    unit = newUnit(w.nextId++, order, entry.gate.center, entry.gate.rotation);
  } else {
    const v = spawnVehicle(w, order.equipmentId, entry.start, entry.goal);
    if (!v) return; // no room on the road yet
    unit = newUnit(v.id, order, v.pos, v.heading);
  }
  w.units.push(unit); // the newest id: units stay in id order
  order.sent++;
}

/** The cargo owner's truck of the first pickup that is due comes in from the city. */
function ownerTruck(w: World): void {
  const job = w.jobs.find(
    (j) => j.stage === 'waiting' && j.startAt !== undefined && j.startAt <= w.gameTime,
  );
  if (!job) return;
  const entry = dealerEntry(w);
  if (typeof entry === 'string') return;
  if (entry.start === null) {
    // It appears right in the gate.
    job.truckId = w.nextId++;
    job.truckPos = { ...entry.gate.center };
    job.truckHeading = entry.gate.rotation;
    job.passedGate = true;
  } else {
    const v = spawnVehicle(w, EXTERNAL_TRUCK_ID, entry.start, entry.goal);
    if (!v) return; // no room on the road yet
    job.truckId = v.id;
    job.truckPos = { ...v.pos };
    job.truckHeading = v.heading;
  }
  job.stage = 'toBlock';
}
