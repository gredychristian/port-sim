import { describe, expect, it } from 'vitest';
import type { OrderView, ShipView, UnitView } from '../shared/protocol';
import type { PlanItem } from '../shared/plan';
import type {
  BuildRules,
  Contract,
  ContractRecord,
  EquipmentItem,
  ShipClass,
  Structure,
  StructureShape,
  TutorialLayout,
  UnitPost,
} from '../shared/types';
import { yardShapeSize } from '../shared/yard';
import {
  TUTORIAL_NEW,
  TUTORIAL_OFF,
  TUTORIAL_STEPS,
  activeCardId,
  activeTutorialCard,
  exampleQuay,
  flowCardHidden,
  missedCardId,
  tutorialFromAutosave,
  tutorialTip,
  yardSpanWarning,
  type TutorialInput,
  type TutorialState,
} from './tutorial';

const ITEMS = [
  {
    id: 'hmc',
    kind: 'hmc',
    model: 'HMC',
    delivery: { by: 'sea', leadDays: 2, batch: 4 },
    specs: {},
  },
  {
    id: 'rtg',
    kind: 'rtg',
    model: 'RTG',
    delivery: { by: 'sea', leadDays: 2, batch: 6 },
    specs: { spanRows: 6 },
  },
  {
    id: 'stacker',
    kind: 'reachStacker',
    model: 'RS',
    delivery: { by: 'road', leadDays: 1, batch: 4 },
    specs: {},
  },
  {
    id: 'truck',
    kind: 'terminalTruck',
    model: 'Truk',
    delivery: { by: 'road', leadDays: 1, batch: 4 },
    specs: {},
  },
  {
    id: 'tug',
    kind: 'tug',
    model: 'Tug',
    delivery: { by: 'self', leadDays: 1, batch: 1 },
    specs: {},
  },
] as unknown as EquipmentItem[];

const YARD_RULES = {
  nearEdgeM: 6,
  farEdgeM: 2.4,
  minRows: 6,
  maxRows: 10,
  reachStackerApronM: 10,
  endBufferM: 12.192,
};
const RULES = {
  berth: { safetyLengthM: 30 },
  quayMinWidthM: 60,
  yard: YARD_RULES,
} as unknown as BuildRules;

const rect = { center: { x: 0, z: 0 }, rotation: 0, lengthM: 100, widthM: 30 };
const yardRect = (rows: number) => ({ ...rect, ...yardShapeSize(15, rows, YARD_RULES) });
const QUAY = { id: 1, type: 'quay', name: 'Dermaga 1', ...rect } as Structure;
const IMPORT = {
  id: 2,
  type: 'yardBlock',
  name: 'CY 1',
  ...yardRect(6),
  use: 'import',
} as Structure;
const EXPORT = {
  id: 3,
  type: 'yardBlock',
  name: 'CY 2',
  ...yardRect(6),
  use: 'export',
} as Structure;
const GATE = { id: 4, type: 'gate', name: 'Gate 1', ...rect } as Structure;
const ROAD = { id: 5, type: 'road', name: 'Jalan 1', ...rect, oneWay: false } as Structure;
const LOOP = { id: 6, type: 'road', name: 'Jalan 2', ...rect, oneWay: true } as Structure;
const POOL = { id: 7, type: 'truckPool', name: 'Pool Truk 1', ...rect } as Structure;
const BUILT = [QUAY, { ...IMPORT }, { ...IMPORT, id: 3, name: 'CY 2' }, GATE, ROAD, LOOP, POOL];
const TERMINAL = [QUAY, IMPORT, EXPORT, GATE, ROAD, LOOP, POOL];

const unit = (
  id: number,
  kind: UnitView['kind'],
  post: UnitPost | null = null,
  state: UnitView['state'] = 'idle',
) =>
  ({
    id,
    equipmentId: kind === 'reachStacker' ? 'stacker' : kind === 'terminalTruck' ? 'truck' : kind,
    kind,
    name: `${kind} ${id}`,
    state,
    post,
  }) as UnitView;

