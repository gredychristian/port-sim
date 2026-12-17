// Build a Snapshot from World (docs/architecture.md section 5).
import { type FleetView, type Snapshot } from '../shared/protocol';
import { equipmentItem } from './equipment';
import { perfMovers } from './perf';
import { comesByRoad, dealerEntry } from './systems/gate';
import { dueUnits, nextDueAt, seaHeld } from './systems/deliveries';
import { shipViews } from './systems/ships';
import { tugMovers } from './systems/tugs';
import { unitMovers } from './systems/units';
import { vehicleMovers } from './systems/vehicles';
import type { World } from './world';

/** The player's equipment and orders, for the equipment screen and the unit panel. */
export function fleetView(w: World): FleetView {
  return {
    units: w.units.map((u) => ({
      id: u.id,
      equipmentId: u.equipmentId,
      state: u.state,
      post: u.post ? { ...u.post } : null,
    })),
    orders: w.orders.flatMap((o) => {
      const item = equipmentItem(o.equipmentId);
      if (!item) return [];
      let held: string | null = null;
      if (o.sent < dueUnits(w, o)) {
        if (comesByRoad(o)) {
          const entry = dealerEntry(w);
          held = typeof entry === 'string' ? entry : null;
        } else {
          held = seaHeld(w);
        }
      }
      return [
        {
          id: o.id,
          equipmentId: o.equipmentId,
          count: o.count,
          sent: o.sent,
          nextDueAt: nextDueAt(o, item),
          held,
        },
      ];
    }),
  };
}

/** Builds the snapshot and empties the event and change lists, so each is sent once. */
export function buildSnapshot(w: World): Snapshot {
  const events = w.events;
  const containerChanges = w.containerChanges;
  const structures = w.structuresChanged ? w.structures : null;
  const pathWarnings = w.pathWarningsChanged ? w.pathWarnings : null;
  w.events = [];
  w.containerChanges = [];
  w.structuresChanged = false;
  w.pathWarningsChanged = false;
  // The fleet only when it changed: units and orders change rarely.
  const fleet = fleetView(w);
  const fleetKey = JSON.stringify(fleet);
  const fleetChanged = fleetKey !== w.fleetKey;
  w.fleetKey = fleetKey;
  return {
    step: w.step,
    gameTime: w.gameTime,
    speed: w.speed,
    money: w.money,
    reputation: w.reputation,
    movers: movers(w),
    ships: shipViews(w),
    containerChanges,
    structures,
    pathWarnings,
    fleet: fleetChanged ? fleet : null,
    events,
  };
}

/**
 * All moving objects: the perf test trucks (?perf=1), the vehicles (land
 * units on the road among them), the land units standing still, and the
 * tugboats.
 */
function movers(w: World): Float32Array {
  const parts = [
    w.perf ? perfMovers(w) : null,
    vehicleMovers(w),
    unitMovers(w),
    tugMovers(w),
  ].filter((p): p is Float32Array => p !== null && p.length > 0);
  if (parts.length === 1) return parts[0]!;
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
