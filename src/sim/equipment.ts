// The equipment catalog (src/data/equipment.json) for the sim: look up an
// item by id, and which mover kind (Snapshot.movers) draws each kind.
import { MoverKind } from '../shared/protocol';
import type { EquipmentData, EquipmentItem, EquipmentKind } from '../shared/types';
import equipmentJson from '../data/equipment.json';

const equipment = equipmentJson as EquipmentData;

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
  const item = BY_ID.get(equipmentId);
  return item ? MOVER_KINDS[item.kind] : MoverKind.truck;
}
