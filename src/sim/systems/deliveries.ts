// System: bought equipment on its way (GDD 3.5.4, docs/architecture.md
// section 8, Task 17).
//
// buyEquipment pays for the units at once and makes an order (saved). The
// units come in batches of equipment.json delivery.batch: batch k (0 =
// first) is due delivery.leadDays after the order, plus k x rules.json
// deliveries.batchGapH. A due batch comes its own way (delivery.by):
// - road: through a gate, one unit at a time (systems/gate.ts);
// - sea: a carrier (ships.json carrier) with the batch on board appears at
//   the map edge and sails to the anchorage. It needs no tugboat and has
//   no wait limit: as soon as a quay has a free stretch for it
//   (chooseBerth, as for a tugboat dispatch), it sails in on its own and
//   berths. A carrier brings up to delivery.batch units (6 RTGs, 4 HMCs);
//   a smaller order comes all the same. Every deliveries.unloadPerUnitH
//   (ShipCargo.nextAt) one unit is put on the quay (idle, not posted yet),
//   parked off the truck and HMC lanes, clear of the other units
//   (sim/quayParking.ts). With no room on the quay it waits on board, and
//   the ship panel says why (cargoHeld); it comes off once there is room.
//   Empty, it pulls off sideways and sails out (systems/ships.ts once it is
//   clear of the quay);
// - self: a tugboat sails in from the map edge to its base (systems/tugs.ts).
// An order is done, and goes, when all its units are on their way.
//
// Runs last of these systems (docs/architecture.md section 6). No random
// numbers here.
import { equipmentPrice } from '../../shared/prices';
import type { CommandResult } from '../../shared/protocol';
import { SECONDS_PER_DAY, SECONDS_PER_HOUR } from '../../shared/time';
import type {
  EquipmentItem,
  EquipmentOrder,
  RulesData,
  Ship,
  Unit,
  Vec2,
} from '../../shared/types';
import { formatMoney, knotsToMs } from '../../shared/units';
import rulesJson from '../../data/rules.json';
import { equipmentItem } from '../equipment';
import { newUnitName } from '../naming';
import { PRICES } from '../prices';
import type { World } from '../world';
import { pay, spendable } from './economy';
import { CARRIER_CLASS, NO_SEA, routeOut, spawnShip } from './ships';
import { chooseBerth, quayFrame, quayOf, sailLeg, sendTug, towInRoute } from './tugs';
import { seaOf } from '../sea';
import { towsStopped } from './weather';
import { quayParkSpot } from '../quayParking';
import { alongOf } from '../rail';

const rules: RulesData = rulesJson;

const BATCH_GAP_S = rules.deliveries.batchGapH * SECONDS_PER_HOUR;
/** Game seconds to unload one unit from a carrier. */
export const UNLOAD_S = rules.deliveries.unloadPerUnitH * SECONDS_PER_HOUR;

const add = (p: Vec2, d: Vec2, k: number): Vec2 => ({ x: p.x + d.x * k, z: p.z + d.z * k });

/** gameTime the next unit may come off a berthed carrier (an old save: from its berthing). */
export function nextUnloadAt(ship: Ship): number | null {
  const cargo = ship.cargo;
  if (!cargo || ship.state !== 'berthed' || cargo.count === 0) return null;
  return cargo.nextAt ?? (ship.berthedSince ?? 0) + (cargo.unloaded + 1) * UNLOAD_S;
}

/** Lead time of an item, whole game seconds. */
export function leadS(item: EquipmentItem): number {
  return Math.round(item.delivery.leadDays * SECONDS_PER_DAY);
}

/** gameTime batch k (0 = first) of an order is due. */
export function batchDueAt(order: EquipmentOrder, item: EquipmentItem, k: number): number {
  return order.orderedAt + leadS(item) + k * BATCH_GAP_S;
}

/** gameTime the batch of the next unit still to send is due. */
export function nextDueAt(order: EquipmentOrder, item: EquipmentItem): number {
  return batchDueAt(order, item, Math.floor(order.sent / item.delivery.batch));
}

