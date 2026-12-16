// Zustand store fed by snapshots from bridge/.
//
// Snapshots arrive about 20 times per second. React only needs the short
// numbers for the HUD, and re-rendering 20 times per second is wasteful,
// so the store updates at most 4 times per second (docs/architecture.md
// section 5), except right away when the speed or the structures change.
//
// The design mode's plan also lives here (GDD 4.5): the sim knows nothing
// about it until the player approves it. Its actions are in design.ts.
import { create } from 'zustand';
import { isDesignMode, onDesignMode } from '../bridge/design';
import { getSelectedId, onSelection } from '../bridge/selection';
import { onFullState, onSnapshot } from '../bridge/simClient';
import type { Plan } from '../shared/plan';
import type { Speed } from '../shared/protocol';
import type { GameStartDate } from '../shared/time';
import type {
  BuildRules,
  ContainerFlow,
  MapPreset,
  ShipClass,
  Structure,
  Vec2,
} from '../shared/types';

/** What a left click on the design view does: select, or draw one kind of object. */
export type PlanTool = 'select' | 'quay' | 'trestle' | 'yardBlock' | 'testBox';

/** How the direction of a drawn side snaps: 15 degree steps, or the typed angle. */
export type AngleMode = 'step' | 'fixed';

/** What is selected in the design view: a plan item, or a built structure. */
export type PlanSelection =
  { kind: 'item'; key: number } | { kind: 'structure'; id: number } | null;

export interface GameState {
  startDate: GameStartDate | null; // null until the sim has started
  perf: boolean; // perf test mode (?perf=1)
  attribution: string[]; // map data sources, shown in a corner
  containerCount: number;
  gameTime: number;
  speed: Speed;
  lastRunningSpeed: Exclude<Speed, 0>; // speed to resume at after pause
  money: number;
  reputation: number;
  selectedId: number | null; // object picked in the 3D view (render/ sets it via bridge/)

  // ---- World data the design mode checks plans against ----
  map: MapPreset | null;
  buildRules: BuildRules | null; // null until the sim has started
  shipClasses: ShipClass[];
  structures: Structure[];

  // ---- Design mode ----
  designMode: boolean; // mirror of bridge/design.ts
  plan: Plan;
  planTool: PlanTool;
  planSelection: PlanSelection;
  draftPoints: Vec2[]; // corners clicked so far for the rectangle being drawn (0 to 2)
  hover: Vec2 | null; // ground point under the cursor in the design view
  angleMode: AngleMode;
  fixedAngleDeg: number; // typed angle of the drawn side, degrees, 0 = east, counter-clockwise
  yardUse: ContainerFlow; // use of the next yard block drawn
  planBusy: boolean; // waiting for the sim's answer to Setujui
  planMessage: string | null; // why the sim rejected the last Setujui
}

export const useGameStore = create<GameState>()(() => ({
  startDate: null,
  perf: false,
  attribution: [],
  containerCount: 0,
  gameTime: 0,
  speed: 1,
  lastRunningSpeed: 1,
  money: 0,
  reputation: 0,
  selectedId: getSelectedId(),
  map: null,
  buildRules: null,
  shipClasses: [],
  structures: [],
  designMode: isDesignMode(),
  plan: { items: [] },
  planTool: 'select',
  planSelection: null,
  draftPoints: [],
  hover: null,
  angleMode: 'step',
  fixedAngleDeg: 0,
  yardUse: 'import',
  planBusy: false,
  planMessage: null,
}));

onSelection((selectedId) => useGameStore.setState({ selectedId }));
onDesignMode((designMode) => useGameStore.setState({ designMode }));

const UI_UPDATE_MS = 250; // at most 4 updates per second
let lastUpdate = -Infinity;

onFullState((full) => {
  useGameStore.setState({
    startDate: full.startDate,
    perf: full.perf,
    attribution: full.map?.attribution ?? [],
    containerCount: full.containers.length,
    gameTime: full.gameTime,
    speed: full.speed,
    ...(full.speed !== 0 && { lastRunningSpeed: full.speed }),
    money: full.money,
    reputation: full.reputation,
    map: full.map,
    buildRules: full.buildRules,
    shipClasses: full.shipClasses,
    structures: full.structures,
    // A new world (start or load): the old plan means nothing there.
    plan: { items: [] },
    planSelection: null,
    draftPoints: [],
    planMessage: null,
  });
});

onSnapshot((s) => {
  const now = performance.now();
  const speedChanged = s.speed !== useGameStore.getState().speed;
  // Structures come only in the snapshot right after a change: never skip it.
  if (!speedChanged && !s.structures && now - lastUpdate < UI_UPDATE_MS) return;
  lastUpdate = now;
  useGameStore.setState({
    gameTime: s.gameTime,
    speed: s.speed,
    ...(s.speed !== 0 && { lastRunningSpeed: s.speed }),
    money: s.money,
    reputation: s.reputation,
    ...(s.structures && { structures: s.structures }),
  });
});
