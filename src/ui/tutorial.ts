// Tutorial (GDD 7.5, docs/architecture.md section 14 "Tutorial sesi 1"):
// a new player is led step by step from an empty map to the first ship
// served. Only the UI: the sim, the game rules, and the save file know
// nothing about it. ui/hud/TutorialCard.tsx shows the cards.
//
// Two kinds of card:
// - info: done with the "Lanjut" button (its id goes in TutorialState.seen);
// - action: done by itself while the game world meets it. Read live on
//   every render, so an action met early is skipped, and nothing about it
//   needs to be stored.
// The active card is the first one not done. A contract that ended with
// the ship gone (missed) shows why first, then the contract step is the
// active one again (its condition is read live). The tutorial ends when a
// contract closed with any other outcome: "Lanjut bermain" on the last card.
//
// Session 2 (GDD 7.5.12 and 7.5.13): the build steps show the map's
// example terminal in the design mode (./tutorialLayout.ts, drawn there by
// ./design.ts), the road step one stretch at a time, and each card names
// what it points at in the view (pointers, shown by ui/hud/TutorialPointer.tsx).
//
// Pure: no React, no bridge, so it runs in the Node tests. The numbers in
// the texts come from the store (sizes, wind limits, prices, lead times);
// only the example counts (15 slots, 1 HMC, 2 yard machines, 4 trucks,
// 1 tugboat, GDD 10.5.2) are fixed here.
import type {
  ContractsView,
  FinanceView,
  FleetView,
  PathWarning,
  ShipView,
  Speed,
  UnitView,
  WeatherView,
} from '../shared/protocol';
import { SPEEDS } from '../shared/protocol';
import type { Plan } from '../shared/plan';
import { equipmentPrice } from '../shared/prices';
import { formatDuration } from '../shared/time';
import type {
  BuildRules,
  EquipmentItem,
  EquipmentKind,
  PricesData,
  ShipClass,
  Structure,
  StructureShape,
  TutorialLayout,
  Vec2,
  WeatherRules,
} from '../shared/types';
import { formatMoney, formatMoneyShort } from '../shared/units';
import { isLegacyYard, yardSize } from '../shared/yard';
import { pathProblemText } from './flowCheck';
import type { IconName } from './icons';
import {
  ROAD_STRETCH_TEXT,
  exampleCityPoint,
  exampleObjectsFor,
  exampleSeaPoint,
  stepExamples,
  type ExampleStep,
} from './tutorialLayout';

/** What is kept between renders and in the autosave: on or off, and the cards read or closed. */
export interface TutorialState {
  active: boolean;
  /** Info cards read ("Lanjut"), missed cards read (missed:<contract id>), tips closed (tip:<name>). */
  seen: string[];
}

export const TUTORIAL_OFF: TutorialState = { active: false, seen: [] };
export const TUTORIAL_NEW: TutorialState = { active: true, seen: [] };

/** What the cards are read from: the same fields the store keeps. */
export interface TutorialInput {
  structures: readonly Structure[];
  plan: Plan;
  pathWarnings: readonly PathWarning[];
  equipment: readonly EquipmentItem[];
  fleet: FleetView;
  contracts: ContractsView;
  ships: readonly ShipView[];
  designMode: boolean;
  screen: string | null; // the full screen shown (store Screen)
  selectedId: number | null;
  buildRules: BuildRules | null;
  shipClasses: readonly ShipClass[];
  carrierClass: ShipClass | null;
  weather: WeatherView | null;
  weatherRules: WeatherRules | null;
  prices: PricesData | null;
  finance: FinanceView | null;
  gameTime: number;
  speed: Speed;
  roadWidthM: number; // the design mode's road width (a UI default)
  planMessage: string | null; // why the sim refused the last Setujui
  assignRejection: string | null; // why the sim refused the last posting
  tutorialLayout: TutorialLayout | null; // this map's example terminal (tutorial.json)
  /** Quays, yards, and gates no road reaches after the plan, without the draft (design.ts). */
  planPathProblems: number;
}

// ---- The example terminal (GDD 10.5.2) ----

const EXAMPLE_SLOTS = 15;
const NEED = { hmc: 1, yard: 2, trucks: 4, tugs: 1 } as const;
const YARD_KINDS: readonly EquipmentKind[] = ['rtg', 'reachStacker'];

// ---- Steps ----

export type TutorialChapter = 'intro' | 'build' | 'equip' | 'contract';

export const CHAPTER_NAME: Record<TutorialChapter, string> = {
  intro: 'Kenalan',
  build: 'Bangun',
  equip: 'Beli alat',
  contract: 'Kontrak dan kapal pertama',
};

export type TutorialStepId =
  | 'welcome'
  | 'flows'
  | 'controls'
  | 'design'
  | 'quay'
  | 'yards'
  | 'gate'
  | 'roads'
  | 'pool'
  | 'approve'
  | 'exportUse'
  | 'kinds'
  | 'hmc'
  | 'yardMachines'
  | 'trucks'
  | 'tug'
  | 'assign'
  | 'contractIntro'
  | 'accept'
  | 'shipArrives'
  | 'work'
  | 'finish';

export interface TutorialStep {
  id: TutorialStepId;
  chapter: TutorialChapter;
  kind: 'info' | 'action';
  title: string;
  /** An action: the game world meets it now. */
  done?: (s: TutorialInput) => boolean;
}

// ---- Reading the world ----

function builtOrPlanned(s: TutorialInput): StructureShape[] {
  const planned = s.plan.items.flatMap((i) => (i.action === 'build' ? [i.shape] : []));
  return [...s.structures, ...planned];
}

const countType = (shapes: readonly StructureShape[], type: StructureShape['type']) =>
  shapes.filter((x) => x.type === type).length;

const builtCount = (s: TutorialInput, type: Structure['type']) => countType(s.structures, type);

/** A closed contract whose ship was served (not missed): the tutorial's goal. */
function servedRecord(s: TutorialInput) {
  return s.contracts.history.find((r) => r.outcome !== 'missed') ?? null;
}

const served = (s: TutorialInput) => servedRecord(s) !== null;

