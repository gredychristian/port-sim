// Build a Snapshot from World (docs/architecture.md section 5).
import { type Snapshot } from '../shared/protocol';
import { perfMovers } from './perf';
import { shipViews } from './systems/ships';
import { vehicleMovers } from './systems/vehicles';
import type { World } from './world';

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
    events,
  };
}

/** All moving objects: the vehicles, and the perf test trucks (?perf=1). */
function movers(w: World): Float32Array {
  const vehicles = vehicleMovers(w);
  if (!w.perf) return vehicles;
  const perf = perfMovers(w);
  const out = new Float32Array(perf.length + vehicles.length);
  out.set(perf);
  out.set(vehicles, perf.length);
  return out;
}
