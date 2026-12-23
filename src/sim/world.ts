// World object: the whole game state. Lives only in the worker.
// For now it holds the clock, money, structures, the road graph and the
// vehicles on it, containers, yard blocks, ships, units (the equipment the
// player owns), equipment orders, the job queue, the KPI of the finished
// ship visits, the ledger, the contracts, the equipment incidents
// (breakdowns, accidents), the reputation with the Career lose state, and
// the weather with its own random numbers.
import {
  DEFAULT_SPEED,
  type ContainerChange,
  type PathWarning,
  type SeaWarning,
  type SimEvent,
  type Speed,
} from '../shared/protocol';
import { gameMapOf } from '../shared/map';
import { buildRoadGraph, type RoadGraph } from '../shared/roadGraph';
import { SECONDS_PER_HOUR } from '../shared/time';
import type {
  ContractsState,
  EquipmentOrder,
  GameMode,
  GameOverReason,
  Incident,
  Job,
  GameMap,
  LedgerEntry,
  RulesData,
  Ship,
  ShipVisit,
  Structure,
  Unit,
  WeatherNow,
  YardBlock,
} from '../shared/types';
import rulesJson from '../data/rules.json';
import type { DebugTrucks } from './debugTrucks';
import { ContainerStore } from './containerStore';
import { getMapPreset } from './maps';
import type { PerfState } from './perf';
import type { SeaCache } from './sea';
import { PRICES } from './prices';
import { Rng } from './rng';
import type { QuayTrip } from './quayTraffic';
import type { YardTrip } from './yardTraffic';
import { createTraffic, type TrafficState, type Vehicle } from './systems/vehicles';
import { newWeather, weatherSeed } from './systems/weather';

const rules: RulesData = rulesJson;

/** gameTime of the first contract offer of a new game (rules.json contracts.firstOfferH). */
export const FIRST_OFFER_AT = Math.round(rules.contracts.firstOfferH * SECONDS_PER_HOUR);