/** Units of some kinds: ordered (here, on the way, still to be sent), arrived, posted. */
function unitCounts(s: TutorialInput, kinds: readonly EquipmentKind[]) {
  const kindOf = new Map(s.equipment.map((e) => [e.id, e.kind]));
  const match = (equipmentId: string) => kinds.includes(kindOf.get(equipmentId)!);
  const units = s.fleet.units.filter((u) => kinds.includes(u.kind));
  const toSend = s.fleet.orders
    .filter((o) => match(o.equipmentId))
    .reduce((n, o) => n + o.count - o.sent, 0);
  const onCarrier = s.ships.reduce(
    (n, x) => n + (x.cargo && match(x.cargo.equipmentId) ? x.cargo.count : 0),
    0,
  );
  const arrived = units.filter((u) => u.state !== 'delivering');
  return {
    ordered: units.length + toSend + onCarrier,
    arrived: arrived.length,
    posted: arrived.filter((u) => u.post !== null).length,
  };
}

const owned = (s: TutorialInput, kinds: readonly EquipmentKind[]) => unitCounts(s, kinds).ordered;

function yardHasMachine(s: TutorialInput, use: 'import' | 'export'): boolean {
  return s.structures.some(
    (y) =>
      y.type === 'yardBlock' &&
      y.use === use &&
      s.fleet.units.some(
        (u) => YARD_KINDS.includes(u.kind) && u.post?.at === 'yard' && u.post.blockId === y.id,
      ),
  );
}

function trucksPosted(s: TutorialInput) {
  const trucks = s.fleet.units.filter((u) => u.kind === 'terminalTruck');
  return {
    inPool: trucks.filter((u) => u.post?.at === 'pool').length,
    unposted: trucks.filter((u) => u.state !== 'delivering' && u.post === null).length,
  };
}

function assignDone(s: TutorialInput): boolean {
  const hmc = s.fleet.units.some((u) => u.kind === 'hmc' && u.post?.at === 'quay');
  const trucks = trucksPosted(s);
  const tug = s.fleet.units.some((u) => u.kind === 'tug' && u.state !== 'delivering');
  return (
    hmc &&
    yardHasMachine(s, 'import') &&
    yardHasMachine(s, 'export') &&
    trucks.inPool > 0 &&
    trucks.unposted === 0 &&
    tug
  );
}

/** The ship of the first accepted contract (one already in the map first), and the contract. */
function contractShip(s: TutorialInput) {
  const contract = s.contracts.active.find((c) => c.arrived) ?? s.contracts.active[0] ?? null;
  const ship = contract ? (s.ships.find((x) => x.id === contract.shipId) ?? null) : null;
  return { contract, ship };
}

function shipAtQuay(s: TutorialInput): boolean {
  return s.contracts.active.some((c) => {
    const ship = s.ships.find((x) => x.id === c.shipId);
    return !!ship && ((ship.state === 'towing' && !ship.towedBack) || ship.state === 'berthed');
  });
}

/** What the build steps need built (not planned) before Setujui counts, by name. */
function missingBuilt(s: TutorialInput): string[] {
  const out: string[] = [];
  if (builtCount(s, 'quay') === 0) out.push('dermaga');
  const yards = builtCount(s, 'yardBlock');
  if (yards < 2) out.push(yards === 0 ? 'dua container yard' : 'satu container yard lagi');
  if (builtCount(s, 'gate') === 0) out.push('gate');
  if (builtCount(s, 'road') === 0) out.push('jalan');
  if (builtCount(s, 'truckPool') === 0) out.push('pool truk');
  return out;
}

export const TUTORIAL_STEPS: readonly TutorialStep[] = [
  { id: 'welcome', chapter: 'intro', kind: 'info', title: 'Selamat datang di Portizen' },
  { id: 'flows', chapter: 'intro', kind: 'info', title: 'Dua arah barang' },
  { id: 'controls', chapter: 'intro', kind: 'info', title: 'Kontrol' },
  {
    id: 'design',
    chapter: 'build',
    kind: 'action',
    title: 'Buka mode desain',
    // Also once something is planned or built: leaving the design mode then does not undo it.
    done: (s) => s.designMode || s.plan.items.length > 0 || s.structures.length > 0,
  },
  {
    id: 'quay',
    chapter: 'build',
    kind: 'action',
    title: 'Gambar dermaga',
    done: (s) => countType(builtOrPlanned(s), 'quay') > 0,
  },
  {
    id: 'yards',
    chapter: 'build',
    kind: 'action',
    title: 'Gambar dua container yard',
    done: (s) => countType(builtOrPlanned(s), 'yardBlock') >= 2,
  },
  {
    id: 'gate',
    chapter: 'build',
    kind: 'action',
    title: 'Taruh gate',
    done: (s) => countType(builtOrPlanned(s), 'gate') > 0,
  },
  {
    id: 'roads',
    chapter: 'build',
    kind: 'action',
    title: 'Gambar jalan',
    // A one-way road, and every quay, yard, and gate reached by road up to the city road.
    done: (s) =>
      builtOrPlanned(s).some((r) => r.type === 'road' && r.oneWay) && s.planPathProblems === 0,
  },
  {
    id: 'pool',
    chapter: 'build',
    kind: 'action',
    title: 'Gambar pool truk',
    done: (s) => countType(builtOrPlanned(s), 'truckPool') > 0,
  },
  {
    id: 'approve',
    chapter: 'build',
    kind: 'action',
    title: 'Setujui rencana',
    done: (s) => missingBuilt(s).length === 0 && s.pathWarnings.length === 0,
  },
  {
    id: 'exportUse',
    chapter: 'build',
    kind: 'action',
    title: 'Atur peruntukan',
    done: (s) => s.structures.some((x) => x.type === 'yardBlock' && x.use === 'export'),
  },
  { id: 'kinds', chapter: 'equip', kind: 'info', title: 'Jenis alat' },
  {
    id: 'hmc',
    chapter: 'equip',
    kind: 'action',
    title: `Beli ${NEED.hmc} HMC`,
    done: (s) => owned(s, ['hmc']) >= NEED.hmc,
  },
  {
    id: 'yardMachines',
    chapter: 'equip',
    kind: 'action',
    title: `Beli ${NEED.yard} RTG`,
    done: (s) => owned(s, YARD_KINDS) >= NEED.yard,
  },
  {
    id: 'trucks',
    chapter: 'equip',
    kind: 'action',
    title: `Beli ${NEED.trucks} truk terminal`,
    done: (s) => owned(s, ['terminalTruck']) >= NEED.trucks,
  },
  {
    id: 'tug',
    chapter: 'equip',
    kind: 'action',
    title: `Beli ${NEED.tugs} tugboat`,
    done: (s) => owned(s, ['tug']) >= NEED.tugs,
  },
  {
    id: 'assign',
    chapter: 'equip',
    kind: 'action',
    title: 'Tunggu dan tugaskan',
    done: assignDone,
  },
  { id: 'contractIntro', chapter: 'contract', kind: 'info', title: 'Apa itu kontrak dan SLA' },
  {
    id: 'accept',
    chapter: 'contract',
    kind: 'action',
    title: 'Terima satu tawaran',
    done: (s) => s.contracts.active.length > 0 || served(s),
  },
  {
    id: 'shipArrives',
    chapter: 'contract',
    kind: 'action',
    title: 'Kapal datang',
    done: (s) => served(s) || shipAtQuay(s),
  },
  { id: 'work', chapter: 'contract', kind: 'action', title: 'Bongkar muat', done: served },
  { id: 'finish', chapter: 'contract', kind: 'info', title: 'Kapal pertama selesai' },
];

