// Words for equipment in the UI (GDD 3.5): kinds, how an item is
// delivered, its main numbers, a unit's status, and its post.
import type { UnitView } from '../shared/protocol';
import { SECONDS_PER_DAY, formatDuration } from '../shared/time';
import type { EquipmentItem, EquipmentKind, Structure, UnitPost } from '../shared/types';
import { useGameStore } from './store';

export const KIND_LABEL: Record<EquipmentKind, string> = {
  hmc: 'HMC',
  rtg: 'RTG',
  reachStacker: 'Reach stacker',
  terminalTruck: 'Truk terminal',
  tug: 'Tugboat',
};

/** "Liebhurr LHM 420". */
export function itemName(item: EquipmentItem): string {
  return `${item.brand} ${item.model}`;
}

/** How it comes, and after how long. */
export function deliveryText(item: EquipmentItem): string {
  const lead = formatDuration(item.delivery.leadDays * SECONDS_PER_DAY);
  const unit = item.delivery.batch === 1 ? '1 unit' : `${item.delivery.batch} unit`;
  switch (item.delivery.by) {
    case 'road':
      return `Lewat jalan dan gate, ${unit} per batch, tiba setelah ${lead}`;
    case 'sea':
      return `Kapal angkut (butuh dermaga kosong), ${unit} per kapal, berangkat setelah ${lead}`;
    case 'self':
      return `Berlayar sendiri dari tepi peta, berangkat setelah ${lead}`;
  }
}

/** The main numbers of an item. */
export function specText(item: EquipmentItem): string {
  const s = item.specs;
  const parts: string[] = [];
  if (s.movesPerHour) parts.push(`${s.movesPerHour} moves/jam`);
  if (s.outreachM) parts.push(`jangkauan ${s.outreachM} m`);
  if (s.maxLiftT) parts.push(`angkat ${s.maxLiftT} t`);
  if (s.stackTiers) parts.push(`tumpuk ${s.stackTiers} tier`);
  if (s.spanRows) parts.push(`${s.spanRows} row`);
  if (s.teuCapacity) parts.push(`${s.teuCapacity} TEU`);
  if (s.maxSpeedKmh) parts.push(`${String(s.maxSpeedKmh).replace('.', ',')} km/jam`);
  if (s.speedKn) parts.push(`${s.speedKn} knot`);
  if (s.bollardPullT) parts.push(`tarik ${s.bollardPullT} t`);
  return parts.join(', ');
}

/** What a post points to, in words. */
export function postText(post: UnitPost | null, structures: readonly Structure[]): string {
  if (!post) return 'Belum ditugaskan';
  switch (post.at) {
    case 'pool':
      return 'Pool terminal';
    case 'quay':
      return structures.some((s) => s.id === post.quayId)
        ? `Dermaga #${post.quayId}`
        : 'Dermaga (sudah tidak ada)';
    case 'yard':
      return structures.some((s) => s.id === post.blockId)
        ? `Container yard #${post.blockId}`
        : 'Container yard (sudah tidak ada)';
  }
}

/** A unit's status in words. */
export function unitStatus(u: UnitView, kind: EquipmentKind | undefined): string {
  switch (u.state) {
    case 'delivering':
      return kind === 'tug' ? 'Berlayar ke pangkalan' : 'Dalam pengiriman dari dealer';
    case 'traveling':
      return kind === 'tug' ? 'Kembali ke pangkalan' : 'Menuju tempat tugas';
    case 'working':
      return 'Bekerja';
    case 'idle':
      if (kind === 'tug') return 'Siap di pangkalan';
      return u.post ? 'Siap di tempat tugas' : 'Siap, belum ditugaskan';
    case 'onOrder':
      return 'Dipesan';
    case 'inService':
      return 'Diservis';
    case 'broken':
      return 'Rusak';
  }
}

/** The catalog item of an equipment id, from the store. */
export function useItem(equipmentId: string | undefined): EquipmentItem | undefined {
  return useGameStore((s) => s.equipment.find((i) => i.id === equipmentId));
}
