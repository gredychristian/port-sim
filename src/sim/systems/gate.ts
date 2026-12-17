// System: the terminal gate (GDD 3.3 and 3.5.4.1). For now: bought
// equipment that comes by road (equipment.json delivery.by "road") drives
// in from the city. The external trucks of the cargo owners come with
// Task 18.
//
// When batches of a road order are due (systems/deliveries.ts), their
// units come one at a time: at most one new vehicle per step, when there
// is room on the road. Each appears at the city entry (a road node that
// touches a city road of the map) nearest to a gate trucks can use, and
// drives to that gate as a unit that is delivering; systems/units.ts parks
// it in the gate. On a map without city roads, units appear right in the
// gate. With no usable gate the units wait at the dealer (OrderView.held).
//
// Runs after the vehicles drive (docs/architecture.md section 6).
import { mapHasCityRoads, reachable, targetNode } from '../../shared/roadGraph';
import type { EquipmentOrder, GateShape, RulesData, Structure, Unit } from '../../shared/types';
import rulesJson from '../../data/rules.json';
import { equipmentItem } from '../equipment';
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

/** One step of the gate: at most one unit from the dealer comes in. */
export function gate(w: World): void {
  const order = w.orders.find((o) => comesByRoad(o) && o.sent < dueUnits(w, o));
  if (!order) return;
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