const STEP_INDEX = new Map(TUTORIAL_STEPS.map((x, i) => [x.id, i]));

/** The index of a step in TUTORIAL_STEPS. */
export function stepIndex(id: TutorialStepId): number {
  return STEP_INDEX.get(id)!;
}

function stepDone(step: TutorialStep, s: TutorialInput, state: TutorialState): boolean {
  return step.kind === 'info' ? state.seen.includes(step.id) : step.done!(s);
}

/** A missed contract not read yet (none once a ship was served). */
function unreadMissed(s: TutorialInput, state: TutorialState) {
  if (served(s)) return null;
  return (
    s.contracts.history.find(
      (r) => r.outcome === 'missed' && !state.seen.includes(missedCardId(r.id)),
    ) ?? null
  );
}

export const missedCardId = (contractId: number) => `missed:${contractId}`;

/** The id of the active card: a missed contract to explain, else the first step not done. */
export function activeCardId(s: TutorialInput, state: TutorialState): string {
  const missed = unreadMissed(s, state);
  if (missed) return missedCardId(missed.id);
  const step = TUTORIAL_STEPS.find((x) => !stepDone(x, s, state));
  return step?.id ?? 'finish';
}

/** Where the active card stands in TUTORIAL_STEPS (a missed card: at the contract step). */
export function activeStepIndex(s: TutorialInput, state: TutorialState): number {
  const id = activeCardId(s, state);
  return id.startsWith('missed:') ? stepIndex('accept') : stepIndex(id as TutorialStepId);
}

/** While the tutorial guides the building, the flow warning card would only repeat it. */
export function flowCardHidden(s: TutorialInput, state: TutorialState): boolean {
  return state.active && activeStepIndex(s, state) < stepIndex('contractIntro');
}

// ---- What a card shows ----

/** What a card points at: an object (unit, ship, structure) by id, or a ground point. */
export type PointerTarget =
  { kind: 'object'; id: number; label?: string } | { kind: 'ground'; at: Vec2; label?: string };

/** One stage of the two flows (step "Dua arah barang"). */
export interface FlowNode {
  icon: IconName;
  label: string;
}

/** One row of the per-unit checklist (step "Tunggu dan tugaskan"). */
export interface ChecklistRow {
  key: string;
  label: string;
  need: number;
  ordered: number;
  arrived: number;
  posted: number | null; // null: needs no post (the tugboat)
  note: string | null; // when the rest comes, or what holds it
  done: boolean;
}

export interface TutorialCardView {
  id: string;
  kind: 'info' | 'action';
  chapter: string;
  index: number; // 1-based, in its chapter
  count: number; // steps in its chapter
  title: string;
  /** Short paragraphs; **text** is bold. */
  text: string[];
  flows: { label: string; nodes: FlowNode[] }[] | null;
  warning: string | null;
  /** Facts that change: what is missing, a countdown, what is left. */
  lines: string[];
  /** A short list below the text (the last card's suggestions). */
  list: string[] | null;
  checklist: ChecklistRow[] | null;
  /** data-tutorial values of the buttons to click now. */
  targets: string[];
  /** Offer this speed (it is faster than now). */
  speedUp: Speed | null;
  /** Show the "Masukkan semua truk ke pool" button. */
  poolAll: boolean;
  /** The build step whose example the design mode shows (and "Gambarkan untuk saya" draws). */
  example: ExampleStep | null;
  /** What the card points at in the view (GDD 7.5.13); the camera slides to the first. */
  pointers: PointerTarget[];
  done: boolean;
  /** Info: "Lanjut" (next) or "Lanjut bermain" (finish). Action: none. */
  next: 'next' | 'finish' | null;
}

function chapterPlace(id: TutorialStepId): { chapter: string; index: number; count: number } {
  const step = TUTORIAL_STEPS[stepIndex(id)]!;
  const same = TUTORIAL_STEPS.filter((x) => x.chapter === step.chapter);
  return {
    chapter: CHAPTER_NAME[step.chapter],
    index: same.indexOf(step) + 1,
    count: same.length,
  };
}

/** The example quay: the smallest ship and the carrier at once (GDD 10.5.2), whole 10 m. */
export function exampleQuay(s: TutorialInput): { lengthM: number; widthM: number } | null {
  const r = s.buildRules;
  if (!r || !s.carrierClass || s.shipClasses.length === 0) return null;
  const smallest = Math.min(...s.shipClasses.map((c) => c.lengthM));
  const lengthM =
    Math.ceil((smallest + s.carrierClass.lengthM + 2 * r.berth.safetyLengthM) / 10) * 10;
  return { lengthM, widthM: Math.ceil(r.quayMinWidthM) };
}

