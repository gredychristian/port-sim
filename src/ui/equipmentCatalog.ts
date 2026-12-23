// The equipment catalog of the equipment screen (GDD 3.5): its groups and
// the numbers of an item, in words. No store here, so it is tested in Node.
import type { EquipmentItem, EquipmentKind } from '../shared/types';

/**
 * The groups of the equipment catalog (GDD 3.5), in the order the screen
 * shows them: what each group does, and the kinds in it. Every kind is in
 * exactly one group (equipment.test.ts).
 */
export const EQUIPMENT_GROUPS: readonly {
  label: string;
  note: string;
  kinds: readonly EquipmentKind[];
}[] = [
  { label: 'Quay Cranes', note: 'Bongkar muat kapal di dermaga.', kinds: ['hmc'] },
  {
    label: 'Yard Equipment',
    note: 'Menyusun dan mengambil container di container yard.',
    kinds: ['rtg', 'reachStacker'],
  },
  {
    label: 'Internal Vehicles',
    note: 'Membawa container antara dermaga dan container yard.',
    kinds: ['terminalTruck'],
  },
  {
    label: 'Tug Services',
    note: 'Menjemput kapal dari anchorage ke dermaga secara otomatis.',
    kinds: ['tug'],
  },
];

/**
 * The main numbers of an item, one row each: label and value. The moves
 * per hour are the ones in the game: the catalog's x handlingFactor
 * (rules.json jobs.handlingSpeedFactor, GDD 3.5.2.1), rounded.
 */
export function specRows(item: EquipmentItem, handlingFactor = 1): [string, string][] {
  const s = item.specs;
  const num = (n: number) => n.toLocaleString('id-ID');
  const rows: [string, string][] = [];
  if (s.movesPerHour) {
    rows.push(['Kecepatan kerja', `${num(Math.round(s.movesPerHour * handlingFactor))} moves/jam`]);
  }
  if (s.outreachM) rows.push(['Jangkauan', `${num(s.outreachM)} m`]);
  if (s.maxLiftT) rows.push(['Daya angkat', `${num(s.maxLiftT)} t`]);
  if (s.stackTiers) rows.push(['Tumpukan', `${num(s.stackTiers)} tier`]);
  if (s.spanRows) rows.push(['Bentang', `${num(s.spanRows)} baris + 1 jalur truk`]);
  if (s.teuCapacity) rows.push(['Kapasitas', `${num(s.teuCapacity)} TEU`]);
  if (s.maxSpeedKmh) rows.push(['Kecepatan jalan', `${num(s.maxSpeedKmh)} km/jam`]);
  if (s.speedKn) rows.push(['Kecepatan layar', `${num(s.speedKn)} knot`]);
  if (s.bollardPullT) rows.push(['Bollard pull', `${num(s.bollardPullT)} t`]);
  const f = item.footprint;
  rows.push(['Ukuran', `${num(f.lengthM)} × ${num(f.widthM)} m`]);
  rows.push(['Umur pakai', `${num(item.lifeYears)} tahun`]);
  return rows;
}
