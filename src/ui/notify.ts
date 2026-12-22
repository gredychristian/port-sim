// Short corner notifications (GDD 7.3.4.2): one text for each SimEvent.
//
// noticeOf() is pure, so it is tested without React. The store (store.ts)
// calls it for the events of every snapshot and keeps the last few
// notices; hud/Notifications.tsx shows them. Three events have no notice:
// craneMove (every crane lift, sound only), terrainChanged (the ground
// under new structures was flattened: nothing to tell), and gameOver (it
// has its own full screen, panels/GameOverScreen.tsx).
import { KIND_LABEL } from '../shared/naming';
import { formatDuration } from '../shared/time';
import type { ShipView, SimEvent, UnitView } from '../shared/protocol';
import type { ContractOffer, ShipClass, ShippingLine, Structure } from '../shared/types';
import { WEATHER_LABEL } from './weather';

/** How the notice looks: gray (info), amber (warning), or red (danger). */
export type NoticeTone = 'info' | 'warning' | 'danger';

/**
 * What clicking the notice does: select an object (and center the camera on
 * it with focus), or open a screen.
 */
export type NoticeAction =
  { select: number; focus?: boolean } | { open: 'contracts' | 'maintenance' };

export interface Notice {
  tone: NoticeTone;
  title: string;
  text?: string;
  action?: NoticeAction;
}

/** A notice on screen. */
export interface ShownNotice extends Notice {
  id: number;
  count: number; // the same notice again while shown counts up instead of adding a line
}

/** At most this many notices are shown; the oldest go first. */
export const MAX_NOTICES = 4;

/** Adds notices to the list: a repeat of one shown counts up and moves last, the oldest go past MAX_NOTICES. */
export function addNotices(
  list: readonly ShownNotice[],
  added: readonly Notice[],
  newId: () => number,
): ShownNotice[] {
  const out = [...list];
  for (const n of added) {
    const same = out.findIndex((o) => o.title === n.title && o.text === n.text);
    const count = same >= 0 ? out.splice(same, 1)[0]!.count + 1 : 1;
    out.push({ ...n, id: newId(), count });
  }
  return out.slice(-MAX_NOTICES);
}

/** The names a notice needs, from the snapshot and the store. */
export interface NoticeLookup {
  ships: readonly ShipView[];
  units: readonly UnitView[];
  offers: readonly ContractOffer[];
  structures: readonly Structure[];
  shipClasses: readonly ShipClass[];
  lines: readonly ShippingLine[];
}

/** Events that never give a notice, and why (see the file comment). */
export const SILENT_NOTICE: ReadonlySet<SimEvent['type']> = new Set<SimEvent['type']>([
  'craneMove',
  'terrainChanged',
  'gameOver',
]);

function shipName(id: number, look: NoticeLookup): string {
  return look.ships.find((s) => s.id === id)?.name ?? `Kapal #${id}`;
}

function unitName(id: number, look: NoticeLookup): string {
  return look.units.find((u) => u.id === id)?.name ?? `Alat #${id}`;
}

/** A structure's name, or its kind in words when it is gone. */
function structureName(id: number, look: NoticeLookup, kind: string): string {
  return look.structures.find((s) => s.id === id)?.name ?? kind;
}

/** The notice of one event, or null for events without one. */
export function noticeOf(e: SimEvent, look: NoticeLookup): Notice | null {
  switch (e.type) {
    case 'shipArrivedAnchorage': {
      const ship = look.ships.find((s) => s.id === e.shipId);
      return {
        tone: 'info',
        title: `${shipName(e.shipId, look)} tiba di anchorage`,
        text: ship?.cargo ? 'Membawa alat pesanan.' : 'Tugboat menjemput begitu ada yang bebas.',
        action: { select: e.shipId },
      };
    }
    case 'shipWaitWarning': {
      const ship = look.ships.find((s) => s.id === e.shipId);
      const why = ship?.workHeld ? ` ${ship.workHeld}` : '';
      return e.kind === 'sla'
        ? {
            tone: 'warning',
            title: `${shipName(e.shipId, look)} hampir kena denda`,
            text: `Sudah lama menunggu di anchorage. Denda keterlambatan mulai dalam ${formatDuration(e.inS)}.${why}`,
            action: { select: e.shipId },
          }
        : {
            tone: 'danger',
            title: `${shipName(e.shipId, look)} hampir pergi`,
            text: `Kapal pergi ke pelabuhan lain dalam ${formatDuration(e.inS)} bila belum dijemput tugboat.${why}`,
            action: { select: e.shipId },
          };
    }
    case 'shipLeftAngry':
      return {
        tone: 'danger',
        title: `${shipName(e.shipId, look)} pergi ke pelabuhan lain`,
        text: 'Terlalu lama menunggu di anchorage. Reputasi turun.',
        action: { select: e.shipId },
      };
    case 'shipBerthed':
      return {
        tone: 'info',
        title: `${shipName(e.shipId, look)} sandar di dermaga`,
        action: { select: e.shipId },
      };
    case 'equipmentDelivered':
      return {
        tone: 'info',
        title: `${unitName(e.unitId, look)} sudah tiba`,
        text: 'Siap ditugaskan. Klik untuk melihatnya.',
        action: { select: e.unitId, focus: true },
      };
    case 'breakdown':
      return {
        tone: 'danger',
        title: `${unitName(e.unitId, look)} rusak`,
        text: 'Perlu perbaikan.',
        action: { select: e.unitId },
      };
    case 'accident':
      return {
        tone: 'danger',
        title: `Kecelakaan: ${unitName(e.unitId, look)}`,
        text: 'Alat berhenti sampai diperbaiki. Reputasi turun.',
        action: { select: e.unitId },
      };
    case 'contractOffer': {
      const offer = look.offers.find((o) => o.id === e.offerId);
      const line = offer && (look.lines.find((l) => l.id === offer.lineId)?.name ?? offer.lineId);
      const shipClass = offer && look.shipClasses.find((c) => c.id === offer.classId);
      return {
        tone: 'info',
        title: 'Tawaran kontrak baru',
        text: offer ? `${line}: kapal ${shipClass?.name ?? offer.classId}` : undefined,
        action: { open: 'contracts' },
      };
    }
    case 'reputationWarning':
      return {
        tone: 'danger',
        title: `Reputasi rendah: ${Math.round(e.value)}`,
        text:
          e.monthsLow === 0
            ? 'Penuhi SLA kontrak dan rawat alat untuk menaikkannya.'
            : `Sudah ${e.monthsLow} bulan di bawah batas.`,
      };
    case 'weatherChanged':
      return { tone: 'info', title: `Cuaca: ${WEATHER_LABEL[e.state]}` };
    case 'weatherWarning':
      return {
        tone: 'warning',
        title: `Peringatan cuaca: ${WEATHER_LABEL[e.state].toLowerCase()}`,
        text: `Angin ${e.windMs} m/s. HMC akan berhenti.`,
      };
    case 'pathInvalid':
      return {
        tone: 'warning',
        title: `${structureName(e.targetId, look, 'Bangunan')} belum tersambung jalan`,
        text: 'Truk belum bisa ke sana.',
        action: { select: e.targetId },
      };
    case 'berthUnreachable':
      return {
        tone: 'warning',
        title: `${structureName(e.quayId, look, KIND_LABEL.quay)} tidak bisa dicapai kapal`,
        text: 'Jalur air dari laut lepas tertutup daratan atau terlalu sempit.',
        action: { select: e.quayId },
      };
    case 'craneMove':
    case 'terrainChanged':
    case 'gameOver':
      return null;
  }
}