/** Units of an order whose batch is due by now (sent or not). */
export function dueUnits(w: World, order: EquipmentOrder): number {
  const item = equipmentItem(order.equipmentId);
  if (!item) return 0;
  const batch = item.delivery.batch;
  let n = 0;
  for (let k = 0; k * batch < order.count; k++) {
    if (w.gameTime < batchDueAt(order, item, k)) break;
    n += Math.min(batch, order.count - k * batch);
  }
  return n;
}

/** Why units by sea (carrier or tugboat) cannot come on this map; null = they can. */
export function seaHeld(w: World): string | null {
  const sea = seaOf(w);
  return sea?.entry && sea.anchorage && sea.tugBase ? null : NO_SEA;
}

/** buyEquipment: pays and orders count units. The answer's id is the order. */
export function buyEquipment(w: World, equipmentId: string, count: number): CommandResult {
  const item = equipmentItem(equipmentId);
  if (!item) return { ok: false, reason: `Alat "${equipmentId}" tidak dikenal.` };
  const max = rules.deliveries.maxPerOrder;
  if (!Number.isInteger(count) || count < 1 || count > max) {
    return { ok: false, reason: `Jumlah harus 1 sampai ${max} unit.` };
  }
  const cost = equipmentPrice(PRICES, equipmentId).price * count;
  if (cost > spendable(w)) {
    return {
      ok: false,
      reason: `Uang tidak cukup: butuh ${formatMoney(cost)}, ada ${formatMoney(w.money)}.`,
    };
  }
  pay(w, 'equipment', cost);
  const order: EquipmentOrder = {
    id: w.nextId++,
    equipmentId,
    count,
    orderedAt: w.gameTime,
    sent: 0,
  };
  w.orders.push(order);
  return { ok: true, id: order.id };
}

// ---- Carriers ----

/** A carrier with a batch on board, sailing in from the map edge. */
function sendCarrier(w: World, item: EquipmentItem, count: number, boughtAt: number): boolean {
  const ship = spawnShip(w, {
    classId: CARRIER_CLASS.id,
    lineId: '',
    contractId: 0,
  });
  if (typeof ship === 'string') return false;
  ship.cargo = { equipmentId: item.id, count, unloaded: 0, boughtAt };
  return true;
}

/** A carrier waiting at anchor takes a free berth, if there is one, and sails in. */
function tryBerth(w: World, ship: Ship): void {
  const berth = chooseBerth(w, ship);
  if (typeof berth === 'string' || !w.map) return;
  ship.berthId = berth.quayId;
  ship.berthAtM = berth.atM;
  ship.route = towInRoute(w, quayOf(w, berth.quayId)!, berth.atM, CARRIER_CLASS, ship.pos);
  ship.state = 'towing'; // under its own power: moved here, not by a tugboat
  delete ship.anchoredSince;
  delete ship.anchorSpot; // the spot is free for the next ship
}

/** The next unit on board, not in the world yet (its name and id are given when it comes off). */
function nextUnit(ship: Ship): Unit {
  const cargo = ship.cargo!;
  return {
    id: 0,
    equipmentId: cargo.equipmentId,
    kind: equipmentItem(cargo.equipmentId)?.kind ?? 'rtg',
    name: '',
    state: 'idle',
    pos: { ...ship.pos },
    heading: ship.heading,
    condition: 1,
    hoursUsed: 0,
    boughtAt: cargo.boughtAt,
  };
}

/** Where the next unit of a berthed carrier would park on its quay now, or null. */
function parkSpotFor(w: World, ship: Ship) {
  const quay = quayOf(w, ship.berthId);
  if (!quay || !w.map) return null;
  return quayParkSpot(w, quay, nextUnit(ship), alongOf(quay, ship.pos));
}

/**
 * Why the next unit of a berthed carrier, due now, cannot come off (no room
 * on the quay, the ship panel); null when nothing holds it.
 */
