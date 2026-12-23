// Zustand store fed by snapshots from bridge/.
//
// Snapshots arrive about 20 times per second. React only needs the short
// numbers for the HUD, and re-rendering 20 times per second is wasteful,
// so the store updates at most 4 times per second (docs/architecture.md
// section 5), except right away when the speed or the structures change.
//
// The design mode's plan also lives here (GDD 4.5): the sim knows nothing
// about it until the player approves it. Its actions are in design.ts.
//
// Events are read from every snapshot, even one skipped for React: the
// corner notifications (ui/notify.ts), the reputation warning (Career,
// GDD 2.3) and the game over must not be lost.
import { create } from 'zustand';
import { isDesignMode, onDesignMode, setDesignMode } from '../bridge/design';
import { getSelectedId, onSelection } from '../bridge/selection';
import { onFullState, onSnapshot } from '../bridge/simClient';
import type { Plan } from '../shared/plan';
import {
  DEFAULT_SPEED,
  type ContractsView,
  type FinanceView,
  type FleetView,
  type PathWarning,
  type SeaWarning,
  type ShipView,
  type Speed,
  type TerminalUpgradeView,
  type ExportStockView,
  type WeatherView,
} from '../shared/protocol';
import type { GameStartDate } from '../shared/time';
import type {
  BuildRules,
  EquipmentItem,
  GameMode,
  GameOverReason,
  GameMap,
  PricesData,
  ReputationRules,
  ShipClass,
  ShippingLine,
  Structure,
  TutorialLayout,
  UnitUpgrade,
  Vec2,
  WeatherRules,
} from '../shared/types';
import { currentStep, guideSteps } from './guide';
import { addNotices, noticeOf, type Notice, type ShownNotice } from './notify';
import { TUTORIAL_OFF, type TutorialState } from './tutorial';
import type { ExampleStep } from './tutorialLayout';

/** What a left click on the design view does: select, or draw one kind of object. */
export type PlanTool =
  'select' | 'quay' | 'trestle' | 'yardBlock' | 'truckPool' | 'road' | 'gate' | 'testBox';

/** How the direction of a drawn side snaps: 15 degree steps (default), the typed angle, or free. */
export type AngleMode = 'step' | 'fixed' | 'free';

/** What is selected in the design view: a plan item, or a built structure. */
export type PlanSelection =
  { kind: 'item'; key: number } | { kind: 'structure'; id: number } | null;

/**
 * A side of a quay or container yard being moved (resize): of a built
 * structure or a planned one. edge: 0 = end B (along its rotation),
 * 1 = end A, 2 = the left side, 3 = the right side (drawn first).
 */
export interface Resizing {
  target: { kind: 'item'; key: number } | { kind: 'structure'; id: number };
  edge: 0 | 1 | 2 | 3;
}

/** The last reputation warning (Career), shown until the player closes it. */
/** Before a game (panels/StartScreens.tsx): the intro video, the title screen, the new game screen. */
export type StartStage = 'intro' | 'title' | 'setup';

/** The full screens (GDD 7.3): only one is shown at a time. */
export type Screen = 'contracts' | 'equipment' | 'maintenance' | 'finance';

export interface ReputationAlert {
  value: number;
  monthsLow: number; // 0 = it just went low; n = reminder after n game months
}