const order = (equipmentId: string, count: number) =>
  ({ id: 90, equipmentId, count, sent: 0, nextDueAt: 3600, held: null }) as OrderView;

/** Everything bought, arrived, and posted. */
const POSTED = [
  unit(10, 'hmc', { at: 'quay', quayId: 1 }),
  unit(11, 'rtg', { at: 'yard', blockId: 2 }),
  unit(12, 'rtg', { at: 'yard', blockId: 3 }),
  ...[13, 14, 15, 16].map((id) => unit(id, 'terminalTruck', { at: 'pool' })),
  unit(17, 'tug'),
];

const CONTRACT = {
  id: 50,
  shipId: 60,
  shipName: 'Feeder 1',
  arriveAt: 7200,
  arrived: false,
} as Contract;
const record = (outcome: ContractRecord['outcome'], id = 50) =>
  ({
    id,
    shipName: 'Feeder 1',
    outcome,
    waitedS: 3600,
    berthS: 7200,
    penalty: 0,
  }) as ContractRecord;

function input(over: Partial<TutorialInput> = {}): TutorialInput {
  return {
    structures: [],
    plan: { items: [] },
    pathWarnings: [],
    equipment: ITEMS,
    fleet: { units: [], orders: [], incidents: [] },
    contracts: { offers: [], active: [], history: [] },
    ships: [],
    designMode: false,
    screen: null,
    selectedId: null,
    buildRules: RULES,
    shipClasses: [{ id: 'feeder', lengthM: 147 } as ShipClass],
    carrierClass: { id: 'carrier', lengthM: 130 } as ShipClass,
    weather: null,
    weatherRules: null,
    prices: null,
    finance: null,
    gameTime: 0,
    speed: 60,
    roadWidthM: 10,
    planMessage: null,
    assignRejection: null,
    tutorialLayout: null,
    planPathProblems: 0,
    ...over,
  };
}

const plan = (...shapes: StructureShape[]) => ({
  items: shapes.map((shape, i): PlanItem => ({ key: i + 1, action: 'build', shape })),
});

/** Reads every info card up to (not with) this step. */
const readTo = (id: string): TutorialState => {
  const end = TUTORIAL_STEPS.findIndex((x) => x.id === id);
  return {
    active: true,
    seen: TUTORIAL_STEPS.slice(0, end)
      .filter((x) => x.kind === 'info')
      .map((x) => x.id),
  };
};
const ALL_READ = readTo('finish');