/** The RTG spans in the catalog (rows between the legs), smallest first. */
function rtgSpans(s: TutorialInput): number[] {
  const spans = s.equipment.flatMap((e) =>
    e.kind === 'rtg' && e.specs.spanRows ? [e.specs.spanRows] : [],
  );
  return [...new Set(spans)].sort((a, b) => a - b);
}

/** Rows of the example container yard: the smallest RTG span, or the fewest rows allowed. */
function exampleRows(s: TutorialInput): number | null {
  return rtgSpans(s)[0] ?? s.buildRules?.yard.minRows ?? null;
}

/** A container yard (built or planned) no RTG in the catalog fits: the warning, or null. */
export function yardSpanWarning(s: TutorialInput): string | null {
  const spans = rtgSpans(s);
  if (!s.buildRules || spans.length === 0) return null;
  for (const y of builtOrPlanned(s)) {
    if (y.type !== 'yardBlock' || isLegacyYard(y)) continue;
    const { rows } = yardSize(y, s.buildRules.yard);
    if (spans.includes(rows)) continue;
    return `CY ini ${rows} baris, RTG yang ada membentang ${spans.join(' atau ')} baris. Ubah lebarnya, atau pakai reach stacker.`;
  }
  return null;
}

/** The cheapest item of some kinds (for its price and lead time). */
function cheapest(s: TutorialInput, kinds: readonly EquipmentKind[]): EquipmentItem | null {
  const items = s.equipment.filter((e) => kinds.includes(e.kind));
  if (items.length === 0) return null;
  if (!s.prices) return items[0]!;
  const prices = s.prices;
  return items.reduce((a, b) =>
    equipmentPrice(prices, b.id).price < equipmentPrice(prices, a.id).price ? b : a,
  );
}

function priceLine(s: TutorialInput, kinds: readonly EquipmentKind[]): string[] {
  const item = cheapest(s, kinds);
  if (!item || !s.prices) return [];
  const price = equipmentPrice(s.prices, item.id).price;
  return [`Harga ${item.model}: ${formatMoneyShort(price)} per unit.`];
}

const days = (n: number) => `${n.toLocaleString('id-ID')} hari`;

/** The speed to offer, while it is faster than now. */
const offer = (s: TutorialInput, speed: Speed): Speed | null => (s.speed < speed ? speed : null);

/** Targets in the 3D view (from the design mode: its switch first). */
const in3D = (s: TutorialInput, targets: string[]) => (s.designMode ? ['design-mode'] : targets);
/** Targets in the design mode (from the 3D view: its switch first). */
const inDesign = (s: TutorialInput, targets: string[]) =>
  s.designMode ? targets : ['design-mode'];
/** Targets on a full screen (its menu button first). */
const onScreen = (s: TutorialInput, screen: string, targets: string[]) =>
  in3D(s, s.screen === screen ? targets : [`menu-${screen}`]);

const buyTargets = (s: TutorialInput, kind: EquipmentKind) =>
  onScreen(s, 'equipment', [`equip-${kind}`, 'buy']);

/** The per-unit checklist of the wait-and-post step. */
export function equipmentChecklist(s: TutorialInput): ChecklistRow[] {
  const rows: { key: string; label: string; kinds: EquipmentKind[]; need: number }[] = [
    { key: 'hmc', label: 'HMC', kinds: ['hmc'], need: NEED.hmc },
    { key: 'yard', label: 'Alat yard', kinds: [...YARD_KINDS], need: NEED.yard },
    { key: 'trucks', label: 'Truk terminal', kinds: ['terminalTruck'], need: NEED.trucks },
    { key: 'tug', label: 'Tugboat', kinds: ['tug'], need: NEED.tugs },
  ];
  const kindOf = new Map(s.equipment.map((e) => [e.id, e.kind]));
  return rows.map((row) => {
    const c = unitCounts(s, row.kinds);
    const match = (id: string) => row.kinds.includes(kindOf.get(id)!);
    const tug = row.key === 'tug';
    let note: string | null = null;
    if (c.arrived < c.ordered) {
      const held = s.fleet.orders.find((o) => match(o.equipmentId) && o.held)?.held;
      const carrier = s.ships.find(
        (x) => x.cargo && x.cargo.count > 0 && match(x.cargo.equipmentId),
      );
      const due = s.fleet.orders
        .filter((o) => match(o.equipmentId) && o.sent < o.count)
        .map((o) => o.nextDueAt - s.gameTime);
      if (held) note = held;
      else if (carrier?.cargo?.held) note = carrier.cargo.held;
      else if (carrier?.cargo?.nextAt != null)
        note = `Turun ke dermaga dalam ${formatDuration(carrier.cargo.nextAt - s.gameTime)}`;
      else if (carrier) note = 'Kapal pengirim menuju dermaga';
      else if (due.length > 0 && Math.min(...due) > 0)
        note = `Perkiraan tiba dalam ${formatDuration(Math.min(...due))}`;
      else note = 'Dalam perjalanan';
    }
    const posted = tug ? null : c.posted;
    const done =
      c.ordered >= row.need &&
      (tug ? c.arrived >= row.need : c.posted >= Math.min(row.need, c.arrived) && c.posted > 0);
    return { key: row.key, label: row.label, need: row.need, ...c, posted, note, done };
  });
}

/** Why the first contract's ship left, in what can be checked now. */
function missedReasons(s: TutorialInput): string[] {
  const out: string[] = [];
  if (!s.fleet.units.some((u) => u.kind === 'tug' && u.state !== 'delivering'))
    out.push('Belum ada tugboat yang tiba untuk menjemput kapal.');
  if (!s.fleet.units.some((u) => u.kind === 'hmc' && u.post?.at === 'quay'))
    out.push('Belum ada HMC yang ditugaskan di dermaga, jadi kapal tidak dijemput.');
  if (out.length === 0)
    out.push(
      'Tugboat atau dermaga sedang dipakai kapal lain, atau angin terlalu kencang untuk menarik kapal.',
    );
  return out;
}