export interface GameState {
  gameId: number; // counts the games started or loaded (a new world): resets the HUD error boundaries
  newGameOpen: boolean; // the new game screen is shown (pick the site and the mode)
  /** What the start shows while newGameOpen (panels/StartScreens.tsx): the intro video, the title, then the new game screen. */
  startStage: StartStage;
  mapId: string | null; // the site of the game (map preset id), for the save file name
  fileBusy: boolean; // a save or load is running (ui/saveLoad.ts)
  startDate: GameStartDate | null; // null until the sim has started
  perf: boolean; // perf test mode (?perf=1)
  mode: GameMode; // Sandbox: unlimited money, cannot be lost (GDD 2.4)
  attribution: string[]; // map data sources, shown in a corner
  containerCount: number;
  gameTime: number;
  speed: Speed;
  lastRunningSpeed: Exclude<Speed, 0>; // speed to resume at after pause
  money: number;
  reputation: number;
  licenseRevokeAt: number | null; // Career: when the license goes if the reputation stays low
  gameOver: GameOverReason | null; // Career: the game was lost
  reputationAlert: ReputationAlert | null;
  reputationRules: ReputationRules | null; // null until the sim has started
  weather: WeatherView | null; // the weather now and the forecast (from the sim); null until started
  weatherRules: WeatherRules | null; // rules.json weather: the wind limits for the texts
  weatherAlertClosed: string | null; // the weather warning the player closed (WeatherAlert key)
  unitUpgrade: UnitUpgrade | null; // upgrades.json unit (from the sim); null until started
  terminalUpgrades: TerminalUpgradeView[]; // levels bought and the next prices (from the sim)
  exportStock: ExportStockView[]; // export containers in the yard per block and ship (from the sim)
  selectedId: number | null; // object picked in the 3D view (render/ sets it via bridge/)
  ships: ShipView[]; // every ship in the game, for the ship panel
  shippingLines: ShippingLine[];

  // ---- Equipment (GDD 3.5) ----
  equipment: EquipmentItem[]; // what can be bought (equipment.json, from the sim)
  handlingSpeedFactor: number; // rules.json jobs.handlingSpeedFactor: the catalog's moves per hour
  fleet: FleetView; // the player's units and the orders on their way
  prices: PricesData | null; // prices.json (from the sim); null until the sim has started

  // ---- Finance (GDD 5.1 and 5.2) ----
  finance: FinanceView | null; // the ledger summed up (from the sim); null until the sim has started

  // ---- Contracts (GDD 5.3) ----
  contracts: ContractsView; // offers, accepted contracts, the last closed ones (from the sim)

  // ---- HUD (GDD 7.3) ----
  screen: Screen | null; // the full screen shown, at most one
  notices: ShownNotice[]; // the corner notifications, oldest first
  /** The card is open: the tutorial's (ui/hud/TutorialCard.tsx) while it runs, else the first steps (GuidePanel.tsx). */
  guideOpen: boolean;
  /** The tutorial (GDD 7.5, ./tutorial.ts): on or off, and the cards read. Kept in the autosave's summary. */
  tutorial: TutorialState;
  /** Why the sim refused the last posting of a unit (UnitPanel), for the tutorial card. */
  assignRejection: string | null;
  /** tutorial.json: this map's example terminal (GDD 7.5.12); null when it has none. */
  tutorialLayout: TutorialLayout | null;
  /** The tutorial's build step whose example the design mode shows (ui/tutorialGuide.ts); null: none. */
  exampleStep: ExampleStep | null;

  // ---- World data the design mode checks plans against ----
  map: GameMap | null;
  buildRules: BuildRules | null; // null until the sim has started
  shipClasses: ShipClass[];
  carrierClass: ShipClass | null; // the carrier that brings big equipment (ships.json carrier)
  structures: Structure[];
  pathWarnings: PathWarning[]; // built places no road reaches (from the sim)
  seaWarnings: SeaWarning[]; // built quays ships cannot reach (from the sim)

  // ---- Design mode ----
  designMode: boolean; // mirror of bridge/design.ts
  plan: Plan;
  planTool: PlanTool;
  planSelection: PlanSelection;
  draftPoints: Vec2[]; // points clicked so far for the rectangle or road being drawn (0 to 2)
  resizing: Resizing | null; // a side being moved with the select tool
  hover: Vec2 | null; // ground point under the cursor in the design view
  hoverMpp: number; // zoom of the design view at the last pointer event (meters per CSS pixel)
  angleMode: AngleMode;
  fixedAngleDeg: number; // typed angle of the drawn side, degrees, 0 = east, counter-clockwise
  roadWidthM: number; // width of the next road drawn
  roadOneWay: boolean; // the next road drawn is one-way (from its first click to its second)
  roadLanes: 1 | 2; // lanes each way of the next road drawn (2: a four-lane road, never one-way)
  roadCurve: boolean; // the next road drawn is curved: start, bend point, end
  gateAngleDeg: number; // turn of the next gate placed, degrees, 0 = east, counter-clockwise
  planBusy: boolean; // waiting for the sim's answer to Setujui
  planMessage: string | null; // why the sim rejected the last Setujui
}