describe('tutorial steps', () => {
  it('goes from an empty world to the end in order', () => {
    const state: TutorialState = { active: true, seen: [] };
    const at = (over: Partial<TutorialInput>) => activeCardId(input(over), state);
    const read = (id: string) => {
      expect(activeCardId(input(), state)).toBe(id);
      state.seen.push(id);
    };
    read('welcome');
    read('flows');
    read('controls');
    expect(at({})).toBe('design');
    expect(at({ designMode: true })).toBe('quay');
    expect(at({ designMode: true, plan: plan(QUAY) })).toBe('yards');
    expect(at({ designMode: true, plan: plan(QUAY, IMPORT) })).toBe('yards');
    expect(at({ designMode: true, plan: plan(QUAY, IMPORT, IMPORT) })).toBe('gate');
    expect(at({ designMode: true, plan: plan(QUAY, IMPORT, IMPORT, GATE) })).toBe('roads');
    // A two-way road alone is not enough: the yards need a one-way road.
    expect(at({ designMode: true, plan: plan(QUAY, IMPORT, IMPORT, GATE, ROAD) })).toBe('roads');
    // A one-way road, but the quay, a yard, or the gate not reached by road yet.
    expect(
      at({
        designMode: true,
        plan: plan(QUAY, IMPORT, IMPORT, GATE, ROAD, LOOP),
        planPathProblems: 1,
      }),
    ).toBe('roads');
    expect(at({ designMode: true, plan: plan(QUAY, IMPORT, IMPORT, GATE, ROAD, LOOP) })).toBe(
      'pool',
    );
    expect(at({ designMode: true, plan: plan(...BUILT) })).toBe('approve');
    const warning = { targetId: 2, at: { x: 0, z: 0 }, reason: 'noYardIn' as const };
    expect(at({ structures: BUILT, pathWarnings: [warning] })).toBe('approve');
    expect(at({ structures: BUILT })).toBe('exportUse');
    expect(at({ structures: TERMINAL })).toBe('kinds');
    state.seen.push('kinds');

    const fleet = { units: [] as UnitView[], orders: [] as OrderView[], incidents: [] };
    const withFleet = () => at({ structures: TERMINAL, fleet: { ...fleet } });
    expect(withFleet()).toBe('hmc');
    fleet.orders = [order('hmc', 1)];
    expect(withFleet()).toBe('yardMachines');
    fleet.orders = [...fleet.orders, order('rtg', 1)];
    expect(withFleet()).toBe('yardMachines');
    fleet.orders = [order('hmc', 1), order('rtg', 2)];
    expect(withFleet()).toBe('trucks');
    fleet.orders = [...fleet.orders, order('truck', 4)];
    expect(withFleet()).toBe('tug');
    fleet.orders = [...fleet.orders, order('tug', 1)];
    expect(withFleet()).toBe('assign');
    // Arrived but the trucks not posted yet.
    fleet.orders = [];
    fleet.units = POSTED.map((u) => (u.kind === 'terminalTruck' ? { ...u, post: null } : u));
    expect(withFleet()).toBe('assign');
    // One truck in the pool, three still to post.
    fleet.units = POSTED.map((u) =>
      u.id > 13 && u.kind === 'terminalTruck' ? { ...u, post: null } : u,
    );
    expect(withFleet()).toBe('assign');
    fleet.units = POSTED;
    expect(withFleet()).toBe('contractIntro');
    state.seen.push('contractIntro');

    const world = { structures: TERMINAL, fleet: { units: POSTED, orders: [], incidents: [] } };
    expect(at(world)).toBe('accept');
    const contracts = { offers: [], active: [CONTRACT], history: [] };
    expect(at({ ...world, contracts })).toBe('shipArrives');
    const ship = { id: 60, name: 'Feeder 1', state: 'anchored', towedBack: false } as ShipView;
    expect(at({ ...world, contracts, ships: [ship] })).toBe('shipArrives');
    const berthed = { ...ship, state: 'berthed', imports: 20, exports: 10 } as ShipView;
    expect(at({ ...world, contracts, ships: [berthed] })).toBe('work');
    const done = { offers: [], active: [], history: [record('met')] };
    expect(at({ ...world, contracts: done })).toBe('finish');
  });

  it('skips actions met early, but not info cards', () => {
    const state: TutorialState = { active: true, seen: [] };
    const world = input({
      structures: TERMINAL,
      fleet: { units: POSTED, orders: [], incidents: [] },
    });
    expect(activeCardId(world, state)).toBe('welcome');
    state.seen.push('welcome', 'flows', 'controls');
    // Every build step is met: straight to the next info card.
    expect(activeCardId(world, state)).toBe('kinds');
    state.seen.push('kinds');
    expect(activeCardId(world, state)).toBe('contractIntro');
  });

  it('counts planned objects for the build steps, but Setujui needs them built', () => {
    const planned = input({ designMode: true, plan: plan(...BUILT) });
    expect(activeCardId(planned, readTo('approve'))).toBe('approve');
    const card = activeTutorialCard(planned, readTo('approve'))!;
    expect(card.lines[0]).toContain('Belum dibangun: dermaga');
    expect(card.targets).toEqual(['approve']);
  });

  it('a missed contract explains why, then goes back to the contract step', () => {
    const world = { structures: TERMINAL, fleet: { units: POSTED, orders: [], incidents: [] } };
    const contracts = { offers: [], active: [], history: [record('missed')] };
    const s = input({ ...world, contracts });
    const state = readTo('finish');
    expect(activeCardId(s, state)).toBe(missedCardId(50));
    const card = activeTutorialCard(s, state)!;
    expect(card.next).toBe('next');
    expect(card.text[0]).toContain('Feeder 1');
    // The flow card shows again while the contract steps run.
    expect(flowCardHidden(s, state)).toBe(false);
    expect(activeCardId(s, { ...state, seen: [...state.seen, missedCardId(50)] })).toBe('accept');
  });

  it('late and met both end the tutorial', () => {
    for (const outcome of ['late', 'met'] as const) {
      const s = input({
        structures: TERMINAL,
        fleet: { units: POSTED, orders: [], incidents: [] },
        contracts: { offers: [], active: [], history: [record(outcome), record('missed', 49)] },
      });
      expect(activeCardId(s, ALL_READ)).toBe('finish');
      const card = activeTutorialCard(s, ALL_READ)!;
      expect(card.next).toBe('finish');
      expect(card.lines[0]).toContain(outcome === 'met' ? 'tepat SLA' : 'terlambat');
    }
  });

  it('shows each tip once', () => {
    const broken = unit(10, 'hmc', { at: 'quay', quayId: 1 }, 'broken');
    const s = input({ fleet: { units: [broken], orders: [], incidents: [] } });
    const state: TutorialState = { active: true, seen: [] };
    const tip = tutorialTip(s, state)!;
    expect(tip.id).toBe('tip:broken');
    // The tip does not move the active step.
    expect(activeCardId(s, state)).toBe('welcome');
    state.seen.push(tip.id);
    expect(tutorialTip(s, state)).toBeNull();
    expect(tutorialTip(s, TUTORIAL_OFF)).toBeNull();
  });

  it('hides the flow card until the contract steps', () => {
    expect(flowCardHidden(input({ structures: [QUAY] }), TUTORIAL_NEW)).toBe(true);
    expect(flowCardHidden(input({ structures: [QUAY] }), TUTORIAL_OFF)).toBe(false);
  });

  it('takes the numbers from the data', () => {
    // 147 m feeder + 130 m carrier + 2 x 30 m: 337, up to 340.
    expect(exampleQuay(input())).toEqual({ lengthM: 340, widthM: 60 });
    const wide = { ...IMPORT, ...yardRect(8) };
    expect(yardSpanWarning(input({ structures: [wide] }))).toBe(
      'CY ini 8 baris, RTG yang ada membentang 6 baris. Ubah lebarnya, atau pakai reach stacker.',
    );
    expect(yardSpanWarning(input({ structures: [IMPORT] }))).toBeNull();
    const card = activeTutorialCard(input({ designMode: true }), readTo('quay'))!;
    expect(card.text[0]).toContain('340 x 60 m');
  });

  it('offers a speed while waiting, while it is faster than now', () => {
    const s = input({ structures: TERMINAL, fleet: { units: POSTED, orders: [], incidents: [] } });
    expect(activeTutorialCard(s, readTo('accept'))!.speedUp).toBe(1200);
    expect(activeTutorialCard({ ...s, speed: 1200 }, readTo('accept'))!.speedUp).toBeNull();
  });
});

