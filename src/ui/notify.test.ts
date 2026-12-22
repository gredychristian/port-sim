import { describe, expect, it } from 'vitest';
import type { ShipView, SimEvent, UnitView } from '../shared/protocol';
import type { Structure } from '../shared/types';
import { MAX_NOTICES, SILENT_NOTICE, addNotices, noticeOf, type NoticeLookup } from './notify';

const look: NoticeLookup = {
  ships: [{ id: 5, name: 'Meratus Jaya' } as ShipView],
  units: [{ id: 9, equipmentId: 'hmc-a', name: 'HMC 1' } as UnitView],
  offers: [],
  structures: [{ id: 12, type: 'quay', name: 'Dermaga Utara' } as Structure],
  shipClasses: [],
  lines: [],
};

/** One example of every SimEvent type (the Record makes TypeScript ask for new ones). */
const EXAMPLES: { [K in SimEvent['type']]: Extract<SimEvent, { type: K }> } = {
  shipArrivedAnchorage: { type: 'shipArrivedAnchorage', shipId: 5 },
  shipLeftAngry: { type: 'shipLeftAngry', shipId: 5 },
  shipWaitWarning: { type: 'shipWaitWarning', shipId: 5, kind: 'sla', inS: 7200 },
  shipBerthed: { type: 'shipBerthed', shipId: 5 },
  equipmentDelivered: { type: 'equipmentDelivered', unitId: 9 },
  breakdown: { type: 'breakdown', unitId: 9 },
  accident: { type: 'accident', unitId: 9 },
  contractOffer: { type: 'contractOffer', offerId: 1 },
  reputationWarning: { type: 'reputationWarning', value: 38.4, monthsLow: 0 },
  weatherChanged: { type: 'weatherChanged', state: 'rain' },
  weatherWarning: { type: 'weatherWarning', state: 'storm', windMs: 22, at: 100 },
  pathInvalid: { type: 'pathInvalid', targetId: 12, at: { x: 0, z: 0 } },
  craneMove: { type: 'craneMove', unitId: 9 },
  terrainChanged: { type: 'terrainChanged', area: { minX: 0, minZ: -100, maxX: 100, maxZ: 0 } },
  berthUnreachable: { type: 'berthUnreachable', quayId: 12 },
  gameOver: { type: 'gameOver', reason: 'bankrupt' },
};

describe('noticeOf', () => {
  it('gives every event a notice, except the silent ones', () => {
    for (const e of Object.values(EXAMPLES)) {
      const notice = noticeOf(e, look);
      if (SILENT_NOTICE.has(e.type)) expect(notice).toBeNull();
      else expect(notice?.title.length).toBeGreaterThan(0);
    }
  });

  it('warns about a quay ships cannot reach and selects it on click', () => {
    expect(noticeOf(EXAMPLES.berthUnreachable, look)).toMatchObject({
      tone: 'warning',
      action: { select: 12 },
    });
    expect(noticeOf(EXAMPLES.terrainChanged, look)).toBeNull();
  });

  it('names the ship, the unit, and the structure (their own names), and selects them on click', () => {
    expect(noticeOf(EXAMPLES.shipArrivedAnchorage, look)).toMatchObject({
      title: 'Meratus Jaya tiba di anchorage',
      action: { select: 5 },
    });
    expect(noticeOf(EXAMPLES.breakdown, look)).toMatchObject({
      tone: 'danger',
      title: 'HMC 1 rusak',
      action: { select: 9 },
    });
    expect(noticeOf(EXAMPLES.pathInvalid, look)?.title).toBe(
      'Dermaga Utara belum tersambung jalan',
    );
    expect(noticeOf(EXAMPLES.berthUnreachable, look)?.title).toBe(
      'Dermaga Utara tidak bisa dicapai kapal',
    );
  });

  it('falls back to the id when the name is not known yet', () => {
    const empty: NoticeLookup = { ...look, ships: [], units: [] };
    expect(noticeOf(EXAMPLES.shipBerthed, empty)?.title).toBe('Kapal #5 sandar di dermaga');
    expect(noticeOf(EXAMPLES.accident, empty)?.title).toBe('Kecelakaan: Alat #9');
  });

  it('opens the contract screen for an offer', () => {
    expect(noticeOf(EXAMPLES.contractOffer, look)?.action).toEqual({ open: 'contracts' });
  });
});

describe('addNotices', () => {
  let id = 0;
  const newId = () => ++id;

  it('counts a repeat up and moves it last instead of adding a line', () => {
    const a = { tone: 'info' as const, title: 'A' };
    const b = { tone: 'info' as const, title: 'B' };
    const list = addNotices(addNotices([], [a, b], newId), [a], newId);
    expect(list.map((n) => [n.title, n.count])).toEqual([
      ['B', 1],
      ['A', 2],
    ]);
  });

  it('keeps only the newest few', () => {
    const many = Array.from({ length: MAX_NOTICES + 2 }, (_, i) => ({
      tone: 'info' as const,
      title: `N${i}`,
    }));
    const list = addNotices([], many, newId);
    expect(list).toHaveLength(MAX_NOTICES);
    expect(list.at(-1)?.title).toBe(`N${MAX_NOTICES + 1}`);
  });
});