export const useGameStore = create<GameState>()(() => ({
  gameId: 0,
  newGameOpen: true,
  startStage: 'intro',
  mapId: null,
  fileBusy: false,
  startDate: null,
  perf: false,
  mode: 'sandbox',
  attribution: [],
  containerCount: 0,
  gameTime: 0,
  speed: DEFAULT_SPEED,
  lastRunningSpeed: DEFAULT_SPEED,
  money: 0,
  reputation: 0,
  licenseRevokeAt: null,
  gameOver: null,
  reputationAlert: null,
  reputationRules: null,
  weather: null,
  weatherRules: null,
  weatherAlertClosed: null,
  unitUpgrade: null,
  terminalUpgrades: [],
  exportStock: [],
  selectedId: getSelectedId(),
  ships: [],
  shippingLines: [],
  equipment: [],
  handlingSpeedFactor: 1,
  fleet: { units: [], orders: [], incidents: [] },
  prices: null,
  finance: null,
  contracts: { offers: [], active: [], history: [] },
  screen: null,
  guideOpen: true,
  tutorial: TUTORIAL_OFF,
  assignRejection: null,
  tutorialLayout: null,
  exampleStep: null,
  notices: [],
  map: null,
  buildRules: null,
  shipClasses: [],
  carrierClass: null,
  structures: [],
  pathWarnings: [],
  seaWarnings: [],
  designMode: isDesignMode(),
  plan: { items: [] },
  planTool: 'select',
  planSelection: null,
  draftPoints: [],
  resizing: null,
  hover: null,
  hoverMpp: 1,
  angleMode: 'step',
  fixedAngleDeg: 0,
  roadWidthM: 10, // a UI default: two lanes of a terminal road
  roadOneWay: false,
  roadLanes: 1,
  roadCurve: false,
  gateAngleDeg: 0,
  planBusy: false,
  planMessage: null,
}));

onSelection((selectedId) => useGameStore.setState({ selectedId }));
onDesignMode((designMode) => useGameStore.setState({ designMode }));

const UI_UPDATE_MS = 250; // at most 4 updates per second
let lastUpdate = -Infinity;
// The ledger comes only when it changed, but often: kept here until the
// next store update instead of forcing one.
let pendingFinance: FinanceView | null = null;
// The tutorial of the next world (start, load, continue), set before the
// sim is asked for it: the full state that answers takes it. Off unless set.
let nextTutorial: TutorialState = TUTORIAL_OFF;

/** The tutorial for the world asked for next (a new game, a file, the autosave). */
export function setNextTutorial(tutorial: TutorialState): void {
  nextTutorial = tutorial;
}

onFullState((full) => {
  pendingFinance = null;
  const tutorial = nextTutorial;
  nextTutorial = TUTORIAL_OFF;
  useGameStore.setState((s) => ({
    gameId: s.gameId + 1,
    newGameOpen: false,
    mapId: full.mapId,
    startDate: full.startDate,
    perf: full.perf,
    mode: full.mode,
    attribution: full.map?.attribution ?? [],
    containerCount: full.containers.length,
    gameTime: full.gameTime,
    speed: full.speed,
    ...(full.speed !== 0 && { lastRunningSpeed: full.speed }),
    money: full.money,
    reputation: full.reputation,
    licenseRevokeAt: full.licenseRevokeAt,
    gameOver: full.gameOver,
    reputationAlert: null,
    notices: [],
    // The tutorial card, or the first steps, open again in a new world,
    // unless the first steps are all done (a loaded game that is past them).
    tutorial,
    assignRejection: null,
    tutorialLayout: full.tutorialLayout ?? null,
    exampleStep: null,
    guideOpen: tutorial.active || currentStep(guideSteps(full)) !== null,
    reputationRules: full.reputationRules,
    weather: full.weather,
    weatherRules: full.weatherRules,
    weatherAlertClosed: null,
    unitUpgrade: full.unitUpgrade,
    terminalUpgrades: full.terminalUpgrades,
    ships: full.ships,
    shippingLines: full.shippingLines,
    equipment: full.equipment,
    handlingSpeedFactor: full.handlingSpeedFactor,
    fleet: full.fleet,
    prices: full.prices,
    finance: full.finance,
    contracts: full.contracts,
    map: full.map,
    buildRules: full.buildRules,
    shipClasses: full.shipClasses,
    carrierClass: full.carrierClass,
    structures: full.structures,
    pathWarnings: full.pathWarnings,
    seaWarnings: full.seaWarnings,
    // A new world (start or load): the old plan means nothing there.
    plan: { items: [] },
    planSelection: null,
    draftPoints: [],
    resizing: null,
    planMessage: null,
  }));
});