function shipLines(s: TutorialInput): string[] {
  const { contract, ship } = contractShip(s);
  if (!contract) return [];
  if (!contract.arrived) {
    const left = contract.arriveAt - s.gameTime;
    return [
      left > 0
        ? `${contract.shipName} masuk peta dalam ${formatDuration(left)}.`
        : `${contract.shipName} segera masuk peta.`,
    ];
  }
  if (!ship) return [];
  const out: string[] = [];
  if (ship.state === 'approaching') out.push(`${ship.name} sedang menuju anchorage.`);
  if (ship.state === 'anchored') {
    out.push(
      ship.tugComing
        ? `${ship.name} di anchorage, tugboat sedang datang.`
        : `${ship.name} di anchorage, menunggu tugboat.`,
    );
    if (ship.leaveAt !== null && !ship.tugComing)
      out.push(
        `Kapal pergi dalam ${formatDuration(ship.leaveAt - s.gameTime)} bila belum dijemput.`,
      );
  }
  if (ship.state === 'towing' && ship.towedBack)
    out.push(`${ship.name} ditarik kembali ke anchorage.`);
  if (ship.workHeld && !ship.tugComing) out.push(`Tertahan: ${ship.workHeld}`);
  return out;
}

function workLines(s: TutorialInput): string[] {
  const { ship } = contractShip(s);
  if (!ship) return [];
  if (ship.state !== 'berthed') {
    return ship.state === 'towing' || ship.state === 'departing'
      ? [`${ship.name} selesai dan sedang ditarik keluar dari dermaga.`]
      : [];
  }
  const out = [
    `Sisa bongkar: ${ship.imports.toLocaleString('id-ID')} container.`,
    `Sisa muat: ${ship.exports.toLocaleString('id-ID')} container.`,
  ];
  if (ship.workHeld) out.push(`Tertahan: ${ship.workHeld}`);
  return out;
}

const OUTCOME_TEXT = { met: 'tepat SLA', late: 'terlambat' } as const;

/** The road stretch the road step guides now (the first not drawn and not blocked), or null. */
function activeStretch(s: TutorialInput): { id: string; oneWay: boolean; count: number } | null {
  if (!s.tutorialLayout || !s.buildRules) return null;
  const objects = exampleObjectsFor(s.tutorialLayout, s.buildRules);
  const road = stepExamples('roads', objects, builtOrPlanned(s))[0]?.road;
  if (!road) return null;
  return { id: road.id, oneWay: road.oneWay, count: s.tutorialLayout.roads.length };
}

/**
 * The wait-and-post step: a unit that arrived and has no post yet; once it
 * is selected, where it goes (the quay, a yard with no yard machine, the pool).
 */
function assignPointers(s: TutorialInput): PointerTarget[] {
  const waiting = s.fleet.units.filter(
    (u) => u.kind !== 'tug' && u.state !== 'delivering' && u.post === null,
  );
  const selected = waiting.find((u) => u.id === s.selectedId);
  if (!selected) {
    const u = waiting[0];
    return u ? [{ kind: 'object', id: u.id, label: u.name }] : [];
  }
  const built = (type: Structure['type']) => s.structures.filter((x) => x.type === type);
  if (selected.kind === 'hmc') {
    return built('quay').map((x) => ({ kind: 'object', id: x.id, label: x.name }));
  }
  if (selected.kind === 'terminalTruck') {
    return built('truckPool').map((x) => ({ kind: 'object', id: x.id, label: x.name }));
  }
  if (YARD_KINDS.includes(selected.kind)) {
    const free = s.structures
      .filter(
        (y) =>
          y.type === 'yardBlock' &&
          !s.fleet.units.some(
            (u) => YARD_KINDS.includes(u.kind) && u.post?.at === 'yard' && u.post.blockId === y.id,
          ),
      )
      .sort(
        (a, b) =>
          Number(a.type === 'yardBlock' && a.use === 'export') -
          Number(b.type === 'yardBlock' && b.use === 'export'),
      );
    return free.slice(0, 1).map((x) => ({ kind: 'object', id: x.id, label: x.name }));
  }
  return [];
}

/** The ship coming: the ship (once on the map), and the tugboat going for it. */
function shipPointers(s: TutorialInput): PointerTarget[] {
  const { ship } = contractShip(s);
  if (!ship) return [];
  const out: PointerTarget[] = [{ kind: 'object', id: ship.id, label: ship.name }];
  if (ship.tugComing) {
    const tug = s.fleet.units.find((u) => u.kind === 'tug' && u.state !== 'delivering');
    if (tug) out.push({ kind: 'object', id: tug.id, label: tug.name });
  }
  return out;
}

/** The work: the HMC working at the quay, then the ship pulled off. */
function workPointers(s: TutorialInput): PointerTarget[] {
  const { ship } = contractShip(s);
  if (ship && ship.state !== 'berthed') return [{ kind: 'object', id: ship.id, label: ship.name }];
  const hmc = s.fleet.units.find((u) => u.kind === 'hmc' && u.post?.at === 'quay');
  return hmc ? [{ kind: 'object', id: hmc.id, label: hmc.name }] : [];
}

