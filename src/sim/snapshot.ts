// Build a Snapshot from World (docs/architecture.md section 5).
import { type Snapshot } from '../shared/protocol';
import { perfMovers } from './perf';
import { shipViews } from './systems/ships';
import { tugMovers } from './systems/tugs';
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

/** All moving objects: the perf test trucks (?perf=1), the vehicles, and the tugboats. */
function movers(w: World): Float32Array {
  const parts = [w.perf ? perfMovers(w) : null, vehicleMovers(w), tugMovers(w)].filter(
    (p): p is Float32Array => p !== null && p.length > 0,
  );
  if (parts.length === 1) return parts[0]!;
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
