// Build a Snapshot from World (docs/architecture.md section 5).
import { type Snapshot } from '../shared/protocol';
import type { World } from './world';

/** Builds the snapshot and empties the event list, so each event is sent once. */
export function buildSnapshot(w: World): Snapshot {
  const events = w.events;
  w.events = [];
  return {
    step: w.step,
    gameTime: w.gameTime,
    speed: w.speed,
    money: w.money,
    reputation: w.reputation,
    movers: new Float32Array(0), // no moving objects yet (Task 6)
    ships: [],
    containerChanges: [],
    events,
  };
}