/** What one card shows (the active one, or one read again with "Kembali"). */
export function tutorialCard(id: string, s: TutorialInput, state: TutorialState): TutorialCardView {
  if (id.startsWith('missed:')) return missedCard(Number(id.slice(7)), s);
  const stepId = id as TutorialStepId;
  const step = TUTORIAL_STEPS[stepIndex(stepId)]!;
  const view: TutorialCardView = {
    id,
    kind: step.kind,
    ...chapterPlace(stepId),
    title: step.title,
    text: [],
    flows: null,
    warning: null,
    lines: [],
    list: null,
    checklist: null,
    targets: [],
    speedUp: null,
    poolAll: false,
    example: null,
    pointers: [],
    done: stepDone(step, s, state),
    next: step.kind === 'info' ? (stepId === 'finish' ? 'finish' : 'next') : null,
  };
  const quay = exampleQuay(s);
  const rows = exampleRows(s);
  const yardText =
    rows !== null ? `${EXAMPLE_SLOTS} slot × ${rows} baris` : `${EXAMPLE_SLOTS} slot`;

  switch (stepId) {
    case 'welcome':
      view.text = [
        'Kamu mengelola **terminal container**, tempat container pindah antara kapal dan truk.',
        'Tugasmu: bangun terminal, beli alat, dan layani satu kapal sampai selesai.',
      ];
      break;
    case 'flows':
      view.text = [
        '**Impor**: kapal, dermaga, container yard impor, lalu dijemput truk pemilik barang.',
        '**Ekspor**: truk mengantar ke container yard ekspor, lalu dimuat ke kapal.',
      ];
      view.flows = [
        {
          label: 'Impor',
          nodes: [
            { icon: 'ship', label: 'Kapal' },
            { icon: 'pier', label: 'Dermaga' },
            { icon: 'grid', label: 'CY impor' },
            { icon: 'truck', label: 'Truk pemilik' },
          ],
        },
        {
          label: 'Ekspor',
          nodes: [
            { icon: 'truck', label: 'Truk pemilik' },
            { icon: 'grid', label: 'CY ekspor' },
            { icon: 'pier', label: 'Dermaga' },
            { icon: 'ship', label: 'Kapal' },
          ],
        },
      ];
      if (s.tutorialLayout) {
        const city = exampleCityPoint(s.tutorialLayout);
        view.pointers = [
          { kind: 'ground', at: exampleSeaPoint(s.tutorialLayout), label: 'Kapal dari laut' },
          ...(city ? [{ kind: 'ground' as const, at: city, label: 'Truk dari jalan kota' }] : []),
        ];
      }
      break;
    case 'controls': {
      const running = SPEEDS.filter((x) => x !== 0);
      view.text = [
        '**Geser** peta: seret klik kiri. **Putar**: seret klik tengah. **Zoom**: scroll.',
        `**Waktu**: Spasi untuk pause, tombol 1 sampai ${running.length} untuk ${running.map((x) => `${x}x`).join(', ')}.`,
      ];
      view.lines = ['Tombol kecepatan juga ada di kiri atas.'];
      break;
    }
    case 'design':
      view.text = [
        'Semua bangunan digambar dulu sebagai **rencana**.',
        'Uang baru dipotong saat kamu menekan **Setujui**.',
      ];
      view.lines = ['Tekan Mode desain di kanan atas, atau tombol B.'];
      view.targets = s.designMode ? [] : ['design-mode'];
      break;
    case 'quay':
      view.text = [
        `Gambar dermaga${quay ? ` ${quay.lengthM} x ${quay.widthM} m` : ''} di garis pantai, sisi depan menghadap laut.`,
        'Dermaga tempat kapal **sandar**: panjangnya menentukan berapa kapal yang muat sekaligus.',
        'Kalau penuh, kapal berikutnya antre di laut.',
      ];
      view.targets = inDesign(s, ['tool-quay']);
      view.example = 'quay';
      break;
    case 'yards': {
      const drawn = countType(builtOrPlanned(s), 'yardBlock');
      view.text = [
        `Container yard (**CY**) adalah lapangan penumpukan, digambar per kotak container, dengan satu jalur truk di sisi yang digambar pertama.`,
        `Gambar dua CY ${yardText}. **Lebarnya harus pas dengan alat**: RTG terkecil membentang ${rows ?? '?'} baris + 1 jalur truk.`,
        'Satu untuk **impor** (baru turun dari kapal, menunggu dijemput pemiliknya), satu untuk **ekspor** (menunggu dimuat ke kapal).',
      ];
      view.lines = [`CY digambar: ${Math.min(drawn, 2)} dari 2.`];
      view.warning = yardSpanWarning(s);
      view.targets = inDesign(s, ['tool-yardBlock']);
      view.example = 'yards';
      break;
    }
    case 'gate':
      view.text = [
        '**Gate** adalah pintu masuk truk dari luar.',
        'Truk pemilik barang datang lewat jalan kota, lalu masuk dan keluar di sini.',
      ];
      view.targets = inDesign(s, ['tool-gate']);
      view.example = 'gate';
      if (s.tutorialLayout) {
        const city = exampleCityPoint(s.tutorialLayout);
        const [x, z] = s.tutorialLayout.gate.center;
        view.pointers = [
          { kind: 'ground', at: { x, z }, label: 'Gate' },
          ...(city ? [{ kind: 'ground' as const, at: city, label: 'Jalan kota' }] : []),
        ];
      }
      break;
    case 'roads': {
      view.text = [
        `Sambungkan jalan kota, gate, container yard, dan dermaga dengan jalan (lebar ${s.roadWidthM} m cukup).`,
        'Container yard butuh jalan **satu arah** untuk masuk dan keluar, supaya truk tidak berpapasan.',
      ];
      const stretch = activeStretch(s);
      if (stretch) {
        view.title = ROAD_STRETCH_TEXT[stretch.id] ?? step.title;
        view.lines = [
          `Ruas ${stretch.id} dari ${stretch.count}: ${stretch.oneWay ? 'satu arah, klik titik sesuai urutan nomor' : 'dua arah'}.`,
        ];
      } else {
        view.lines = ['Pilih "Satu arah" di panel kiri sebelum menggambar jalan CY.'];
      }
      view.targets = inDesign(s, ['tool-road']);
      view.example = 'roads';
      break;
    }
    case 'pool':
      view.text = [
        '**Pool truk** adalah tempat parkir truk terminal saat menganggur.',
        'Gambar satu di dekat jalan, lalu sambungkan.',
      ];
      view.targets = inDesign(s, ['tool-truckPool']);
      view.example = 'pool';
      break;
    case 'approve': {
      view.text = [
        'Tekan **Setujui** untuk membangun semua rencana.',
        'Langkah ini selesai bila semua bangunan ada dan semuanya tersambung jalan.',
      ];
      const missing = missingBuilt(s);
      if (missing.length > 0) view.lines.push(`Belum dibangun: ${missing.join(', ')}.`);
      const nameOf = new Map(s.structures.map((x) => [x.id, x.name]));
      for (const p of s.pathWarnings.slice(0, 3)) {
        const name = nameOf.get(p.targetId);
        if (name) view.lines.push(`${name}: ${pathProblemText(p.reason)}`);
      }
      if (s.planMessage) view.warning = s.planMessage;
      view.targets = s.plan.items.length > 0 ? inDesign(s, ['approve']) : [];
      break;
    }
    case 'exportUse': {
      view.text = [
        'Di tampilan 3D, klik satu container yard, lalu pilih **Ekspor**.',
        'Yard baru selalu mulai sebagai impor. Tulisan di jalur truknya berganti dari IMP menjadi EXP.',
      ];
      const yardSelected = s.structures.some(
        (x) => x.id === s.selectedId && x.type === 'yardBlock',
      );
      view.targets = in3D(s, yardSelected ? ['yard-export'] : []);
      view.pointers = s.structures.flatMap((x): PointerTarget[] =>
        x.type === 'yardBlock' ? [{ kind: 'object', id: x.id, label: x.name }] : [],
      );
      break;
    }
    case 'kinds':
      view.text = [
        'Alat terbagi empat kelompok.',
        '**Crane dermaga** (HMC) di dermaga, **alat yard** (RTG atau reach stacker) di container yard, **truk terminal** di jalan, dan **tugboat** di laut.',
      ];
      break;
    case 'hmc': {
      const item = cheapest(s, ['hmc']);
      view.text = [
        'Crane yang mengangkat container antara kapal dan truk. Tempatnya di **dermaga**.',
        `Dikirim lewat laut${item ? ` (sekitar ${days(item.delivery.leadDays)})` : ''}, jadi paling lama tiba.`,
      ];
      view.lines = ['Buka layar Alat, pilih HMC, lalu Beli.', ...priceLine(s, ['hmc'])];
      view.targets = buyTargets(s, 'hmc');
      break;
    }
    case 'yardMachines': {
      const apron = s.buildRules?.yard.reachStackerApronM;
      view.text = [
        'RTG menyusun dan mengambil container di **container yard**: kakinya melangkahi tumpukan, dan truk masuk ke kolongnya.',
        `**Bentang ${rows ?? '?'}+1** berarti ${rows ?? '?'} baris container + 1 jalur truk, sama persis dengan lebar CY-mu.`,
        `Beli ${NEED.yard}, satu untuk tiap yard. Dikirim lewat laut seperti HMC.`,
      ];
      view.lines = [
        `Pilihan lain: reach stacker, lebih murah dan bisa di CY dengan jumlah baris berapa pun, tetapi butuh strip kosong${apron ? ` ${apron} m` : ''} di luar jalur truk.`,
        ...priceLine(s, ['rtg']),
      ];
      view.warning = yardSpanWarning(s);
      view.targets = buyTargets(s, 'rtg');
      break;
    }
    case 'trucks':
      view.text = [
        'Truk terminal mengangkut container antara dermaga dan yard.',
        'Truk ini hanya bekerja di **dalam** terminal, beda dengan truk pemilik barang dari luar.',
      ];
      view.lines = [`Beli ${NEED.trucks}.`, ...priceLine(s, ['terminalTruck'])];
      view.targets = buyTargets(s, 'terminalTruck');
      break;
    case 'tug':
      view.text = [
        'Kapal kecil yang menarik kapal besar dari **anchorage** (area tunggu di laut) ke dermaga dan sebaliknya.',
        'Bekerja otomatis. Satu tugboat melayani satu kapal dalam satu waktu.',
      ];
      view.lines = priceLine(s, ['tug']);
      view.targets = buyTargets(s, 'tug');
      break;
    case 'assign': {
      view.text = [
        'Klik alat yang sudah tiba, lalu tugaskan: HMC ke dermaga, satu RTG ke tiap yard, truk ke pool.',
        'Tugboat tidak perlu ditugaskan.',
      ];
      view.checklist = equipmentChecklist(s);
      if (s.assignRejection) view.warning = `Penugasan ditolak: ${s.assignRejection}`;
      const trucks = trucksPosted(s);
      view.poolAll = trucks.inPool > 0 && trucks.unposted > 0;
      const unitSelected = s.fleet.units.some((u) => u.id === s.selectedId);
      view.targets = unitSelected
        ? in3D(s, ['assign'])
        : onScreen(s, 'equipment', ['tab-fleet', 'fleet-row']);
      view.speedUp = offer(s, 1200);
      view.pointers = assignPointers(s);
      break;
    }
    case 'contractIntro':
      view.text = [
        '**Shipping line** (perusahaan pelayaran) membayar kamu untuk melayani kapalnya.',
        '**SLA** adalah janji waktu: berapa lama kapal boleh menunggu dan bersandar. Lewat SLA kena denda dan reputasi turun.',
      ];
      break;
    case 'accept':
      view.text = [
        '**Bongkar**: container turun dari kapal. **Muat**: container naik ke kapal. 1 **TEU** = satu container 20 kaki; container 40 kaki = 2 TEU.',
        '**Tarif** dibayar per container. **Tunggu maks** dan **sandar maks** adalah batas SLA-nya.',
      ];
      if (s.contracts.offers.length === 0) {
        view.lines = ['Belum ada tawaran. Tawaran datang dari waktu ke waktu.'];
        view.speedUp = offer(s, 1200);
        view.targets = [];
      } else {
        view.lines = [`${s.contracts.offers.length} tawaran menunggu di layar Kontrak.`];
        view.targets = onScreen(s, 'contracts', ['contract-accept']);
      }
      break;
    case 'shipArrives':
      view.text = [
        'Kapal berhenti di **anchorage**, area tunggu di laut, lalu dijemput tugboat.',
        'Bila menunggu lebih dari batasnya, kapal pergi ke pelabuhan lain.',
      ];
      view.lines = shipLines(s);
      view.speedUp = offer(s, 1200);
      view.pointers = shipPointers(s);
      break;
    case 'work':
      view.text = [
        'Bongkar muat berjalan sendiri.',
        'Ikuti satu container: crane menurunkannya ke truk, truk membawanya ke **yard impor**, lalu truk pemiliknya menjemput lewat gate.',
      ];
      view.lines = workLines(s);
      view.speedUp = offer(s, 300);
      view.pointers = workPointers(s);
      break;
    case 'finish': {
      const record = servedRecord(s);
      view.text = ['Kapal pertamamu selesai dilayani dan sudah ditarik dari dermaga.'];
      if (record) {
        const late = record.outcome === 'late';
        view.lines.push(
          `Hasil: ${OUTCOME_TEXT[record.outcome as 'met' | 'late']}${late && record.penalty > 0 ? `, denda ${formatMoney(record.penalty)}` : ''}.`,
          `Lama sandar: ${formatDuration(record.berthS)}.`,
        );
      }
      const income = s.finance?.rows.find((r) => r.kind === 'stevedoring')?.period;
      if (income) view.lines.push(`Pemasukan bongkar muat: ${formatMoney(income)}.`);
      const ship = record ? s.ships.find((x) => x.id === record.shipId) : undefined;
      if (ship) view.pointers = [{ kind: 'object', id: ship.id, label: ship.name }];
      view.list = [
        'Ambil kontrak lain di layar Kontrak.',
        'Cek kondisi alat di layar Perawatan.',
        'Tambah alat di bagian yang paling lambat: truk, alat yard, atau crane.',
      ];
      break;
    }
  }
  return view;
}

