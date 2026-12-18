import { describe, expect, it } from 'vitest';
import type { ContractRecord, EquipmentItem, Structure, UnitPost } from '../shared/types';
import type { OrderView, ShipView, UnitView } from '../shared/protocol';
import { currentStep, guideSteps, type GuideInput } from './guide';

const ITEMS = [
  { id: 'hmc', kind: 'hmc' },
  { id: 'stacker', kind: 'reachStacker' },
  { id: 'truck', kind: 'terminalTruck' },
  { id: 'tug', kind: 'tug' },
] as EquipmentItem[];

const rect = { center: { x: 0, z: 0 }, rotation: 0, lengthM: 100, widthM: 30 };
const QUAY = { id: 1, type: 'quay', ...rect } as Structure;
const IMPORT = { id: 2, type: 'yardBlock', ...rect, use: 'import' } as Structure;
const EXPORT = { id: 3, type: 'yardBlock', ...rect, use: 'export' } as Structure;
const GATE = { id: 4, type: 'gate', ...rect } as Structure;
const ROAD = { id: 5, type: 'road', ...rect, oneWay: false } as Structure;

const unit = (id: number, equipmentId: string, post: UnitPost | null = null) =>
  ({ id, equipmentId, state: post ? 'idle' : 'delivering', post }) as UnitView;
const order = (equipmentId: string) => ({ id: 99, equipmentId, count: 1, sent: 0 }) as OrderView;

function input(over: Partial<GuideInput> = {}): GuideInput {
  return {
    structures: [],
    pathWarnings: [],
    equipment: ITEMS,
    fleet: { units: [], orders: [], incidents: [] },
    contracts: { offers: [], active: [], history: [] },
    ships: [],
    ...over,
  };
}

const ids = (s: GuideInput) => guideSteps(s).map((x) => [x.id, x.done]);

describe('first steps guide', () => {
  it('starts at building, nothing done', () => {
    const steps = guideSteps(input());
    expect(steps.every((x) => !x.done)).toBe(true);
    expect(currentStep(steps)?.id).toBe('build');
  });

  it('build needs a quay and both an import and an export yard', () => {
    expect(guideSteps(input({ structures: [QUAY, IMPORT] }))[0]!.done).toBe(false);
    expect(guideSteps(input({ structures: [QUAY, IMPORT, EXPORT] }))[0]!.done).toBe(true);
  });

  it('roads are done with a gate, a road, and no path warning', () => {
    const all = [QUAY, IMPORT, EXPORT, GATE, ROAD];
    const warning = { targetId: 2, at: { x: 0, z: 0 }, reason: 'noRoad' } as const;
    const warned = input({
      structures: all,
      pathWarnings: [warning] as GuideInput['pathWarnings'],
    });
    expect(currentStep(guideSteps(warned))?.id).toBe('roads');
    expect(currentStep(guideSteps(input({ structures: all })))?.id).toBe('buy');
  });

  it('buying counts orders on their way and units here', () => {
    const structures = [QUAY, IMPORT, EXPORT, GATE, ROAD];
    const fleet = {
      units: [unit(10, 'truck')],
      orders: [order('hmc'), order('stacker')],
      incidents: [],
    };
    expect(currentStep(guideSteps(input({ structures, fleet })))?.id).toBe('buy');
    fleet.orders.push(order('tug'));
    expect(currentStep(guideSteps(input({ structures, fleet })))?.id).toBe('assign');
  });

  it('posting needs the HMC on a quay, a yard unit in a yard, and a truck in the pool', () => {
    const structures = [QUAY, IMPORT, EXPORT, GATE, ROAD];
    const units = [
      unit(10, 'hmc', { at: 'quay', quayId: 1 }),
      unit(11, 'stacker', { at: 'yard', blockId: 2 }),
      unit(12, 'truck'),
      unit(13, 'tug'),
    ];
    const fleet = { units, orders: [], incidents: [] };
    expect(currentStep(guideSteps(input({ structures, fleet })))?.id).toBe('assign');
    units[2] = unit(12, 'truck', { at: 'pool' });
    expect(currentStep(guideSteps(input({ structures, fleet })))?.id).toBe('contract');
  });

  it('then the contract, the tugboat, and the first ship served', () => {
    const base = {
      structures: [QUAY, IMPORT, EXPORT, GATE, ROAD],
      fleet: {
        units: [
          unit(10, 'hmc', { at: 'quay', quayId: 1 }),
          unit(11, 'stacker', { at: 'yard', blockId: 2 }),
          unit(12, 'truck', { at: 'pool' }),
          unit(13, 'tug'),
        ],
        orders: [],
        incidents: [],
      },
    };
    const active = [{ id: 7 }] as GuideInput['contracts']['active'];
    const waiting = { id: 20, state: 'anchored', tugComing: false } as ShipView;
    const signed = input({ ...base, contracts: { offers: [], active, history: [] } });
    expect(currentStep(guideSteps({ ...signed, ships: [waiting] }))?.id).toBe('tug');
    const towed = { ...waiting, tugComing: true };
    expect(currentStep(guideSteps({ ...signed, ships: [towed] }))?.id).toBe('serve');

    const record = { id: 7, outcome: 'met' } as ContractRecord;
    const done = input({ ...base, contracts: { offers: [], active: [], history: [record] } });
    expect(currentStep(guideSteps(done))).toBeNull();
  });

  it('a ship that left angry does not count as served', () => {
    const missed = { id: 7, outcome: 'missed' } as ContractRecord;
    const s = input({ contracts: { offers: [], active: [], history: [missed] } });
    const steps = Object.fromEntries(ids(s));
    expect(steps.contract).toBe(true);
    expect(steps.tug).toBe(false);
    expect(steps.serve).toBe(false);
  });
});