export function cargoHeld(w: World, ship: Ship): string | null {
  const due = nextUnloadAt(ship);
  if (due === null || w.gameTime < due || parkSpotFor(w, ship)) return null;
  const name = quayOf(w, ship.berthId)?.name ?? 'dermaga';
  return `Tidak ada tempat parkir di ${name} di luar jalur truk dan HMC. Tugaskan alat yang sudah turun agar dermaga lega.`;
}

/** One unit off the carrier, parked on the quay (sim/quayParking.ts). False when there is no room. */
function unloadOne(w: World, ship: Ship): boolean {
  const cargo = ship.cargo!;
  const spot = parkSpotFor(w, ship);
  if (!spot) return false;
  const unit: Unit = {
    ...nextUnit(ship),
    id: w.nextId++,
    ...newUnitName(w, cargo.equipmentId),
    pos: spot.pos,
    heading: spot.heading,
  };
  w.units.push(unit);
  cargo.count--;
  cargo.unloaded++;
  cargo.nextAt = w.gameTime + UNLOAD_S;
  w.events.push({ type: 'equipmentDelivered', unitId: unit.id });
  return true;
}

/** The empty carrier pulls off sideways, out from the quay front. */
function leaveBerth(w: World, ship: Ship): void {
  const quay = quayOf(w, ship.berthId);
  ship.state = 'departing';
  delete ship.berthedSince;
  ship.route =
    quay && w.map ? [add(ship.pos, quayFrame(quay, w.map).out, rules.ships.approachOffsetM)] : [];
}

function stepCarrier(w: World, ship: Ship, dt: number): void {
  const speed = knotsToMs(CARRIER_CLASS.approachSpeedKn) * dt;
  switch (ship.state) {
    case 'anchored':
      if (!towsStopped(w)) tryBerth(w, ship); // not in a storm (systems/weather.ts)
      break;
    case 'towing':
      // The last leg is sideways onto the quay, like a tugboat pushes a ship.
      sailLeg(ship, speed, ship.route.length === 1);
      if (ship.route.length === 0) {
        ship.state = 'berthed';
        ship.berthedSince = w.gameTime;
        ship.cargo!.nextAt = w.gameTime + UNLOAD_S;
        w.events.push({ type: 'shipBerthed', shipId: ship.id });
      }
      break;
    case 'berthed': {
      const cargo = ship.cargo!;
      const due = nextUnloadAt(ship);
      // Held for room on the quay: looked at again every jobs.retryS (finding a spot is not free).
      const late = due !== null && w.gameTime > due;
      if (due !== null && w.gameTime >= due && (!late || w.gameTime % rules.jobs.retryS === 0)) {
        unloadOne(w, ship);
      }
      if (cargo.count === 0) {
        delete cargo.nextAt;
        leaveBerth(w, ship);
      }
      break;
    }
    case 'departing':
      if (ship.berthId === undefined) break; // clear of the quay: systems/ships.ts sails it out
      sailLeg(ship, speed, true);
      if (ship.route.length === 0) {
        delete ship.berthId;
        delete ship.berthAtM;
        ship.route = routeOut(w, ship);
      }
      break;
    default:
      break; // approaching: systems/ships.ts sails it to the anchorage
  }
}

// ---- Each step ----

/** One step: send the due batches that come by sea, and move the carriers. */
export function deliveries(w: World, dt: number): void {
  let done = false;
  for (const order of w.orders) {
    const item = equipmentItem(order.equipmentId);
    if (item && item.delivery.by !== 'road' && seaHeld(w) === null) {
      while (order.sent < dueUnits(w, order)) {
        const n = Math.min(item.delivery.batch, order.count - order.sent);
        if (item.delivery.by === 'sea') {
          if (!sendCarrier(w, item, n, order.orderedAt)) break;
        } else {
          for (let i = 0; i < n; i++) sendTug(w, item.id, order.orderedAt);
        }
        order.sent += n;
      }
    }
    if (order.sent >= order.count) done = true;
  }
  if (done) w.orders = w.orders.filter((o) => o.sent < o.count);

  for (const ship of w.ships) if (ship.cargo) stepCarrier(w, ship, dt);
}
