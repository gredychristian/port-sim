// The equipment catalog (src/data/equipment.json) for the sim: look up an
// item by id, and which mover kind (Snapshot.movers) draws each kind.
// Also the cargo owners' trucks (EXTERNAL_TRUCK_ID): vehicles that are not
// in the catalog (their size and speed are in rules.json gateTrucks).
import { MoverKind } from '../shared/protocol';
import type { EquipmentData, EquipmentItem, EquipmentKind } from '../shared/types';
import equipmentJson from '../data/equipment.json';

const equipment = equipmentJson as EquipmentData;

/** Vehicle kind of the cargo owners' trucks that come through the gate (not for sale). */
export const EXTERNAL_TRUCK_ID = 'external-truck';

/** Everything that can be bought, in catalog order. */
export const EQUIPMENT: readonly EquipmentItem[] = equipment.items;

const BY_ID: ReadonlyMap<string, EquipmentItem> = new Map(EQUIPMENT.map((i) => [i.id, i]));

export function equipmentItem(id: string): EquipmentItem | undefined {
  return BY_ID.get(id);
}

/** Land equipment drives on the roads; the tugboat sails. */
export function isLandKind(kind: EquipmentKind): boolean {
  return kind !== 'tug';
}

const MOVER_KINDS: Record<EquipmentKind, number> = {
  terminalTruck: MoverKind.truck,
  tug: MoverKind.tug,
  reachStacker: MoverKind.reachStacker,
  hmc: MoverKind.hmc,
  rtg: MoverKind.rtg,
};

/** The MoverKind that draws an item (a truck for an unknown one). */
export function moverKindOf(equipmentId: string): number {
  if (equipmentId === EXTERNAL_TRUCK_ID) return MoverKind.externalTruck;
  const item = BY_ID.get(equipmentId);
  return item ? MOVER_KINDS[item.kind] : MoverKind.truck;
}
