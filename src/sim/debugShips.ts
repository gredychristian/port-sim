// Dev tool (docs/architecture.md section 14, Task 15): a feeder that sails
// in to the anchorage without a contract, until contracts bring ships
// (Task 21). Only in dev mode (the devSpawnShip command is refused in a
// production build).
import type { ShippingLinesData, ShipsData } from '../shared/types';
import linesJson from '../data/shipping-lines.json';
import shipsJson from '../data/ships.json';
import { spawnShip } from './systems/ships';
import type { World } from './world';

const lines: ShippingLinesData = linesJson;
const shipsData: ShipsData = shipsJson;

/** The MVP has one ship size (GDD 10.2). */
export const DEBUG_SHIP_CLASS = 'feeder-1700';
/** Most ships in the game at once (the snapshot carries them as plain objects). */
export const MAX_SHIPS = 20;

/** A name no ship in the game has yet; with a number after it when all are taken. */
function freeName(w: World): string {
  const used = new Set(w.ships.map((s) => s.name));
  const free = shipsData.names.filter((n) => !used.has(n));
  if (free.length > 0) return free[w.rng.int(0, free.length)]!;
  const base = shipsData.names[w.rng.int(0, shipsData.names.length)]!;
  let n = 2;
  while (used.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

/** devSpawnShip: one feeder of a random line. Returns its id, or why not. */
export function addDebugShip(w: World): number | string {
  if (w.ships.length >= MAX_SHIPS) return `Paling banyak ${MAX_SHIPS} kapal sekaligus.`;
  const line = lines.lines[w.rng.int(0, lines.lines.length)]!;
  const ship = spawnShip(w, {
    classId: DEBUG_SHIP_CLASS,
    lineId: line.id,
    name: freeName(w),
    contractId: 0,
  });
  return typeof ship === 'string' ? ship : ship.id;
}