function missedCard(contractId: number, s: TutorialInput): TutorialCardView {
  const record = s.contracts.history.find((r) => r.id === contractId);
  const name = record?.shipName ?? 'Kapal';
  return {
    id: missedCardId(contractId),
    kind: 'info',
    ...chapterPlace('accept'),
    title: 'Kapal pergi ke pelabuhan lain',
    text: [
      `${name} menunggu${record ? ` ${formatDuration(record.waitedS)}` : ''} di anchorage tanpa dijemput, lalu pergi.`,
      `Kamu kena denda${record ? ` ${formatMoney(record.penalty)}` : ''} dan reputasi turun. Perbaiki sebabnya, lalu terima kontrak baru.`,
    ],
    flows: null,
    warning: null,
    lines: missedReasons(s),
    list: null,
    checklist: null,
    targets: [],
    speedUp: null,
    poolAll: false,
    example: null,
    pointers: [],
    done: false,
    next: 'next',
  };
}

/** The active card, or null while the tutorial is off. */
export function activeTutorialCard(
  s: TutorialInput,
  state: TutorialState,
): TutorialCardView | null {
  if (!state.active) return null;
  return tutorialCard(activeCardId(s, state), s, state);
}

// ---- Tips ----

export interface TutorialTip {
  id: string; // goes in TutorialState.seen once closed
  title: string;
  text: string;
}