let nextNoticeId = 1;
const newNoticeId = () => nextNoticeId++;

/** Shows a screen, or hides it when it is the one shown. */
export function toggleScreen(screen: Screen): void {
  useGameStore.setState((s) => ({ screen: s.screen === screen ? null : screen }));
}

/** Shows a corner notification made by the UI itself (not by a game event). */
export function pushNotice(notice: Notice): void {
  useGameStore.setState((s) => ({ notices: addNotices(s.notices, [notice], newNoticeId) }));
}

/** Removes one corner notification. */
export function dismissNotice(id: number): void {
  useGameStore.setState((s) => ({ notices: s.notices.filter((n) => n.id !== id) }));
}

onSnapshot((s) => {
  // Notices need names: from this snapshot when it has them, else the store.
  const state = useGameStore.getState();
  const look = {
    ships: s.ships,
    units: s.fleet?.units ?? state.fleet.units,
    offers: s.contracts?.offers ?? state.contracts.offers,
    structures: s.structures ?? state.structures,
    shipClasses: state.shipClasses,
    lines: state.shippingLines,
  };
  const notices: Notice[] = [];
  for (const e of s.events) {
    const notice = noticeOf(e, look);
    if (notice) notices.push(notice);
  }
  if (notices.length > 0)
    useGameStore.setState({ notices: addNotices(state.notices, notices, newNoticeId) });
  for (const e of s.events) {
    if (e.type === 'reputationWarning') {
      useGameStore.setState({ reputationAlert: { value: e.value, monthsLow: e.monthsLow } });
    } else if (e.type === 'gameOver') {
      setDesignMode(false); // the game over screen is shown in the 3D view
      useGameStore.setState({ gameOver: e.reason, reputationAlert: null });
    }
  }
  const now = performance.now();
  const speedChanged = s.speed !== useGameStore.getState().speed;
  // Structures, path warnings, the fleet, and the contracts come only in
  // the snapshot right after a change: never skip it.
  const changed =
    s.structures !== null ||
    s.pathWarnings !== null ||
    s.seaWarnings !== null ||
    s.terrain !== null ||
    s.fleet !== null ||
    s.contracts !== null;
  if (s.finance) pendingFinance = s.finance;
  if (!speedChanged && !changed && now - lastUpdate < UI_UPDATE_MS) return;
  lastUpdate = now;
  const finance = pendingFinance;
  pendingFinance = null;
  useGameStore.setState({
    gameTime: s.gameTime,
    speed: s.speed,
    ...(s.speed !== 0 && { lastRunningSpeed: s.speed }),
    money: s.money,
    reputation: s.reputation,
    licenseRevokeAt: s.licenseRevokeAt,
    gameOver: s.gameOver,
    weather: s.weather,
    terminalUpgrades: s.terminalUpgrades,
    exportStock: s.exportStock,
    ships: s.ships,
    ...(s.structures && { structures: s.structures }),
    ...(s.pathWarnings && { pathWarnings: s.pathWarnings }),
    ...(s.seaWarnings && { seaWarnings: s.seaWarnings }),
    // The flattened terrain: a new map object, so the plan checks run again.
    ...(s.terrain && state.map && { map: { ...state.map, terrain: s.terrain } }),
    ...(s.fleet && { fleet: s.fleet }),
    ...(s.contracts && { contracts: s.contracts }),
    ...(finance && { finance }),
  });
});
