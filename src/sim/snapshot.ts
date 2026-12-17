// Build a Snapshot from World (docs/architecture.md section 5).
import { type Snapshot } from '../shared/protocol';
import { perfMovers } from './perf';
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
    movers: w.perf ? perfMovers(w) : new Float32Array(0),
    ships: [],
    containerChanges,
    structures,
    pathWarnings,
    events,
  };
}
