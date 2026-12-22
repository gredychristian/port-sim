// Names of the objects in the world (GDD 7.3.6, docs/architecture.md
// "Penamaan objek"). Shared by the sim (default names, the rename check)
// and the UI (the "Jenis" row of the inspector, the rename field).
//
// A default name is the short label of the object's kind and a number
// that counts per kind: "HMC 1", "Truk 3", "Dermaga 1", "Blok Yard 2".
// Ships count per ship class and take its name from ships.json: "Feeder 4".
// Brands are never part of a name (they stay in equipment.json).
import type { EquipmentKind, StructureType } from './types';

/** What an object is: a piece of equipment, a structure, or a ship. */
export type EntityKind = EquipmentKind | StructureType | 'ship';

/** The label of a default name, per kind. Ships use their class name instead. */
export const NAME_LABEL: Record<EquipmentKind | StructureType, string> = {
  hmc: 'HMC',
  rtg: 'RTG',
  reachStacker: 'Reach Stacker',
  terminalTruck: 'Truk',
  tug: 'Tugboat',
  quay: 'Dermaga',
  trestle: 'Trestle',
  yardBlock: 'Blok Yard',
  road: 'Jalan',
  gate: 'Gate',
  truckPool: 'Pool Truk',
  testBox: 'Kotak Uji',
};

/** The kind in words, for the "Jenis" row of the inspector. */
export const KIND_LABEL: Record<EntityKind, string> = {
  hmc: 'Harbour mobile crane',
  rtg: 'Rubber-tyred gantry',
  reachStacker: 'Reach stacker',
  terminalTruck: 'Truk terminal',
  tug: 'Tugboat',
  quay: 'Dermaga',
  trestle: 'Trestle',
  yardBlock: 'Container yard',
  road: 'Jalan',
  gate: 'Gate',
  truckPool: 'Pool truk',
  testBox: 'Kotak uji',
  ship: 'Kapal container', // the carrier of bought equipment: its class name instead
};

/** The longest name a player may give (characters, after trimming). */
export const MAX_NAME_LENGTH = 32;

/**
 * The counter of a ship class's default names (saved in nameCounters).
 * Equipment and structures count on their kind itself.
 */
export function shipNameKey(classId: string): string {
  return `ship:${classId}`;
}

/** A name the player typed: trimmed, or why it cannot be used. Length in Unicode code points. */
export function checkName(raw: string): { ok: true; name: string } | { ok: false; reason: string } {
  const name = raw.trim();
  if (name.length === 0) return { ok: false, reason: 'Nama tidak boleh kosong.' };
  if ([...name].length > MAX_NAME_LENGTH) {
    return { ok: false, reason: `Nama paling panjang ${MAX_NAME_LENGTH} karakter.` };
  }
  return { ok: true, name };
}