describe('tutorial example and pointer (session 2)', () => {
  const LAYOUT: TutorialLayout = {
    yardSlots: 15,
    yardRows: 6,
    roadWidthM: 10,
    quay: [
      [6990, -5250],
      [6990, -4910],
      [6930, -4910],
    ],
    yards: [
      { use: 'import', start: [7030, -5075], lengthDir: 'east', widthDir: 'south' },
      { use: 'export', start: [7030, -5085], lengthDir: 'east', widthDir: 'north' },
    ],
    gate: { center: [7280, -5080], angleDeg: 0 },
    roads: [
      {
        id: 'A',
        oneWay: false,
        points: [
          [6990, -5080],
          [7015, -5080],
        ],
      },
      {
        id: 'B',
        oneWay: true,
        points: [
          [7245, -5080],
          [7015, -5080],
          [7015, -5020],
          [7245, -5020],
          [7245, -5080],
        ],
      },
      {
        id: 'C',
        oneWay: false,
        points: [
          [7245, -5080],
          [7265, -5080],
        ],
      },
      {
        id: 'D',
        oneWay: false,
        points: [
          [7295, -5080],
          [7647.1, -5080],
        ],
      },
    ],
    pool: [
      [7100, -4995],
      [7160, -4995],
      [7160, -5015],
    ],
  };
  const RULES_EX = { ...RULES, gate: { lengthM: 30, widthM: 36 } } as BuildRules;
  const card = (over: Partial<TutorialInput>, state = readTo('design')) =>
    activeTutorialCard(input({ buildRules: RULES_EX, tutorialLayout: LAYOUT, ...over }), state)!;

  it('names the road stretch the road step guides', () => {
    const c = card({ designMode: true, plan: plan(QUAY, IMPORT, IMPORT, GATE) });
    expect(c.id).toBe('roads');
    expect(c.title).toBe('Jalan dari dermaga ke persimpangan');
    expect(c.lines[0]).toMatch(/^Ruas A dari 4/);
    expect(c.example).toBe('roads');
    // Without example data: the plain title.
    const plain = activeTutorialCard(
      input({ designMode: true, plan: plan(QUAY, IMPORT, IMPORT, GATE) }),
      readTo('design'),
    )!;
    expect(plain.title).toBe('Gambar jalan');
  });

  it('build steps name their example; others do not', () => {
    expect(card({ designMode: true }).example).toBe('quay');
    expect(card({ designMode: true, plan: plan(QUAY) }).example).toBe('yards');
    expect(card({}, readTo('welcome')).example).toBeNull();
  });

  it('points at the sea and the city road, then at the yards and the units', () => {
    const flows = card({}, readTo('flows'));
    expect(flows.id).toBe('flows');
    expect(flows.pointers.map((p) => p.label)).toEqual(['Kapal dari laut', 'Truk dari jalan kota']);
    expect(card({ structures: BUILT }).pointers.map((p) => p.kind === 'object' && p.id)).toEqual([
      2, 3,
    ]);
    // Wait and post: the unit that came first, then where it goes once selected.
    const unposted = (id: number) => POSTED.map((u) => (u.id === id ? { ...u, post: null } : u));
    const assign = {
      structures: TERMINAL,
      fleet: { units: unposted(10), orders: [], incidents: [] },
    };
    expect(card(assign, ALL_READ).id).toBe('assign');
    expect(card(assign, ALL_READ).pointers).toEqual([{ kind: 'object', id: 10, label: 'hmc 10' }]);
    expect(card({ ...assign, selectedId: 10 }, ALL_READ).pointers).toEqual([
      { kind: 'object', id: 1, label: 'Dermaga 1' },
    ]);
    const rtg = { structures: TERMINAL, fleet: { units: unposted(11), orders: [], incidents: [] } };
    expect(card({ ...rtg, selectedId: 11 }, ALL_READ).pointers).toEqual([
      { kind: 'object', id: 2, label: 'CY 1' },
    ]);
  });
});

describe('tutorial in the autosave', () => {
  it('goes on from the autosave', () => {
    const t = tutorialFromAutosave({ tutorial: { active: true, seen: ['welcome', 'flows'] } });
    expect(t).toEqual({ active: true, seen: ['welcome', 'flows'] });
    expect(activeCardId(input(), t)).toBe('controls');
  });

  it('is off for an older autosave without it, or a bad one', () => {
    expect(tutorialFromAutosave({})).toEqual(TUTORIAL_OFF);
    expect(tutorialFromAutosave(null)).toEqual(TUTORIAL_OFF);
    expect(tutorialFromAutosave({ tutorial: { active: 'yes', seen: [] } })).toEqual(TUTORIAL_OFF);
    expect(activeTutorialCard(input(), tutorialFromAutosave({}))).toBeNull();
  });
});
