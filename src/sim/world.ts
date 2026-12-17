// World object: the whole game state. Lives only in the worker.
// For now it holds the clock, money, structures, the road graph,
// containers, and yard blocks; later tasks add units, ships, and so on.
import type { ContainerChange, PathWarning, SimEvent, Speed } from '../shared/protocol';
import { buildRoadGraph, type RoadGraph } from '../shared/roadGraph';
import type {
  Container,
  GameMode,
  MapPreset,
  RulesData,
  Structure,
  YardBlock,
} from '../shared/types';
import rulesJson from '../data/rules.json';
import { getMapPreset } from './maps';
import type { PerfState } from './perf';
import { Rng } from './rng';

const rules: RulesData = rulesJson;

export interface World {
  mapId: string;
  map: MapPreset | null; // read-only map data; null until the preset is built (tools/build-map)
  mode: GameMode;
  seed: number;
  rng: Rng; // the only source of random numbers in the sim
  gameTime: number; // whole game seconds since start
  step: number; // number of sim steps run so far
  speed: Speed;
  money: number; // whole money units; starts at rules.json startingMoney
  reputation: number; // 0..100, filled by the reputation system later
  nextId: number; // single counter for every object ID
  structures: Structure[]; // built by the design mode (applyPlan)
  structuresChanged: boolean; // send all structures in the next snapshot
  roadGraph: RoadGraph; // built from the structures (nav/roadGraph.ts), never saved
  pathWarnings: PathWarning[]; // quays, yard blocks, gates no road reaches
  pathWarningsChanged: boolean; // send all path warnings in the next snapshot
  yardBlocks: YardBlock[];
  containers: Map<number, Container>;
  containerChanges: ContainerChange[]; // since the last snapshot
  events: SimEvent[]; // since the last snapshot
  perf: PerfState | null; // dev perf test only (?perf=1)
}

export function createWorld(opts: { mapId: string; mode: GameMode; seed: number }): World {
  return {
    mapId: opts.mapId,
    map: getMapPreset(opts.mapId),
    mode: opts.mode,
    seed: opts.seed,
    rng: new Rng(opts.seed),
    gameTime: 0,
    step: 0,
    speed: 1, // GDD 3.2: the game starts at 1x
    money: rules.startingMoney,
    reputation: 0,
    nextId: 1,
    structures: [],
    structuresChanged: false,
    roadGraph: buildRoadGraph([], [], 0),
    pathWarnings: [],
    pathWarningsChanged: false,
    yardBlocks: [],
    containers: new Map(),
    containerChanges: [],
    events: [],
    perf: null,
  };
}
