// Default names and renaming (GDD 7.3.6, docs/architecture.md "Penamaan
// objek").
//
// Every unit, ship, and structure gets a name when it is made: the label
// of its kind and the next number of that kind's counter, "HMC 1",
// "Truk 3", "Dermaga 1"; ships count per class, "Feeder 4". The counters
// (world.nameCounters, saved) only go up, so a number is never used again
// after its object is gone. A contract's ship gets its name when the
// contract is accepted (its id is kept then too), so the contract screen
// shows it before the ship comes.
//
// renameEntity (Command) gives an object a name the player typed: trimmed,
// not empty, at most MAX_NAME_LENGTH characters (shared/naming.ts).
import type { CommandResult } from '../shared/protocol';
import { NAME_LABEL, checkName, shipNameKey } from '../shared/naming';
import type { EquipmentKind, ShipClass, ShipsData, StructureType } from '../shared/types';
import shipsJson from '../data/ships.json';
import { equipmentItem } from './equipment';
import type { World } from './world';

const shipsData: ShipsData = shipsJson;
const SHIP_CLASSES = new Map<string, ShipClass>(
  [...shipsData.classes, shipsData.carrier].map((c) => [c.id, c]),
);

/** The next number of a counter, counted up. */
function nextNumber(counters: Record<string, number>, key: string): number {
  const n = (counters[key] ?? 0) + 1;
  counters[key] = n;
  return n;
}

/** The label of a ship class's default names: its name in ships.json, or its id when unknown. */
function shipLabel(classId: string): string {
  return SHIP_CLASSES.get(classId)?.name ?? classId;
}

/** The next default name of a piece of equipment or a structure: "HMC 2", "Dermaga 1". */
export function defaultName(
  counters: Record<string, number>,
  kind: EquipmentKind | StructureType,
): string {
  return `${NAME_LABEL[kind]} ${nextNumber(counters, kind)}`;
}

/** The next default name of a ship of this class: "Feeder 4". */
export function defaultShipName(counters: Record<string, number>, classId: string): string {
  return `${shipLabel(classId)} ${nextNumber(counters, shipNameKey(classId))}`;
}

/** The kind and the next default name of a new unit of this catalog item. */
export function newUnitName(w: World, equipmentId: string): { kind: EquipmentKind; name: string } {
  const kind = equipmentItem(equipmentId)?.kind;
  if (!kind) throw new Error(`Alat "${equipmentId}" tidak ada di equipment.json.`);
  return { kind, name: defaultName(w.nameCounters, kind) };
}

/** renameEntity: a unit, ship, or structure gets the name the player typed. */
export function renameEntity(w: World, id: number, raw: string): CommandResult {
  const checked = checkName(raw);
  if (!checked.ok) return checked;
  const { name } = checked;
  const unit = w.units.find((u) => u.id === id);
  if (unit) {
    unit.name = name; // the fleet goes out again in the next snapshot: it changed
    return { ok: true, id };
  }
  const ship = w.ships.find((s) => s.id === id);
  if (ship) {
    ship.name = name; // every snapshot has all ships
    for (const c of w.contracts.active) if (c.shipId === id) c.shipName = name;
    return { ok: true, id };
  }
  const index = w.structures.findIndex((s) => s.id === id);
  if (index >= 0) {
    w.structures[index] = { ...w.structures[index]!, name };
    w.structuresChanged = true;
    return { ok: true, id };
  }
  return { ok: false, reason: 'Objek ini sudah tidak ada.' };
}