/** A tip for what just happened (wind, stalled work, a broken unit), each shown until closed once. */
export function tutorialTip(s: TutorialInput, state: TutorialState): TutorialTip | null {
  if (!state.active) return null;
  const tips: (TutorialTip | null)[] = [];
  const w = s.weather;
  const r = s.weatherRules;
  if (w && (w.cranesStopped || w.towsStopped || w.forecast?.cranesStop || w.forecast?.towsStop)) {
    const now = w.cranesStopped || w.towsStopped;
    const limits = r
      ? ` Crane berhenti di atas ${r.craneMaxWindMs} m/s dan tugboat tidak menarik kapal di atas ${r.tugMaxWindMs} m/s.`
      : '';
    tips.push({
      id: 'tip:weather',
      title: now ? 'Angin terlalu kencang' : 'Angin kencang akan datang',
      text: `${now ? `Angin sekarang ${w.windMs} m/s.` : `Angin ${w.forecast!.windMs} m/s diperkirakan datang.`}${limits} Kerja jalan lagi sendiri setelah angin reda.`,
    });
  }
  const stalled = s.ships.find((x) => x.state === 'berthed' && x.stalled);
  if (stalled) {
    tips.push({
      id: 'tip:stalled',
      title: 'Pekerjaan kapal macet',
      text: `${stalled.name}: ${stalled.workHeld ?? 'tidak ada container yang bergerak.'} Perbaiki penyebabnya, lalu bongkar muat jalan lagi sendiri.`,
    });
  }
  const broken: UnitView | undefined = s.fleet.units.find((u) => u.state === 'broken');
  if (broken) {
    tips.push({
      id: 'tip:broken',
      title: `${broken.name} rusak`,
      text: 'Perbaiki di layar Perawatan. Alat yang diservis teratur lebih jarang rusak.',
    });
  }
  return tips.find((t) => t && !state.seen.includes(t.id)) ?? null;
}

/** Info cards shown in turn below the checklist while the equipment comes. */
export function waitingTips(s: TutorialInput): { title: string; text: string }[] {
  const r = s.weatherRules;
  return [
    {
      title: 'Bottleneck',
      text: 'Terminal secepat bagian yang paling lambat. Crane cepat tetap menganggur kalau truk kurang, dan truk antre kalau alat yard kurang.',
    },
    {
      title: 'Yard penuh',
      text: 'Bila yard impor penuh, bongkar muat berhenti. Perluas yard atau tambah blok.',
    },
    {
      title: 'Perawatan',
      text: 'Alat makin aus saat dipakai dan bisa rusak. Servis di layar Perawatan sebelum itu terjadi.',
    },
    {
      title: 'Cuaca',
      text: r
        ? `Hujan saja tidak menghentikan kerja, tetapi angin kencang dan badai bisa. Crane berhenti di atas ${r.craneMaxWindMs} m/s, dan tugboat tidak menarik kapal di atas ${r.tugMaxWindMs} m/s. Peringatan muncul ${r.warnAheadH} jam sebelumnya.`
        : 'Hujan saja tidak menghentikan kerja, tetapi angin kencang dan badai bisa. Peringatan muncul beberapa jam sebelumnya.',
    },
  ];
}

// ---- Autosave ----

/** The tutorial kept in an autosave's summary; off when it has none (an older autosave) or a bad one. */
export function tutorialFromAutosave(info: { tutorial?: unknown } | null): TutorialState {
  const t = info?.tutorial as Partial<TutorialState> | undefined;
  if (!t || typeof t.active !== 'boolean' || !Array.isArray(t.seen)) return TUTORIAL_OFF;
  return { active: t.active, seen: t.seen.filter((x): x is string => typeof x === 'string') };
}
