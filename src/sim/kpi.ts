// Basic KPI of the ship visits (GDD 5.4, Task 19).
//
// While a ship lies at the quay, its tally (Ship.tally, saved) counts the
// containers taken off and put on board, and for each crane its moves and
// the game seconds it had a job for that ship (systems/cranes.ts). When the
// tugboat pulls the ship off the quay (systems/tugs.ts), the visit is
// recorded in world.visits (saved):
// - waiting time: at anchor until a tugboat took it (Ship.waitedS),
// - berth time: from tying up until the tugboat pulled it off,
// - moves per hour per crane: a crane's moves / its working hours.
// No random numbers here.
import { SECONDS_PER_HOUR } from '../shared/time';
import type { CraneTally, Ship } from '../shared/types';
import type { World } from './world';

/** Most visits kept: the oldest are dropped (the save stays small). */
export const MAX_VISITS = 500;

/** A new, empty tally: the ship just berthed (at gameTime now). */
export function startTally(ship: Ship, now: number): void {
  ship.tally = { discharged: 0, loaded: 0, cranes: [], movedAt: now };
}

function craneTally(ship: Ship, unitId: number): CraneTally | undefined {
  if (!ship.tally) return undefined;
  let t = ship.tally.cranes.find((c) => c.unitId === unitId);
  if (!t) {
    t = { unitId, moves: 0, workS: 0 };
    ship.tally.cranes.push(t);
  }
  return t;
}

/** A crane worked dt game seconds for a ship (it has a job for it). */
export function addCraneTime(
  w: World,
  shipId: number | undefined,
  unitId: number,
  dt: number,
): void {
  const ship = w.ships.find((s) => s.id === shipId);
  const t = ship && craneTally(ship, unitId);
  if (t) t.workS += dt;
}

/** A crane took a container off a ship, or put one on board. */
export function countMove(
  w: World,
  shipId: number | undefined,
  unitId: number,
  kind: 'discharge' | 'load',
): void {
  const ship = w.ships.find((s) => s.id === shipId);
  const t = ship && craneTally(ship, unitId);
  if (!ship?.tally || !t) return;
  t.moves++;
  ship.tally.movedAt = w.gameTime;
  if (kind === 'discharge') ship.tally.discharged++;
  else ship.tally.loaded++;
}

/** Moves per hour, or null when no time was spent yet. */
export function movesPerHour(moves: number, seconds: number): number | null {
  return seconds > 0 ? (moves * SECONDS_PER_HOUR) / seconds : null;
}

/** The average moves per hour per crane of a tally: all moves / all crane hours. */
export function craneRate(cranes: readonly CraneTally[]): number | null {
  let moves = 0;
  let workS = 0;
  for (const c of cranes) {
    moves += c.moves;
    workS += c.workS;
  }
  return movesPerHour(moves, workS);
}

/** The tugboat pulls the ship off the quay: its visit is recorded. */
export function closeVisit(w: World, ship: Ship): void {
  const tally = ship.tally ?? { discharged: 0, loaded: 0, cranes: [] };
  w.visits.push({
    shipId: ship.id,
    name: ship.name,
    lineId: ship.lineId,
    contractId: ship.contractId,
    waitedS: ship.waitedS ?? 0,
    berthS: w.gameTime - (ship.berthedSince ?? w.gameTime),
    discharged: tally.discharged,
    loaded: tally.loaded,
    cranes: tally.cranes.map((c) => ({ ...c })),
    leftBerthAt: w.gameTime,
  });
  if (w.visits.length > MAX_VISITS) w.visits.splice(0, w.visits.length - MAX_VISITS);
}
