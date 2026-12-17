// Dev tools (docs/architecture.md section 14, Tasks 15 and 16): a feeder
// that sails in to the anchorage without a contract, until contracts bring
// ships (Task 21), and free tugboats, until buying arrives (Task 17). Only
// in dev mode (devSpawnShip and devAddTug are refused in a production build).
// The feeder brings rules.json imports.debugShipTeu of import containers (Task 18),
// and is booked with exports.debugShipTeu of export containers, whose trucks
// come in within exports.debugArriveH from now (Task 19).
import type { RulesData, ShippingLinesData, ShipsData } from '../shared/types';
import linesJson from '../data/shipping-lines.json';
import rulesJson from '../data/rules.json';
import shipsJson from '../data/ships.json';
import { bookExports, loadImports, windowFromNow } from './cargo';
import { spawnShip } from './systems/ships';
import { addTug, isTug } from './systems/tugs';
import type { World } from './world';

const lines: ShippingLinesData = linesJson;
const shipsData: ShipsData = shipsJson;
const rules: RulesData = rulesJson;

/** The MVP has one ship size (GDD 10.2). */
export const DEBUG_SHIP_CLASS = 'feeder-1700';
/** Most ships in the game at once (the snapshot carries them as plain objects). */
export const MAX_SHIPS = 20;
/** Most free tugboats from the dev tool. */
export const MAX_DEBUG_TUGS = 10;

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

/** devSpawnShip: one feeder of a random line, with import and export containers. Returns its id, or why not. */
export function addDebugShip(w: World): number | string {
  if (w.ships.length >= MAX_SHIPS) return `Paling banyak ${MAX_SHIPS} kapal sekaligus.`;
  const line = lines.lines[w.rng.int(0, lines.lines.length)]!;
  const ship = spawnShip(w, {
    classId: DEBUG_SHIP_CLASS,
    lineId: line.id,
    name: freeName(w),
    contractId: 0,
  });
  if (typeof ship === 'string') return ship;
  loadImports(w, ship, rules.imports.debugShipTeu);
  const [from, until] = windowFromNow(w, rules.exports.debugArriveH);
  bookExports(w, ship, rules.exports.debugShipTeu, from, until);
  return ship.id;
}

/**
 * devAddTug: a free tugboat, idle at the base (Task 16: for now the first
 * tugboats come free through the dev tool; buying is Task 17). Returns its
 * id, or why not.
 */
export function addDebugTug(w: World): number | string {
  if (w.units.filter(isTug).length >= MAX_DEBUG_TUGS) {
    return `Paling banyak ${MAX_DEBUG_TUGS} tugboat gratis.`;
  }
  const tug = addTug(w);
  return typeof tug === 'string' ? tug : tug.id;
}
