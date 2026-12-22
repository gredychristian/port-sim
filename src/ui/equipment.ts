// Words for equipment in the UI (GDD 3.5): how an item is delivered, its
// main numbers, a unit's status, and its post. Kinds in words:
// shared/naming.ts KIND_LABEL.
import type { UnitView } from '../shared/protocol';
import { SECONDS_PER_DAY, formatDuration } from '../shared/time';
import type { EquipmentItem, EquipmentKind, Structure, UnitPost } from '../shared/types';
import { useGameStore } from './store';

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

/** What a post points to, in words: the quay's or container yard's name. */
export function postText(post: UnitPost | null, structures: readonly Structure[]): string {
  if (!post) return 'Belum ditugaskan';
  switch (post.at) {
    case 'pool':
      return 'Pool terminal';
    case 'quay':
      return structures.find((s) => s.id === post.quayId)?.name ?? 'Dermaga (sudah tidak ada)';
    case 'yard':
      return (
        structures.find((s) => s.id === post.blockId)?.name ?? 'Container yard (sudah tidak ada)'
      );
  }
}

/** A unit's status in words. */
export function unitStatus(u: UnitView, kind: EquipmentKind | undefined): string {
  switch (u.state) {
    case 'delivering':
      return kind === 'tug' ? 'Berlayar ke pangkalan' : 'Dalam pengiriman dari dealer';
    case 'traveling':
      if (kind === 'tug') return 'Kembali ke pangkalan';
      if (u.travelHeld === 'noRoute') {
        return 'Menuju tempat tugas, tertahan: tidak ada rute jalan dari tempat alat ini.';
      }
      if (u.travelHeld === 'traffic') {
        return 'Menuju tempat tugas, tertahan: menunggu lalu lintas di jalan.';
      }
      return 'Menuju tempat tugas';
    case 'working':
      return 'Bekerja';
    case 'idle':
      if (kind === 'tug') return 'Siap di pangkalan';
      return u.post ? 'Siap di tempat tugas' : 'Siap, belum ditugaskan';
    case 'onOrder':
      return 'Dipesan';
    case 'inService':
      return u.fault ? 'Diperbaiki' : 'Diservis';
    case 'broken':
      return u.fault === 'accident' ? 'Rusak (kecelakaan kerja)' : 'Rusak';
  }
}

/** Condition at or below this (percent) is shown as worn: time for a service. */
export const WORN_PCT = 50;

/** CSS class of a condition: fine, worn, or bad. */
export function conditionClass(pct: number): string {
  if (pct <= 25) return 'condition condition-bad';
  if (pct <= WORN_PCT) return 'condition condition-worn';
  return 'condition';
}

/** The service button's word: a broken unit is repaired, any other serviced. */
export function serviceLabel(u: UnitView): string {
  return u.state === 'broken' ? 'Perbaiki' : 'Servis';
}

/** Why the service button cannot be pressed now, or null when it can. */
export function serviceBlocked(u: UnitView): string | null {
  switch (u.state) {
    case 'onOrder':
    case 'delivering':
      return 'Masih dalam pengiriman';
    case 'inService':
      return u.fault ? 'Sedang diperbaiki' : 'Sedang diservis';
  }
  return u.serviceAsked ? 'Servis dijadwalkan' : null;
}

/** The service or repair of a unit, in words: when it is done, or that it waits. */
export function serviceText(u: UnitView, gameTime: number): string | null {
  if (u.state === 'inService' && u.serviceUntil !== null) {
    return `Selesai dalam ${formatDuration(u.serviceUntil - gameTime)}`;
  }
  if (u.serviceAsked) return 'Servis dimulai saat alat selesai bekerja';
  return null;
}

/** "120 hari dari 3.650": age and life span. */
export function ageText(u: UnitView): string {
  return `${u.ageDays.toLocaleString('id-ID')} dari ${u.lifeDays.toLocaleString('id-ID')} hari`;
}

/** The catalog item of an equipment id, from the store. */
export function useItem(equipmentId: string | undefined): EquipmentItem | undefined {
  return useGameStore((s) => s.equipment.find((i) => i.id === equipmentId));
}