export interface World {
  mapId: string;
  // The map: its preset (src/data/maps, made by tools/geo) with a terrain of
  // its own, which flattened build areas change (sim/build.ts): a new
  // GameMap object then. null = no preset with mapId (a test world sets one).
  map: GameMap | null;
  terrainChanged: boolean; // send the terrain in the next snapshot
  sea: SeaCache | null; // the sea grid and places at sea (sim/sea.ts), made when needed, never saved
  mode: GameMode;
  seed: number;
  rng: Rng; // the only source of random numbers in the sim
  gameTime: number; // whole game seconds since start
  step: number; // number of sim steps run so far
  speed: Speed;
  money: number; // whole rupiah; starts at prices.json startingMoney
  ledger: LedgerEntry[]; // money in and out per game day and kind, oldest first (systems/economy.ts)
  opCostDue: number; // running cost (rupiah, may be a fraction) not paid yet: paid every game hour
  financeChanged: boolean; // send the ledger summed up in the next snapshot
  reputation: number; // 0..100 (systems/reputation.ts); starts at rules.json reputation.start
  reputationLowSince: number | null; // Career: gameTime it went below warnBelow; null while not low
  reputationWarnedMonths: number; // Career: monthly reminders sent since reputationLowSince
  gameOver: GameOverReason | null; // Career: the game was lost (bankrupt, or license revoked)
  weather: WeatherNow; // the weather now and the next spell (systems/weather.ts)
  weatherRng: Rng; // the weather's own random numbers, seeded from the seed (saved with the weather)
  upgrades: Record<string, number>; // terminal upgrades bought: id -> level (sim/upgrades.ts)
  nextId: number; // single counter for every object ID
  // Default names (sim/naming.ts): the last number given per kind ("hmc",
  // "quay") or ship class ("ship:feeder-1000"). Only goes up: never reused.
  nameCounters: Record<string, number>;
  structures: Structure[]; // built by the design mode (applyPlan)
  structuresChanged: boolean; // send all structures in the next snapshot
  roadGraph: RoadGraph; // built from the structures (nav/roadGraph.ts), never saved
  pathWarnings: PathWarning[]; // quays, yard blocks, gates no road reaches
  pathWarningsChanged: boolean; // send all path warnings in the next snapshot
  seaWarnings: SeaWarning[]; // quays ships cannot reach from the map edge (sim/sea.ts)
  seaWarningsChanged: boolean; // send all sea warnings in the next snapshot
  vehicles: Vehicle[]; // on the road graph, in id order (systems/vehicles.ts)
  traffic: TrafficState; // reservations and route cache of the road graph, never saved
  quayTrips: Map<number, QuayTrip>; // terminal trucks driving on quays, by unit id (sim/quayTraffic.ts), never saved
  yardTrips: Map<number, YardTrip>; // trucks in the truck lanes of new container yards, by vehicle id (sim/yardTraffic.ts), never saved
  yardTripsFound: boolean; // the trucks in the yards got their trips after load (sim/yardTraffic.ts findTrips)
  debugTrucks: DebugTrucks | null; // dev tool only: trucks between gate and yard
  yardBlocks: YardBlock[];
  containers: ContainerStore; // with an index of the yard stacks, never saved (sim/containerStore.ts)
  ships: Ship[]; // in id order (systems/ships.ts)
  units: Unit[]; // equipment the player owns, in id order (systems/units.ts, systems/tugs.ts)
  orders: EquipmentOrder[]; // bought equipment still to be sent (systems/deliveries.ts)
  jobs: Job[]; // the job queue: container moves, in id order (systems/jobs.ts)
  visits: ShipVisit[]; // KPI of the finished ship visits, oldest first (sim/kpi.ts)
  contracts: ContractsState; // offers, accepted contracts, closed ones (systems/contracts.ts)
  contractsKey: string; // the contracts sent in the last snapshot (JSON), to send them only when they changed
  incidents: Incident[]; // breakdowns and work accidents, oldest first (systems/maintenance.ts)
  fleetKey: string; // the fleet sent in the last snapshot (JSON), to send it only when it changed
  containerChanges: ContainerChange[]; // since the last snapshot
  events: SimEvent[]; // since the last snapshot
  perf: PerfState | null; // dev perf test only (?perf=1)
}

/** A new game's map from the preset with this id, or null when there is none. */
export function presetMap(mapId: string): GameMap | null {
  const preset = getMapPreset(mapId);
  return preset ? gameMapOf(preset) : null;
}

export function createWorld(opts: { mapId: string; mode: GameMode; seed: number }): World {
  const roadGraph = buildRoadGraph([], [], 0);
  const weatherRng = new Rng(weatherSeed(opts.seed));
  const weather = newWeather(weatherRng);
  return {
    mapId: opts.mapId,
    map: presetMap(opts.mapId),
    terrainChanged: false,
    sea: null,
    mode: opts.mode,
    seed: opts.seed,
    rng: new Rng(opts.seed),
    gameTime: 0,
    step: 0,
    speed: DEFAULT_SPEED, // GDD 3.2: the game starts at 60x
    money: PRICES.startingMoney,
    ledger: [],
    opCostDue: 0,
    financeChanged: false,
    reputation: rules.reputation.start,
    reputationLowSince: null,
    reputationWarnedMonths: 0,
    gameOver: null,
    weather,
    weatherRng,
    upgrades: {},
    nextId: 1,
    nameCounters: {},
    structures: [],
    structuresChanged: false,
    roadGraph,
    pathWarnings: [],
    pathWarningsChanged: false,
    seaWarnings: [],
    seaWarningsChanged: false,
    vehicles: [],
    traffic: createTraffic(roadGraph),
    quayTrips: new Map(),
    yardTrips: new Map(),
    yardTripsFound: false,
    debugTrucks: null,
    yardBlocks: [],
    containers: new ContainerStore(),
    ships: [],
    units: [],
    orders: [],
    jobs: [],
    visits: [],
    contracts: { offers: [], active: [], history: [], nextOfferAt: FIRST_OFFER_AT },
    contractsKey: '',
    incidents: [],
    fleetKey: '',
    containerChanges: [],
    events: [],
    perf: null,
  };
}
