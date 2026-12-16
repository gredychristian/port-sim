// Zustand store fed by snapshots from bridge/.
//
// Snapshots arrive about 20 times per second. React only needs the short
// numbers for the HUD, and re-rendering 20 times per second is wasteful,
// so the store updates at most 4 times per second (docs/architecture.md
// section 5), except right away when the speed changes.
import { create } from 'zustand';
import { getSelectedId, onSelection } from '../bridge/selection';
import { onFullState, onSnapshot } from '../bridge/simClient';
import type { Speed } from '../shared/protocol';
import type { GameStartDate } from '../shared/time';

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
}));

onSelection((selectedId) => useGameStore.setState({ selectedId }));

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
  });
});

onSnapshot((s) => {
  const now = performance.now();
  const speedChanged = s.speed !== useGameStore.getState().speed;
  if (!speedChanged && now - lastUpdate < UI_UPDATE_MS) return;
  lastUpdate = now;
  useGameStore.setState({
    gameTime: s.gameTime,
    speed: s.speed,
    ...(s.speed !== 0 && { lastRunningSpeed: s.speed }),
    money: s.money,
    reputation: s.reputation,
  });
});
