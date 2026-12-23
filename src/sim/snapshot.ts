// Build a Snapshot from World (docs/architecture.md section 5).
import { type FleetView, type Snapshot } from '../shared/protocol';
import { SIM_DT } from '../shared/time';
import { craneView } from './craneWork';
import { yardMachineView, yardModelOf } from './yardWork';
import { equipmentItem } from './equipment';
import { perfMovers } from './perf';
import { contractsView } from './systems/contracts';
import { isCrane } from './systems/cranes';
import { comesByRoad, dealerEntry } from './systems/gate';
import { dueUnits, nextDueAt, seaHeld } from './systems/deliveries';
import { financeView } from './systems/economy';
import { ageDays, serviceCost } from './systems/maintenance';
import { exportStock, ownerTruckMovers, shipWork, truckLoads } from './systems/jobs';
import { licenseRevokeAt } from './systems/reputation';
import { shipViews } from './systems/ships';
import { tugMovers } from './systems/tugs';
import { travelHeld, unitMovers } from './systems/units';
import { vehicleMovers } from './systems/vehicles';
import { weatherView } from './systems/weather';
import { terminalUpgradeViews, unitUpgradeCost } from './upgrades';
import { unitTask } from './unitTask';
import type { World } from './world';

/** Breakdowns and accidents shown on the maintenance screen (the newest). */
export const INCIDENTS_SHOWN = 10;

/**
 * The player's equipment and orders, for the equipment screen, the
 * maintenance screen, and the unit panel.
 */
export function fleetView(w: World): FleetView {
  return {
    units: w.units.map((u) => ({
      id: u.id,
      equipmentId: u.equipmentId,
      kind: u.kind,
      name: u.name,
      state: u.state,
      post: u.post ? { ...u.post } : null,
      conditionPct: Math.round(u.condition * 100),
      hoursUsed: Math.floor(u.hoursUsed),
      ageDays: ageDays(u, w.gameTime),
      lifeDays: (equipmentItem(u.equipmentId)?.lifeYears ?? 0) * 365,
      serviceAsked: u.serviceAsked === true,
      serviceUntil: u.serviceUntil ?? null,
      fault: u.fault ?? null,
      serviceCost: serviceCost(u, w.gameTime, u.state === 'broken' ? 'repair' : 'service'),
      speedLevel: u.speedLevel ?? 0,
      upgradeCost: unitUpgradeCost(u),
      travelHeld: travelHeld(w, u),
      task: unitTask(w, u),
    })),
    incidents: w.incidents.slice(-INCIDENTS_SHOWN).reverse(),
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

/**
 * Builds the snapshot and empties the event and change lists, so each is
 * sent once. fraction: the part of a step the loop owes (SimLoop.fraction),
 * for Snapshot.clockTime.
 */
export function buildSnapshot(w: World, fraction = 0): Snapshot {
  const events = w.events;
  const containerChanges = w.containerChanges;
  const structures = w.structuresChanged ? w.structures : null;
  const yardBlocks = w.structuresChanged ? w.yardBlocks : null;
  const pathWarnings = w.pathWarningsChanged ? w.pathWarnings : null;
  const seaWarnings = w.seaWarningsChanged ? w.seaWarnings : null;
  const terrain = w.terrainChanged && w.map ? w.map.terrain : null;
  w.events = [];
  w.containerChanges = [];
  w.structuresChanged = false;
  w.pathWarningsChanged = false;
  w.seaWarningsChanged = false;
  w.terrainChanged = false;
  const finance = w.financeChanged ? financeView(w) : null;
  w.financeChanged = false;
  // The fleet only when it changed: units and orders change rarely.
  const fleet = fleetView(w);
  const fleetKey = JSON.stringify(fleet);
  const fleetChanged = fleetKey !== w.fleetKey;
  w.fleetKey = fleetKey;
  // The contracts the same way: they change a few times a game day.
  const contracts = contractsView(w);
  const contractsKey = JSON.stringify(contracts);
  const contractsChanged = contractsKey !== w.contractsKey;
  w.contractsKey = contractsKey;
  return {
    step: w.step,
    gameTime: w.gameTime,
    clockTime: w.gameTime + fraction * SIM_DT,
    speed: w.speed,
    money: w.money,
    reputation: w.reputation,
    licenseRevokeAt: licenseRevokeAt(w),
    gameOver: w.gameOver,
    weather: weatherView(w),
    terminalUpgrades: terminalUpgradeViews(w),
    exportStock: exportStock(w),
    movers: movers(w),
    cranes: w.units.filter(isCrane).map((u) => craneView(w, u)),
    yardMachines: w.units.filter((u) => yardModelOf(u) !== null).map((u) => yardMachineView(w, u)),
    ships: shipViews(w, shipWork(w)),
    containerChanges,
    structures,
    yardBlocks,
    pathWarnings,
    seaWarnings,
    terrain,
    fleet: fleetChanged ? fleet : null,
    finance,
    contracts: contractsChanged ? contracts : null,
    events,
  };
}

/**
 * All moving objects: the perf test trucks (?perf=1), the vehicles (land
 * units and cargo owners' trucks on the road among them), the land units
 * standing still, the cargo owners' trucks standing still, and the
 * tugboats. Trucks carry the size of their container in `extra`.
 */
function movers(w: World): Float32Array {
  const loads = truckLoads(w);
  const parts = [
    w.perf ? perfMovers(w) : null,
    vehicleMovers(w, loads),
    unitMovers(w, loads),
    ownerTruckMovers(w, loads),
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
