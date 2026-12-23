// Port flow check (GDD 7.3.4.3): what stops containers from flowing
// ship -> quay -> yard -> gate and back, read from what the sim already
// sends (structures, path warnings, fleet, ships). No extra state in the
// sim or in the save file. ui/hud/Notifications.tsx shows the list as a
// warning card in the bottom-right corner while there is something to fix.
// Then equipment that arrived but is not posted yet. Below them: berthed ships whose work stalled (ShipView.stalled,
// with what it waits for), and broken equipment until it is repaired.
import type { FleetView, PathWarning, ShipView } from '../shared/protocol';
import type { PathProblemReason } from '../shared/roadGraph';
import type { EquipmentKind, Structure } from '../shared/types';

export interface FlowWarning {
  key: string; // stable, for React
  text: string;
  targetId?: number; // the object to select on a click
  /** held: work that stalls or a broken unit (the terminal is built); none = a missing part. */
  kind?: 'held';
}

/** What the check reads: the same fields the store keeps. */
export interface FlowInput {
  structures: Structure[];
  pathWarnings: PathWarning[];
  fleet: FleetView;
  ships: readonly ShipView[];
}

const PATH_TEXT: Record<PathProblemReason, string> = {
  noRoad: 'Belum ada jalan yang menyentuhnya.',
  noGate: 'Belum tersambung jalan ke gate (pergi dan kembali).',
  noCity: 'Belum tersambung jalan ke jalan kota (masuk dan keluar).',
  noYardIn: 'Belum ada jalan satu arah yang masuk di salah satu ujung (sisi lebar) CY ini.',
  noYardOut: 'Belum ada jalan satu arah yang keluar di ujung seberang (sisi lebar) CY ini.',
};

/** Why trucks cannot use a place, for the player. */
export function pathProblemText(reason: PathProblemReason): string {
  return PATH_TEXT[reason];
}

const YARD_KINDS: EquipmentKind[] = ['rtg', 'reachStacker'];

/**
 * The problems in the terminal's flow, most basic first: missing places,
 * places trucks cannot reach, places without equipment, no trucks. Empty
 * before anything is built (the first steps card guides then).
 */
export function flowWarnings(s: FlowInput): FlowWarning[] {
  if (s.structures.length === 0) return [];
  const out: FlowWarning[] = [];
  const of = (type: Structure['type']) => s.structures.filter((x) => x.type === type);
  const quays = of('quay');
  const yards = s.structures.filter(
    (x): x is Structure & { type: 'yardBlock' } => x.type === 'yardBlock',
  );
  const units = s.fleet.units;

  if (quays.length === 0) {
    out.push({ key: 'noQuay', text: 'Belum ada dermaga: kapal tidak bisa sandar.' });
  }
  if (!yards.some((y) => y.use === 'import')) {
    out.push({
      key: 'noImportYard',
      text: 'Belum ada CY impor: container bongkar tidak punya tempat.',
    });
  }
  if (!yards.some((y) => y.use === 'export')) {
    out.push({
      key: 'noExportYard',
      text: 'Belum ada CY ekspor: container ekspor tidak bisa diterima.',
    });
  }
  if (of('gate').length === 0) {
    out.push({ key: 'noGate', text: 'Belum ada gate: truk pemilik barang tidak bisa masuk.' });
  }
  if (of('road').length === 0) {
    out.push({ key: 'noRoad', text: 'Belum ada jalan: truk tidak bisa ke mana-mana.' });
  }

  const nameOf = new Map(s.structures.map((x) => [x.id, x.name]));
  for (const p of s.pathWarnings) {
    const name = nameOf.get(p.targetId);
    if (name === undefined) continue;
    out.push({
      key: `path-${p.targetId}`,
      text: `${name}: ${pathProblemText(p.reason)}`,
      targetId: p.targetId,
    });
  }

  for (const q of quays) {
    const hmc = units.some(
      (u) => u.kind === 'hmc' && u.post?.at === 'quay' && u.post.quayId === q.id,
    );
    if (!hmc) {
      out.push({
        key: `hmc-${q.id}`,
        text: `${q.name}: belum ada HMC yang ditugaskan.`,
        targetId: q.id,
      });
    }
  }
  for (const y of yards) {
    const machine = units.some(
      (u) => YARD_KINDS.includes(u.kind) && u.post?.at === 'yard' && u.post.blockId === y.id,
    );
    if (!machine) {
      out.push({
        key: `yardUnit-${y.id}`,
        text: `${y.name}: belum ada RTG atau reach stacker yang ditugaskan.`,
        targetId: y.id,
      });
    }
  }
  if (!units.some((u) => u.kind === 'terminalTruck')) {
    out.push({
      key: 'noTruck',
      text: 'Belum ada truk terminal: container tidak bisa dibawa antara dermaga dan CY.',
    });
  }
  // Equipment that arrived but has no post yet (tugboats need none).
  for (const u of units) {
    if (u.post !== null || u.kind === 'tug' || u.state !== 'idle') continue;
    out.push({ key: `unposted-${u.id}`, text: `${u.name} belum ditugaskan.`, targetId: u.id });
  }

  for (const ship of s.ships) {
    if (!ship.stalled) continue;
    out.push({
      key: `stalled-${ship.id}`,
      text: `${ship.name}: ${ship.workHeld ?? 'tidak ada container yang bergerak.'}`,
      targetId: ship.id,
      kind: 'held',
    });
  }
  for (const u of units) {
    const repairing = u.state === 'inService' && u.fault !== null;
    if (u.state !== 'broken' && !repairing) continue;
    out.push({
      key: `broken-${u.id}`,
      text: `${u.name} rusak: ${repairing ? 'sedang diperbaiki.' : 'perlu diperbaiki.'}`,
      targetId: u.id,
      kind: 'held',
    });
  }
  return out;
}
