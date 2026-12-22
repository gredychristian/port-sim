import { describe, expect, it } from 'vitest';
import type { FleetView, PathWarning, ShipView, UnitView } from '../shared/protocol';
import type { EquipmentKind, Structure, UnitPost } from '../shared/types';
import { flowWarnings, type FlowInput } from './flowCheck';

const rect = { center: { x: 0, z: 0 }, rotation: 0, lengthM: 100, widthM: 60 };
const QUAY = { id: 1, type: 'quay', name: 'Dermaga 1', ...rect } as Structure;
const IMPORT = { id: 2, type: 'yardBlock', name: 'CY 1', ...rect, use: 'import' } as Structure;
const EXPORT = { id: 3, type: 'yardBlock', name: 'CY 2', ...rect, use: 'export' } as Structure;
const GATE = { id: 4, type: 'gate', name: 'Gate 1', ...rect } as Structure;
const ROAD = { id: 5, type: 'road', name: 'Jalan 1', ...rect, oneWay: false } as Structure;

const unit = (id: number, kind: EquipmentKind, post: UnitPost | null) =>
  ({ id, kind, equipmentId: kind, state: 'idle', post }) as UnitView;

const WORKING: UnitView[] = [
  unit(10, 'hmc', { at: 'quay', quayId: 1 }),
  unit(11, 'rtg', { at: 'yard', blockId: 2 }),
  unit(12, 'reachStacker', { at: 'yard', blockId: 3 }),
  unit(13, 'terminalTruck', { at: 'pool' }),
];

function input(
  structures: Structure[],
  units: UnitView[] = WORKING,
  pathWarnings: PathWarning[] = [],
  ships: ShipView[] = [],
): FlowInput {
  const fleet: FleetView = { units, orders: [], incidents: [] };
  return { structures, pathWarnings, fleet, ships };
}

const ship = (id: number, over: Partial<ShipView>) =>
  ({
    id,
    name: `Kapal ${id}`,
    state: 'berthed',
    stalled: false,
    workHeld: null,
    ...over,
  }) as ShipView;

const ALL = [QUAY, IMPORT, EXPORT, GATE, ROAD];

const keys = (s: FlowInput) => flowWarnings(s).map((w) => w.key);

describe('flowWarnings', () => {
  it('says nothing before anything is built (the first steps card guides then)', () => {
    expect(flowWarnings(input([], []))).toEqual([]);
  });

  it('says nothing for a complete, connected terminal', () => {
    expect(flowWarnings(input([QUAY, IMPORT, EXPORT, GATE, ROAD]))).toEqual([]);
  });

  it('names the missing places: quay, import and export yard, gate, road', () => {
    expect(keys(input([IMPORT], [unit(11, 'rtg', { at: 'yard', blockId: 2 })]))).toEqual([
      'noQuay',
      'noExportYard',
      'noGate',
      'noRoad',
      'noTruck',
    ]);
  });

  it('names each place trucks cannot reach, with why, and points at it', () => {
    const warns: PathWarning[] = [{ targetId: 2, at: { x: 0, z: 0 }, reason: 'noGate' }];
    const list = flowWarnings(input([QUAY, IMPORT, EXPORT, GATE, ROAD], WORKING, warns));
    expect(list).toEqual([
      {
        key: 'path-2',
        text: 'CY 1: Belum tersambung jalan ke gate (pergi dan kembali).',
        targetId: 2,
      },
    ]);
  });

  it('names a quay without an HMC and a yard block without a yard machine', () => {
    const units = [unit(10, 'hmc', { at: 'pool' }), unit(13, 'terminalTruck', { at: 'pool' })];
    const list = flowWarnings(input([QUAY, IMPORT, EXPORT, GATE, ROAD], units));
    expect(list.map((w) => [w.key, w.targetId])).toEqual([
      ['hmc-1', 1],
      ['yardUnit-2', 2],
      ['yardUnit-3', 3],
    ]);
    expect(list[1]!.text).toBe('CY 1: belum ada RTG atau reach stacker yang ditugaskan.');
  });

  it('shows a berthed ship whose work stalled, with the reason, until the work goes on', () => {
    const held = 'Menunggu truk terminal: semua truk sedang bekerja.';
    const stalled = ship(30, { stalled: true, workHeld: held });
    const list = flowWarnings(input(ALL, WORKING, [], [stalled, ship(31, { workHeld: held })]));
    expect(list).toEqual([
      { key: 'stalled-30', text: `Kapal 30: ${held}`, targetId: 30, kind: 'held' },
    ]);
    // The work moves again: the sim sends stalled false, and the line goes.
    expect(flowWarnings(input(ALL, WORKING, [], [{ ...stalled, stalled: false }]))).toEqual([]);
  });

  it('keeps a broken unit on the card until it is repaired', () => {
    const broken = {
      ...WORKING[0]!,
      name: 'HMC 1',
      state: 'broken',
      fault: 'breakdown',
    } as UnitView;
    const units = [broken, ...WORKING.slice(1)];
    expect(flowWarnings(input(ALL, units))).toEqual([
      { key: 'broken-10', text: 'HMC 1 rusak: perlu diperbaiki.', targetId: 10, kind: 'held' },
    ]);
    const repairing = { ...broken, state: 'inService' } as UnitView;
    expect(flowWarnings(input(ALL, [repairing, ...WORKING.slice(1)]))[0]!.text).toBe(
      'HMC 1 rusak: sedang diperbaiki.',
    );
    const serviced = { ...repairing, fault: null } as UnitView; // a plain service is no fault
    expect(flowWarnings(input(ALL, [serviced, ...WORKING.slice(1)]))).toEqual([]);
    const fixed = { ...broken, state: 'idle', fault: null } as UnitView;
    expect(flowWarnings(input(ALL, [fixed, ...WORKING.slice(1)]))).toEqual([]);
  });

  it('names each unit that arrived but is not posted yet, and points at it', () => {
    const idle = { ...unit(20, 'rtg', null), name: 'RTG 2' } as UnitView;
    const tug = { ...unit(21, 'tug', null), name: 'Tugboat 1' } as UnitView;
    const coming = { ...unit(22, 'rtg', null), name: 'RTG 3', state: 'delivering' } as UnitView;
    expect(flowWarnings(input(ALL, [...WORKING, idle, tug, coming]))).toEqual([
      { key: 'unposted-20', text: 'RTG 2 belum ditugaskan.', targetId: 20 },
    ]);
  });
});
