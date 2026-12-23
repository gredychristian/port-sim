// Save and load the World as JSON (docs/architecture.md section 10).
//
// A save holds data only. Things that can be computed again (road graph,
// path warnings, yard blocks, route cache, meshes) are rebuilt after load.
//
// For now the save holds what World already has: the map's terrain
// (flattened build areas change it; Int16 decimeters as base64), clock,
// seed, RNG state,
// speed, ID counter, money, reputation, structures, ships, units (the
// equipment the player owns), equipment orders, containers, the job
// queue, the KPI of the finished ship visits, the ledger with the
// running cost not paid yet, the contracts (offers, accepted, closed,
// and when the next offer comes), the equipment incidents (breakdowns,
// work accidents), the reputation with its low streak, whether the
// Career game was lost, and the weather with the state of its own random
// numbers. Later tasks add more (raise SAVE_VERSION and add a migration
// when they do). Vehicles are not saved: a land unit on its way,
// or a cargo owner's truck (its job keeps where it is), finds the road
// again after load (systems/units.ts, systems/jobs.ts). One driving off
// the road to its spot keeps the spot (units[].parkAt, jobs[].truckTo,
// since version 24) and goes on from where it is. The sea grid and
// the places at sea are made again from the terrain (sim/sea.ts). The dev perf test
// (?perf=1) is not saved: a loaded game never starts in perf mode.
import { SPEEDS, type Speed } from '../../shared/protocol';
import type {
  ChassisSlot,
  Container,
  CraneKey,
  CraneMotion,
  ContainerFlow,
  ContainerLoc,
  Contract,
  ContractOffer,
  ContractOutcome,
  ContractRecord,
  ContractsState,
  ContractTerms,
  CraneTally,
  EquipmentOrder,
  FaultKind,
  GameMode,
  GameOverReason,
  Hatch,
  HatchState,
  Incident,
  Job,
  JobKind,
  JobStage,
  LedgerEntry,
  LedgerKind,
  ReputationState,
  Ship,
  ShipState,
  ShipVisit,
  RoadShape,
  Structure,
  StructureType,
  TugTask,
  Unit,
  UnitPost,
  UnitState,
  Vec2,
  WeatherNow,
  WeatherSpell,
  WeatherState,
  YardBlockShape,
  YardKey,
  YardMotion,
  YardStack,
} from '../../shared/types';
import { isShipSlot } from '../../shared/shipStowage';
import { decodeHeights, encodeHeights } from '../../shared/terrain/heightmap';
import { checkName } from '../../shared/naming';
import { yardBlocksOf } from '../build';
import { ContainerStore } from '../containerStore';
import { equipmentItem } from '../equipment';
import { getMapPreset } from '../maps';
import { updateSeaWarnings } from '../sea';
import { rebuildRoadGraph, updatePathWarnings } from '../nav/roadGraph';
import { Rng } from '../rng';
import { shipClassOf } from '../systems/ships';
import { LEDGER_KINDS } from '../systems/economy';
import { createWorld, type World } from '../world';
import { migrate, type RawSave } from './migrations';

export const SAVE_FORMAT = 'port-sim-save';

/** Raise this every time the save shape changes, and add a migration. */
export const SAVE_VERSION = 32;

/** The saved terrain (shared/terrain/heightmap.ts encodeHeights). */
export interface TerrainSave {
  size: number;
  heightsDm: string;
}

/** The saved weather: the weather now and the state of its own random numbers. */
export type WeatherSave = WeatherNow & { rngState: number };

/** The save file, version SAVE_VERSION. */
export interface SaveData {
  format: typeof SAVE_FORMAT;
  version: number;
  gameVersion: string; // from package.json, for information only
  savedAtReal: string; // real date and time of saving (ISO 8601), for information only
  mapId: string;
  terrain: TerrainSave | null; // since version 18; null = a world without a map
  mode: GameMode;
  seed: number;
  rngState: number;
  gameTime: number;
  step: number;
  speed: Speed;
  nextId: number;
  nameCounters: Record<string, number>; // since version 19: the last default name number per kind
  economy: { money: number; ledger: LedgerEntry[]; opCostDue: number }; // ledger, opCostDue since 10
  reputation: ReputationState; // lowSince, warnedMonths since 13
  gameOver: GameOverReason | null; // since version 13
  weather: WeatherSave; // since version 14
  upgrades: Record<string, number>; // since version 15 (a list of ids); id -> level since 16
  structures: Structure[]; // since version 2; yard blocks since 3; roads and gates since 4; curved roads since 17; kind and name since 19
  ships: Ship[]; // since version 5; kind since 19; hatches since 20 (cover stacks on the quay since 21); tally.movedAt since 25; cargo.nextAt since 26
  units: Unit[]; // since version 6 (tugboats); any equipment with a post since 7; kind and name since 19; parkAt and movedAt since 24
  orders: EquipmentOrder[]; // since version 7
  containers: Container[]; // since version 8; a 20 ft container is never high cube since 25
  jobs: Job[]; // since version 8; toShip.deck since 20; truckTo since 24
  visits: ShipVisit[]; // since version 9
  contracts: ContractsState; // since version 11; shipName only on accepted ones since 19
  incidents: Incident[]; // since version 12
}

/** Turns World into save data. savedAtReal is passed in so tests get the same output. */
export function toSaveData(w: World, savedAtReal: string): SaveData {
  return {
    format: SAVE_FORMAT,
    version: SAVE_VERSION,
    gameVersion: __APP_VERSION__,
    savedAtReal,
    mapId: w.mapId,
    terrain: w.map ? { size: w.map.terrain.size, heightsDm: encodeHeights(w.map.terrain) } : null,
    mode: w.mode,
    seed: w.seed,
    rngState: w.rng.getState(),
    gameTime: w.gameTime,
    step: w.step,
    speed: w.speed,
    nextId: w.nextId,
    nameCounters: checkNameCounters(w.nameCounters),
    economy: {
      money: w.money,
      ledger: w.ledger.map((e, i) => checkLedgerEntry(e, `economy.ledger[${i}]`)),
      opCostDue: w.opCostDue,
    },
    reputation: {
      value: w.reputation,
      lowSince: w.reputationLowSince,
      warnedMonths: w.reputationWarnedMonths,
    },
    gameOver: w.gameOver,
    weather: checkWeather({ ...w.weather, rngState: w.weatherRng.getState() }),
    upgrades: checkUpgrades(w.upgrades),
    structures: w.structures,
    // Through the load checks: the fields come out in the order of their
    // type, whatever order the sim set them in, so save, load, and save
    // again give the same JSON.
    ships: w.ships.map((s, i) => checkShip(s, `ships[${i}]`)),
    units: w.units.map((u, i) => checkUnit(u, `units[${i}]`)),
    orders: w.orders.map((o, i) => checkOrder(o, `orders[${i}]`)),
    containers: [...w.containers.values()].map((c, i) => checkContainer(c, `containers[${i}]`)),
    jobs: w.jobs.map((j, i) => checkJob(j, `jobs[${i}]`)),
    visits: w.visits.map((v, i) => checkVisit(v, `visits[${i}]`)),
    contracts: checkContracts(w.contracts),
    incidents: w.incidents.map((v, i) => checkIncident(v, `incidents[${i}]`)),
  };
}

/** World as a save file (JSON text). */
export function saveWorld(w: World, savedAtReal: string): string {
  return JSON.stringify(toSaveData(w, savedAtReal));
}

/** Builds a new World from a save file. Throws an error with a readable message if it is invalid. */
export function loadWorld(json: string): World {
  const data = parseSave(json);
  const w = createWorld({ mapId: data.mapId, mode: data.mode, seed: data.seed });
  w.rng = new Rng(data.rngState);
  w.gameTime = data.gameTime;
  w.step = data.step;
  w.speed = data.speed;
  w.nextId = data.nextId;
  w.nameCounters = data.nameCounters;
  w.money = data.economy.money;
  w.ledger = data.economy.ledger;
  w.opCostDue = data.economy.opCostDue;
  w.reputation = data.reputation.value;
  w.reputationLowSince = data.reputation.lowSince;
  w.reputationWarnedMonths = data.reputation.warnedMonths;
  w.gameOver = data.gameOver;
  const { rngState: weatherRngState, ...weather } = data.weather;
  w.weather = weather;
  w.weatherRng = new Rng(weatherRngState);
  w.upgrades = data.upgrades;
  w.structures = data.structures;
  w.ships = data.ships;
  w.units = data.units;
  w.orders = data.orders;
  w.containers = new ContainerStore(data.containers); // the yard stack index is built again
  w.jobs = data.jobs;
  w.visits = data.visits;
  w.contracts = data.contracts;
  w.incidents = data.incidents;
  if (data.terrain) {
    const terrain = decodeHeights(data.terrain.heightsDm, data.terrain.size);
    // A map this game has no preset for (a test map): only its terrain.
    w.map = w.map
      ? { ...w.map, terrain }
      : {
          id: data.mapId,
          name: data.mapId,
          sizeM: terrain.extentM,
          terrain,
          roads: [],
          attribution: [],
        };
  }
  w.yardBlocks = yardBlocksOf(w.structures);
  rebuildRoadGraph(w);
  updatePathWarnings(w, { events: false });
  updateSeaWarnings(w, { events: false });
  return w;
}

/**
 * loadWorld for the game (sim/api.ts): also refuses a save whose map this
 * game version does not have (tests load saves of small test maps).
 */
export function loadPlayableWorld(json: string): World {
  const w = loadWorld(json);
  if (getMapPreset(w.mapId) === null) {
    throw new Error(`Peta "${w.mapId}" di file save ini tidak ada di versi game ini.`);
  }
  return w;
}

/** Reads, migrates, and checks a save file. */
export function parseSave(json: string): SaveData {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new Error('File save rusak: bukan JSON yang valid.');
  }
  if (!isObject(raw) || raw.format !== SAVE_FORMAT) {
    throw new Error('Ini bukan file save port-sim.');
  }
  const version = raw.version;
  if (!isWholeNumber(version) || version < 1) {
    throw new Error('File save rusak: versi tidak dikenal.');
  }
  if (version > SAVE_VERSION) {
    throw new Error(
      `File save ini dari versi game yang lebih baru (save versi ${version}, game ini versi ${SAVE_VERSION}).`,
    );
  }
  const data = check(migrate(raw, SAVE_VERSION));
  checkShipSlots(data);
  return data;
}

/** The saved terrain: a square of heights that decodes (or null). */
function checkTerrain(v: unknown, bad: (field: string) => never): TerrainSave | null {
  if (v === null) return null;
  if (!isObject(v) || !isWholeNumber(v.size) || v.size < 2 || typeof v.heightsDm !== 'string') {
    return bad('terrain');
  }
  try {
    decodeHeights(v.heightsDm, v.size);
  } catch {
    return bad('terrain.heightsDm');
  }
  return { size: v.size, heightsDm: v.heightsDm };
}

const MODES: readonly GameMode[] = ['sandbox', 'career'];
const GAME_OVER_REASONS: readonly GameOverReason[] = ['bankrupt', 'reputation'];
// Every structure is a rectangle with these fields; only the type differs,
// a yard block also has its use, and a road whether it is one-way (and
// its bend point when curved, since version 17).
const STRUCTURE_TYPES: readonly StructureType[] = [
  'testBox',
  'quay',
  'trestle',
  'yardBlock',
  'road',
  'gate',
  'truckPool', // since version 27
];
const YARD_USES: readonly ContainerFlow[] = ['import', 'export'];

/** Checks every field of a version SAVE_VERSION save. */
function check(s: RawSave): SaveData {
  const bad = (field: string): never => {
    throw new Error(`File save rusak: isi "${field}" tidak valid.`);
  };
  const whole = (v: unknown, field: string, min = 0): number =>
    isWholeNumber(v) && v >= min ? v : bad(field);
  const text = (v: unknown, field: string): string => (typeof v === 'string' ? v : bad(field));

  const economy = isObject(s.economy) ? s.economy : bad('economy');
  const reputation = isObject(s.reputation) ? s.reputation : bad('reputation');
  const money = isWholeNumber(economy.money) ? economy.money : bad('economy.money');
  const ledger = Array.isArray(economy.ledger)
    ? economy.ledger.map((v, i) => checkLedgerEntry(v, `economy.ledger[${i}]`))
    : bad('economy.ledger');
  const opCostDue = whole(economy.opCostDue, 'economy.opCostDue');
  const rep =
    typeof reputation.value === 'number' && reputation.value >= 0 && reputation.value <= 100
      ? reputation.value
      : bad('reputation.value');
  const lowSince =
    reputation.lowSince === null ? null : whole(reputation.lowSince, 'reputation.lowSince');
  const warnedMonths = whole(reputation.warnedMonths, 'reputation.warnedMonths');
  const gameOver =
    s.gameOver === null || GAME_OVER_REASONS.includes(s.gameOver as GameOverReason)
      ? (s.gameOver as GameOverReason | null)
      : bad('gameOver');

  return {
    format: SAVE_FORMAT,
    version: SAVE_VERSION,
    gameVersion: text(s.gameVersion, 'gameVersion'),
    savedAtReal: text(s.savedAtReal, 'savedAtReal'),
    mapId: text(s.mapId, 'mapId'),
    terrain: checkTerrain(s.terrain, bad),
    mode: MODES.includes(s.mode as GameMode) ? (s.mode as GameMode) : bad('mode'),
    seed: whole(s.seed, 'seed', Number.MIN_SAFE_INTEGER),
    rngState: whole(s.rngState, 'rngState'),
    gameTime: whole(s.gameTime, 'gameTime'),
    step: whole(s.step, 'step'),
    speed: SPEEDS.includes(s.speed as Speed) ? (s.speed as Speed) : bad('speed'),
    nextId: whole(s.nextId, 'nextId', 1),
    nameCounters: checkNameCounters(s.nameCounters),
    economy: { money, ledger, opCostDue },
    reputation: { value: rep, lowSince, warnedMonths },
    gameOver,
    weather: checkWeather(s.weather),
    upgrades: checkUpgrades(s.upgrades),
    structures: Array.isArray(s.structures)
      ? s.structures.map((v, i) => checkStructure(v, `structures[${i}]`))
      : bad('structures'),
    ships: Array.isArray(s.ships)
      ? s.ships.map((v, i) => checkShip(v, `ships[${i}]`))
      : bad('ships'),
    units: Array.isArray(s.units)
      ? s.units.map((v, i) => checkUnit(v, `units[${i}]`))
      : bad('units'),
    orders: Array.isArray(s.orders)
      ? s.orders.map((v, i) => checkOrder(v, `orders[${i}]`))
      : bad('orders'),
    containers: Array.isArray(s.containers)
      ? s.containers.map((v, i) => checkContainer(v, `containers[${i}]`))
      : bad('containers'),
    jobs: Array.isArray(s.jobs) ? s.jobs.map((v, i) => checkJob(v, `jobs[${i}]`)) : bad('jobs'),
    visits: Array.isArray(s.visits)
      ? s.visits.map((v, i) => checkVisit(v, `visits[${i}]`))
      : bad('visits'),
    contracts: checkContracts(s.contracts),
    incidents: Array.isArray(s.incidents)
      ? s.incidents.map((v, i) => checkIncident(v, `incidents[${i}]`))
      : bad('incidents'),
  };
}

/**
 * Containers on board stand in a slot of their ship (shared/shipStowage.ts),
 * one per slot: the ship must be in the game, and its class known.
 */
function checkShipSlots(data: SaveData): void {
  const ships = new Map(data.ships.map((s) => [s.id, s]));
  const taken = new Set<string>();
  data.containers.forEach((c, i) => {
    if (c.loc.at !== 'ship') return;
    const { shipId, bay, row, tier } = c.loc;
    const cls = shipClassOf(ships.get(shipId)?.classId ?? '');
    const field = `containers[${i}].loc`;
    if (!cls || !isShipSlot(cls.stowage, bay, row, tier, c.size)) {
      throw new Error(`File save rusak: isi "${field}" tidak valid.`);
    }
    // A 40 ft container takes both 20 ft columns of its stack.
    const cols = c.size === 40 ? [bay, bay + 1] : [bay];
    for (const b of cols) {
      const k = `${shipId}:${b}:${row}:${tier}`;
      if (taken.has(k)) throw new Error(`File save rusak: isi "${field}" bertumpuk.`);
      taken.add(k);
    }
  });
}

/** Checks the saved default name counters (key -> last whole number given), keys sorted. */
function checkNameCounters(v: unknown): Record<string, number> {
  const { bad, whole } = fieldChecks('nameCounters');
  if (!isObject(v)) return bad('');
  const out: Record<string, number> = {};
  for (const key of Object.keys(v).sort()) out[key] = whole(v[key], `.${key}`, 1);
  return out;
}

/** A saved name: what renameEntity would keep (trimmed, not empty, not too long). */
function savedName(v: unknown, name: string, bad: (name: string) => never): string {
  if (typeof v !== 'string') return bad(name);
  const checked = checkName(v);
  return checked.ok && checked.name === v ? v : bad(name);
}

/** Checks the saved terminal upgrade levels (id -> whole level of at least 1), keys sorted. */
function checkUpgrades(v: unknown): Record<string, number> {
  const { bad, whole } = fieldChecks('upgrades');
  if (!isObject(v)) return bad('');
  const out: Record<string, number> = {};
  for (const id of Object.keys(v).sort()) out[id] = whole(v[id], `.${id}`, 1);
  return out;
}

const WEATHER_STATES: readonly WeatherState[] = ['calm', 'rain', 'windy', 'storm'];

/** Checks the saved weather and copies its known fields, in the order of its type. */
function checkWeather(v: unknown): WeatherSave {
  const { bad, whole } = fieldChecks('weather');
  if (!isObject(v)) return bad('');
  const state = (n: unknown, name: string): WeatherState =>
    WEATHER_STATES.includes(n as WeatherState) ? (n as WeatherState) : bad(name);
  const next = isObject(v.next) ? v.next : bad('.next');
  const spell: WeatherSpell = {
    state: state(next.state, '.next.state'),
    windMs: whole(next.windMs, '.next.windMs', 0),
    durationS: whole(next.durationS, '.next.durationS', 1),
  };
  return {
    state: state(v.state, '.state'),
    windMs: whole(v.windMs, '.windMs', 0),
    since: whole(v.since, '.since', 0),
    until: whole(v.until, '.until', 0),
    next: spell,
    warned: typeof v.warned === 'boolean' ? v.warned : bad('.warned'),
    rngState: whole(v.rngState, '.rngState', 0),
  };
}

const FAULT_KINDS: readonly FaultKind[] = ['breakdown', 'accident'];

/** Checks one saved breakdown or accident and copies its known fields. */
function checkIncident(v: unknown, field: string): Incident {
  const { bad, whole, text } = fieldChecks(field);
  if (!isObject(v)) return bad('');
  const condition = v.condition;
  return {
    kind: FAULT_KINDS.includes(v.kind as FaultKind) ? (v.kind as FaultKind) : bad('.kind'),
    unitId: whole(v.unitId, '.unitId', 1),
    equipmentId: text(v.equipmentId, '.equipmentId'),
    at: whole(v.at, '.at', 0),
    condition:
      typeof condition === 'number' && condition >= 0 && condition <= 1
        ? condition
        : bad('.condition'),
    fine: whole(v.fine, '.fine', 0),
  };
}

const OUTCOMES: readonly ContractOutcome[] = ['met', 'late', 'missed'];

/** Checks the saved contracts and copies their known fields. */
function checkContracts(v: unknown): ContractsState {
  const bad = (name: string): never => {
    throw new Error(`File save rusak: isi "contracts${name}" tidak valid.`);
  };
  if (!isObject(v)) return bad('');
  const list = <T>(x: unknown, name: string, each: (e: unknown, field: string) => T): T[] =>
    Array.isArray(x) ? x.map((e, i) => each(e, `contracts.${name}[${i}]`)) : bad(`.${name}`);
  return {
    offers: list(v.offers, 'offers', checkOffer),
    active: list(v.active, 'active', checkContract),
    history: list(v.history, 'history', checkContractRecord),
    nextOfferAt:
      isWholeNumber(v.nextOfferAt) && v.nextOfferAt >= 0 ? v.nextOfferAt : bad('.nextOfferAt'),
  };
}

/** Field checks for one saved object: throw with the field's name when invalid. */
function fieldChecks(field: string) {
  const bad = (name: string): never => {
    throw new Error(`File save rusak: isi "${field}${name}" tidak valid.`);
  };
  const whole = (n: unknown, name: string, min: number): number =>
    isWholeNumber(n) && n >= min ? n : bad(name);
  const text = (n: unknown, name: string): string => (typeof n === 'string' ? n : bad(name));
  return { bad, whole, text };
}

/** Checks the terms of a saved offer or contract, in the order of the ContractTerms type. */
function checkTerms(v: RawSave, field: string): ContractTerms {
  const { bad, whole, text } = fieldChecks(field);
  const perBox = isObject(v.stevedoringPerBox) ? v.stevedoringPerBox : bad('.stevedoringPerBox');
  const sla = isObject(v.sla) ? v.sla : bad('.sla');
  return {
    lineId: text(v.lineId, '.lineId'),
    classId: text(v.classId, '.classId'),
    arriveAt: whole(v.arriveAt, '.arriveAt', 0),
    importTeu: whole(v.importTeu, '.importTeu', 0),
    exportTeu: whole(v.exportTeu, '.exportTeu', 0),
    stevedoringPerBox: {
      20: whole(perBox[20], '.stevedoringPerBox.20', 0),
      40: whole(perBox[40], '.stevedoringPerBox.40', 0),
    },
    sla: {
      maxWaitS: whole(sla.maxWaitS, '.sla.maxWaitS', 0),
      maxBerthS: whole(sla.maxBerthS, '.sla.maxBerthS', 0),
    },
    latePenaltyPerHour: whole(v.latePenaltyPerHour, '.latePenaltyPerHour', 0),
    missPenalty: whole(v.missPenalty, '.missPenalty', 0),
  };
}

/** Checks one saved contract offer and copies its known fields. */
function checkOffer(v: unknown, field: string): ContractOffer {
  const { bad, whole } = fieldChecks(field);
  if (!isObject(v)) return bad('');
  return {
    ...checkTerms(v, field),
    id: whole(v.id, '.id', 1),
    offeredAt: whole(v.offeredAt, '.offeredAt', 0),
    expiresAt: whole(v.expiresAt, '.expiresAt', 0),
  };
}

/** Checks one saved accepted contract and copies its known fields. */
function checkContract(v: unknown, field: string): Contract {
  const { bad, whole } = fieldChecks(field);
  if (!isObject(v)) return bad('');
  return {
    ...checkTerms(v, field),
    id: whole(v.id, '.id', 1),
    acceptedAt: whole(v.acceptedAt, '.acceptedAt', 0),
    shipId: whole(v.shipId, '.shipId', 1),
    shipName: savedName(v.shipName, '.shipName', bad),
    arrived: typeof v.arrived === 'boolean' ? v.arrived : bad('.arrived'),
  };
}

/** Checks one saved closed contract and copies its known fields. */
function checkContractRecord(v: unknown, field: string): ContractRecord {
  const { bad, whole, text } = fieldChecks(field);
  if (!isObject(v)) return bad('');
  return {
    id: whole(v.id, '.id', 1),
    lineId: text(v.lineId, '.lineId'),
    shipName: text(v.shipName, '.shipName'),
    shipId: whole(v.shipId, '.shipId', 1),
    outcome: OUTCOMES.includes(v.outcome as ContractOutcome)
      ? (v.outcome as ContractOutcome)
      : bad('.outcome'),
    waitedS: whole(v.waitedS, '.waitedS', 0),
    berthS: whole(v.berthS, '.berthS', 0),
    waitOverS: whole(v.waitOverS, '.waitOverS', 0),
    berthOverS: whole(v.berthOverS, '.berthOverS', 0),
    weatherS: whole(v.weatherS, '.weatherS', 0),
    penalty: whole(v.penalty, '.penalty', 0),
    closedAt: whole(v.closedAt, '.closedAt', 0),
  };
}

/** Checks the crane tallies of a ship or a visit. */
function checkCranes(v: unknown, bad: (name: string) => never, name: string): CraneTally[] {
  if (!Array.isArray(v)) return bad(name);
  return v.map((c, i) => {
    const t = isObject(c) ? c : bad(`${name}[${i}]`);
    const n = (x: unknown, f: string, min: number): number =>
      isWholeNumber(x) && x >= min ? x : bad(`${name}[${i}].${f}`);
    return {
      unitId: n(t.unitId, 'unitId', 1),
      moves: n(t.moves, 'moves', 0),
      workS: n(t.workS, 'workS', 0),
    };
  });
}

/** Checks one saved ledger line and copies its known fields. */
function checkLedgerEntry(v: unknown, field: string): LedgerEntry {
  const bad = (name: string): never => {
    throw new Error(`File save rusak: isi "${field}${name}" tidak valid.`);
  };
  if (!isObject(v)) return bad('');
  return {
    day: isWholeNumber(v.day) && v.day >= 0 ? v.day : bad('.day'),
    kind: LEDGER_KINDS.includes(v.kind as LedgerKind) ? (v.kind as LedgerKind) : bad('.kind'),
    amount: isWholeNumber(v.amount) ? v.amount : bad('.amount'),
  };
}

/** Checks one saved ship visit (KPI) and copies its known fields. */
function checkVisit(v: unknown, field: string): ShipVisit {
  const bad = (name: string): never => {
    throw new Error(`File save rusak: isi "${field}${name}" tidak valid.`);
  };
  if (!isObject(v)) return bad('');
  const whole = (n: unknown, name: string, min: number): number =>
    isWholeNumber(n) && n >= min ? n : bad(name);
  const text = (n: unknown, name: string): string => (typeof n === 'string' ? n : bad(name));
  return {
    shipId: whole(v.shipId, '.shipId', 1),
    name: text(v.name, '.name'),
    lineId: text(v.lineId, '.lineId'),
    contractId: whole(v.contractId, '.contractId', 0),
    waitedS: whole(v.waitedS, '.waitedS', 0),
    berthS: whole(v.berthS, '.berthS', 0),
    discharged: whole(v.discharged, '.discharged', 0),
    loaded: whole(v.loaded, '.loaded', 0),
    cranes: checkCranes(v.cranes, bad, '.cranes'),
    leftBerthAt: whole(v.leftBerthAt, '.leftBerthAt', 0),
  };
}

const SIZES: readonly number[] = [20, 40];

/** Checks one saved container and copies its known fields. */
function checkContainer(v: unknown, field: string): Container {
  const bad = (name: string): never => {
    throw new Error(`File save rusak: isi "${field}${name}" tidak valid.`);
  };
  if (!isObject(v)) return bad('');
  const whole = (n: unknown, name: string, min: number): number =>
    isWholeNumber(n) && n >= min ? n : bad(name);
  const text = (n: unknown, name: string): string => (typeof n === 'string' ? n : bad(name));
  const weightT = typeof v.weightT === 'number' && v.weightT >= 0 ? v.weightT : bad('.weightT');
  const c: Container = {
    id: whole(v.id, '.id', 1),
    code: text(v.code, '.code'),
    size: SIZES.includes(v.size as number) ? (v.size as 20 | 40) : bad('.size'),
    highCube: typeof v.highCube === 'boolean' ? v.highCube : bad('.highCube'),
    weightT,
    flow: YARD_USES.includes(v.flow as ContainerFlow) ? (v.flow as ContainerFlow) : bad('.flow'),
    lineId: text(v.lineId, '.lineId'),
    contractId: whole(v.contractId, '.contractId', 0),
    loc: checkLoc(v.loc, bad),
  };
  if (v.arrivedAt !== undefined) c.arrivedAt = whole(v.arrivedAt, '.arrivedAt', 0);
  return c;
}

/** Checks where a saved container is. */
function checkLoc(v: unknown, bad: (name: string) => never): ContainerLoc {
  const l = isObject(v) ? v : bad('.loc');
  const n = (x: unknown, name: string, min: number): number =>
    isWholeNumber(x) && x >= min ? x : bad(`.loc.${name}`);
  switch (l.at) {
    case 'ship':
      return {
        at: 'ship',
        shipId: n(l.shipId, 'shipId', 1),
        bay: n(l.bay, 'bay', 0),
        row: n(l.row, 'row', 0),
        tier: n(l.tier, 'tier', 1),
      };
    case 'yard':
      return {
        at: 'yard',
        blockId: n(l.blockId, 'blockId', 1),
        bay: n(l.bay, 'bay', 0),
        row: n(l.row, 'row', 0),
        tier: n(l.tier, 'tier', 1),
      };
    case 'unit': {
      const loc: ContainerLoc = { at: 'unit', unitId: n(l.unitId, 'unitId', 1) };
      if (l.slot !== undefined) {
        loc.slot = CHASSIS_SLOTS.includes(l.slot as ChassisSlot)
          ? (l.slot as ChassisSlot)
          : bad('.loc.slot');
      }
      return loc;
    }
    case 'gateTruck':
      return { at: 'gateTruck', truckId: n(l.truckId, 'truckId', 1) };
    case 'outside':
      return { at: 'outside' };
    case 'gone':
      return { at: 'gone' };
    default:
      return bad('.loc.at');
  }
}

const JOB_KINDS: readonly JobKind[] = ['discharge', 'pickup', 'receive', 'load'];
const CHASSIS_SLOTS: readonly ChassisSlot[] = ['fore', 'aft'];
const JOB_STAGES: readonly JobStage[] = ['quay', 'toYard', 'yard', 'waiting', 'toBlock', 'out'];

/** Checks one saved job and copies its known fields. */
function checkJob(v: unknown, field: string): Job {
  const bad = (name: string): never => {
    throw new Error(`File save rusak: isi "${field}${name}" tidak valid.`);
  };
  if (!isObject(v)) return bad('');
  const num = (n: unknown, name: string): number =>
    typeof n === 'number' && Number.isFinite(n) ? n : bad(name);
  const whole = (n: unknown, name: string, min: number): number =>
    isWholeNumber(n) && n >= min ? n : bad(name);
  const flag = (n: unknown, name: string): boolean => (typeof n === 'boolean' ? n : bad(name));
  const stack = (s: unknown, name: string): YardStack => {
    if (!isObject(s)) return bad(name);
    return {
      blockId: whole(s.blockId, `${name}.blockId`, 1),
      bay: whole(s.bay, `${name}.bay`, 0),
      row: whole(s.row, `${name}.row`, 0),
    };
  };
  const job: Job = {
    id: whole(v.id, '.id', 1),
    kind: JOB_KINDS.includes(v.kind as JobKind) ? (v.kind as JobKind) : bad('.kind'),
    containerId: whole(v.containerId, '.containerId', 1),
    stage: JOB_STAGES.includes(v.stage as JobStage) ? (v.stage as JobStage) : bad('.stage'),
  };
  // Optional fields, in the order of the Job type.
  if (v.shipId !== undefined) job.shipId = whole(v.shipId, '.shipId', 1);
  if (v.craneId !== undefined) job.craneId = whole(v.craneId, '.craneId', 1);
  if (v.truckId !== undefined) job.truckId = whole(v.truckId, '.truckId', 1);
  if (v.truckSlot !== undefined) {
    job.truckSlot = CHASSIS_SLOTS.includes(v.truckSlot as ChassisSlot)
      ? (v.truckSlot as ChassisSlot)
      : bad('.truckSlot');
  }
  if (v.truckParked !== undefined) job.truckParked = flag(v.truckParked, '.truckParked');
  if (v.truckPos !== undefined) {
    const p = isObject(v.truckPos) ? v.truckPos : bad('.truckPos');
    job.truckPos = { x: num(p.x, '.truckPos.x'), z: num(p.z, '.truckPos.z') };
  }
  if (v.truckHeading !== undefined) job.truckHeading = num(v.truckHeading, '.truckHeading');
  if (v.passedGate !== undefined) job.passedGate = flag(v.passedGate, '.passedGate');
  if (v.truckTo !== undefined) {
    const p = isObject(v.truckTo) ? v.truckTo : bad('.truckTo');
    job.truckTo = { x: num(p.x, '.truckTo.x'), z: num(p.z, '.truckTo.z') };
  }
  if (v.yardUnitId !== undefined) job.yardUnitId = whole(v.yardUnitId, '.yardUnitId', 1);
  if (v.to !== undefined) job.to = stack(v.to, '.to');
  if (v.rehandleTo !== undefined) job.rehandleTo = stack(v.rehandleTo, '.rehandleTo');
  if (v.toShip !== undefined) {
    const t = isObject(v.toShip) ? v.toShip : bad('.toShip');
    job.toShip = {
      bay: whole(t.bay, '.toShip.bay', 0),
      row: whole(t.row, '.toShip.row', 0),
      deck: flag(t.deck, '.toShip.deck'),
    };
  }
  if (v.startAt !== undefined) job.startAt = whole(v.startAt, '.startAt', 0);
  return job;
}

/** Checks one saved equipment order and copies its known fields. */
function checkOrder(v: unknown, field: string): EquipmentOrder {
  const bad = (name: string): never => {
    throw new Error(`File save rusak: isi "${field}${name}" tidak valid.`);
  };
  if (!isObject(v)) return bad('');
  const whole = (n: unknown, name: string, min: number): number =>
    isWholeNumber(n) && n >= min ? n : bad(name);
  const count = whole(v.count, '.count', 1);
  const sent = whole(v.sent, '.sent', 0);
  return {
    id: whole(v.id, '.id', 1),
    equipmentId: typeof v.equipmentId === 'string' ? v.equipmentId : bad('.equipmentId'),
    count,
    orderedAt: whole(v.orderedAt, '.orderedAt', 0),
    sent: sent <= count ? sent : bad('.sent'),
  };
}

/** Checks one saved structure and copies its known fields. */
function checkStructure(v: unknown, field: string): Structure {
  const bad = (name: string): never => {
    throw new Error(`File save rusak: isi "${field}${name}" tidak valid.`);
  };
  if (!isObject(v)) return bad('');
  const id = isWholeNumber(v.id) && v.id >= 1 ? v.id : bad('.id');
  const num = (n: unknown, name: string): number =>
    typeof n === 'number' && Number.isFinite(n) ? n : bad(name);
  const positive = (n: unknown, name: string): number => {
    const x = num(n, name);
    return x > 0 ? x : bad(name);
  };
  const type = STRUCTURE_TYPES.includes(v.type as StructureType)
    ? (v.type as StructureType)
    : bad('.type');
  // The kind is the type (sim/naming.ts); fields in the order sim/build.ts makes them.
  const kind = v.kind === type ? type : bad('.kind');
  const name = savedName(v.name, '.name', bad);
  const center = isObject(v.center) ? v.center : bad('.center');
  const rect = {
    center: { x: num(center.x, '.center.x'), z: num(center.z, '.center.z') },
    rotation: num(v.rotation, '.rotation'),
    lengthM: positive(v.lengthM, '.lengthM'),
    widthM: positive(v.widthM, '.widthM'),
  };
  switch (type) {
    case 'yardBlock': {
      const use = YARD_USES.includes(v.use as ContainerFlow)
        ? (v.use as ContainerFlow)
        : bad('.use');
      // Since version 31: an old yard with the 15 m drive lane. Since version 32: a yard
      // sized in slots and rows with no end buffers. Never both.
      const yard: Structure & YardBlockShape = { id, type, kind, name, ...rect, use };
      if (v.legacyLane !== undefined) {
        if (v.legacyLane !== true) return bad('.legacyLane');
        yard.legacyLane = true;
      }
      if (v.noEndBuffer !== undefined) {
        if (v.noEndBuffer !== true || yard.legacyLane) return bad('.noEndBuffer');
        yard.noEndBuffer = true;
      }
      return yard;
    }
    case 'road': {
      const oneWay = typeof v.oneWay === 'boolean' ? v.oneWay : bad('.oneWay');
      const road: Structure & RoadShape = { id, type, kind, name, ...rect, oneWay };
      if (v.bend !== undefined) {
        const bend = isObject(v.bend) ? v.bend : bad('.bend');
        road.bend = { x: num(bend.x, '.bend.x'), z: num(bend.z, '.bend.z') };
      }
      // Since version 27: two lanes each way.
      if (v.lanes !== undefined) road.lanes = v.lanes === 2 && !oneWay ? 2 : bad('.lanes');
      return road;
    }
    default:
      return { id, type, kind, name, ...rect };
  }
}

// 'left' is not here: a ship that left is removed at once (systems/ships.ts).
const SHIP_STATES: readonly ShipState[] = [
  'approaching',
  'anchored',
  'towing',
  'berthed',
  'departing',
];

/** Checks one saved ship and copies its known fields. */
function checkShip(v: unknown, field: string): Ship {
  const bad = (name: string): never => {
    throw new Error(`File save rusak: isi "${field}${name}" tidak valid.`);
  };
  if (!isObject(v)) return bad('');
  const num = (n: unknown, name: string): number =>
    typeof n === 'number' && Number.isFinite(n) ? n : bad(name);
  const whole = (n: unknown, name: string, min: number): number =>
    isWholeNumber(n) && n >= min ? n : bad(name);
  const text = (n: unknown, name: string): string => (typeof n === 'string' ? n : bad(name));
  const point = (p: unknown, name: string): Vec2 => {
    if (!isObject(p)) return bad(name);
    return { x: num(p.x, `${name}.x`), z: num(p.z, `${name}.z`) };
  };
  const ship: Ship = {
    id: whole(v.id, '.id', 1),
    classId: text(v.classId, '.classId'),
    lineId: text(v.lineId, '.lineId'),
    contractId: whole(v.contractId, '.contractId', 0),
    kind: v.kind === 'ship' ? 'ship' : bad('.kind'),
    name: savedName(v.name, '.name', bad),
    state: SHIP_STATES.includes(v.state as ShipState) ? (v.state as ShipState) : bad('.state'),
    pos: point(v.pos, '.pos'),
    heading: num(v.heading, '.heading'),
    route: Array.isArray(v.route) ? v.route.map((p, i) => point(p, `.route[${i}]`)) : bad('.route'),
  };
  // Optional fields, in the order of the Ship type, so a loaded game saves the same JSON.
  if (v.anchorSpot !== undefined) ship.anchorSpot = point(v.anchorSpot, '.anchorSpot');
  if (v.anchoredSince !== undefined) {
    ship.anchoredSince = whole(v.anchoredSince, '.anchoredSince', 0);
  }
  if (v.leftAngry !== undefined) {
    ship.leftAngry = typeof v.leftAngry === 'boolean' ? v.leftAngry : bad('.leftAngry');
  }
  if (v.waitedS !== undefined) ship.waitedS = whole(v.waitedS, '.waitedS', 0);
  if (v.berthId !== undefined) ship.berthId = whole(v.berthId, '.berthId', 1);
  if (v.berthAtM !== undefined) ship.berthAtM = num(v.berthAtM, '.berthAtM');
  if (v.berthedSince !== undefined) ship.berthedSince = whole(v.berthedSince, '.berthedSince', 0);
  if (v.tugId !== undefined) ship.tugId = whole(v.tugId, '.tugId', 1);
  if (v.weatherS !== undefined) ship.weatherS = whole(v.weatherS, '.weatherS', 0);
  if (v.cargo !== undefined) {
    const c = isObject(v.cargo) ? v.cargo : bad('.cargo');
    ship.cargo = {
      equipmentId: text(c.equipmentId, '.cargo.equipmentId'),
      count: whole(c.count, '.cargo.count', 0),
      unloaded: whole(c.unloaded, '.cargo.unloaded', 0),
      boughtAt: whole(c.boughtAt, '.cargo.boughtAt', 0),
    };
    if (c.nextAt !== undefined) ship.cargo.nextAt = whole(c.nextAt, '.cargo.nextAt', 0);
  }
  if (v.tally !== undefined) {
    const t = isObject(v.tally) ? v.tally : bad('.tally');
    ship.tally = {
      discharged: whole(t.discharged, '.tally.discharged', 0),
      loaded: whole(t.loaded, '.tally.loaded', 0),
      cranes: checkCranes(t.cranes, bad, '.tally.cranes'),
    };
    if (t.movedAt !== undefined) ship.tally.movedAt = whole(t.movedAt, '.tally.movedAt', 0);
  }
  if (v.hatches !== undefined) {
    if (!Array.isArray(v.hatches)) return bad('.hatches');
    ship.hatches = v.hatches.map((h, i) => checkHatch(h, `.hatches[${i}]`, bad, point));
  }
  return ship;
}

const HATCH_STATES: readonly HatchState[] = ['closed', 'lifted', 'onQuay'];

/** Checks one saved hatch cover, its fields in the order of the Hatch type. */
function checkHatch(
  v: unknown,
  name: string,
  bad: (name: string) => never,
  point: (p: unknown, name: string) => Vec2,
): Hatch {
  if (!isObject(v)) return bad(name);
  const state = HATCH_STATES.includes(v.state as HatchState)
    ? (v.state as HatchState)
    : bad(`${name}.state`);
  const h: Hatch = { state };
  const whole = (n: unknown, field: string, min: number): number =>
    isWholeNumber(n) && n >= min ? n : bad(`${name}${field}`);
  if (v.craneId !== undefined) h.craneId = whole(v.craneId, '.craneId', 1);
  if (v.move !== undefined) {
    h.move = v.move === 'open' || v.move === 'close' ? v.move : bad(`${name}.move`);
  }
  if (v.pos !== undefined) h.pos = point(v.pos, `${name}.pos`);
  if (v.heading !== undefined) {
    h.heading =
      typeof v.heading === 'number' && Number.isFinite(v.heading)
        ? v.heading
        : bad(`${name}.heading`);
  }
  if (v.level !== undefined) h.level = whole(v.level, '.level', 0);
  // A crane moving it knows which way; a cover taken off has its place on the quay kept.
  if ((h.craneId === undefined) !== (h.move === undefined)) return bad(`${name}.move`);
  if (h.move === 'open' && (!h.pos || h.heading === undefined)) return bad(`${name}.pos`);
  // On the quay it lies somewhere; a lifted cover is on its way to a crane's spreader.
  if (state === 'onQuay' && (!h.pos || h.heading === undefined)) return bad(`${name}.pos`);
  if (state === 'lifted' && h.craneId === undefined) return bad(`${name}.craneId`);
  return h;
}

const UNIT_STATES: readonly UnitState[] = [
  'onOrder',
  'delivering',
  'idle',
  'working',
  'traveling',
  'inService',
  'broken',
];
const TUG_TASKS: readonly TugTask['kind'][] = ['fetch', 'escort', 'return'];

/** Checks one saved unit (piece of equipment) and copies its known fields. */
function checkUnit(v: unknown, field: string): Unit {
  const bad = (name: string): never => {
    throw new Error(`File save rusak: isi "${field}${name}" tidak valid.`);
  };
  if (!isObject(v)) return bad('');
  const num = (n: unknown, name: string): number =>
    typeof n === 'number' && Number.isFinite(n) ? n : bad(name);
  const whole = (n: unknown, name: string, min: number): number =>
    isWholeNumber(n) && n >= min ? n : bad(name);
  const point = (p: unknown, name: string): Vec2 => {
    if (!isObject(p)) return bad(name);
    return { x: num(p.x, `${name}.x`), z: num(p.z, `${name}.z`) };
  };
  const condition = num(v.condition, '.condition');
  const hoursUsed = num(v.hoursUsed, '.hoursUsed');
  const equipmentId = typeof v.equipmentId === 'string' ? v.equipmentId : bad('.equipmentId');
  const kind = equipmentItem(equipmentId)?.kind ?? bad('.equipmentId');
  const unit: Unit = {
    id: whole(v.id, '.id', 1),
    equipmentId,
    kind: v.kind === kind ? kind : bad('.kind'),
    name: savedName(v.name, '.name', bad),
    state: UNIT_STATES.includes(v.state as UnitState) ? (v.state as UnitState) : bad('.state'),
    pos: point(v.pos, '.pos'),
    heading: num(v.heading, '.heading'),
    condition: condition >= 0 && condition <= 1 ? condition : bad('.condition'),
    hoursUsed: hoursUsed >= 0 ? hoursUsed : bad('.hoursUsed'),
    boughtAt: whole(v.boughtAt, '.boughtAt', 0),
  };
  // Optional fields, in the order of the Unit type.
  if (v.jobId !== undefined) unit.jobId = whole(v.jobId, '.jobId', 1);
  if (v.truckJobs !== undefined) {
    // At most two slots: one 40 ft, or two 20 ft.
    const list = Array.isArray(v.truckJobs) && v.truckJobs.length <= 2 ? v.truckJobs : null;
    unit.truckJobs = list
      ? list.map((id, i) => whole(id, `.truckJobs[${i}]`, 1))
      : bad('.truckJobs');
  }
  if (v.route !== undefined) {
    unit.route = Array.isArray(v.route)
      ? v.route.map((p, i) => point(p, `.route[${i}]`))
      : bad('.route');
  }
  if (v.tugTask !== undefined) {
    const t = isObject(v.tugTask) ? v.tugTask : bad('.tugTask');
    unit.tugTask = {
      kind: TUG_TASKS.includes(t.kind as TugTask['kind'])
        ? (t.kind as TugTask['kind'])
        : bad('.tugTask.kind'),
      shipId: whole(t.shipId, '.tugTask.shipId', 1),
    };
    if (t.pulledOff !== undefined) {
      unit.tugTask.pulledOff = t.pulledOff === true ? true : bad('.tugTask.pulledOff');
    }
  }
  if (v.post !== undefined) unit.post = checkPost(v.post, bad);
  if (v.serviceAsked !== undefined) {
    unit.serviceAsked = v.serviceAsked === true ? true : bad('.serviceAsked');
  }
  if (v.serviceUntil !== undefined) unit.serviceUntil = whole(v.serviceUntil, '.serviceUntil', 0);
  if (v.fault !== undefined) {
    unit.fault = FAULT_KINDS.includes(v.fault as FaultKind)
      ? (v.fault as FaultKind)
      : bad('.fault');
  }
  if (v.riskS !== undefined) unit.riskS = whole(v.riskS, '.riskS', 0);
  if (v.speedLevel !== undefined) unit.speedLevel = whole(v.speedLevel, '.speedLevel', 1);
  if (v.motion !== undefined) unit.motion = checkMotion(v.motion, bad, num, whole, point);
  if (v.yardMotion !== undefined) {
    unit.yardMotion = checkYardMotion(v.yardMotion, bad, num, whole, point);
  }
  if (v.parkAt !== undefined) unit.parkAt = point(v.parkAt, '.parkAt');
  if (v.movedAt !== undefined) unit.movedAt = whole(v.movedAt, '.movedAt', 0);
  return unit;
}

/** Checks the spreader motion of a saved RTG or reach stacker (YardMotion), in the type's order. */
function checkYardMotion(
  v: unknown,
  bad: (name: string) => never,
  num: (n: unknown, name: string) => number,
  whole: (n: unknown, name: string, min: number) => number,
  point: (p: unknown, name: string) => Vec2,
): YardMotion {
  const m = isObject(v) ? v : bad('.yardMotion');
  if (!Array.isArray(m.keys) || m.keys.length === 0) return bad('.yardMotion.keys');
  const keys: YardKey[] = m.keys.map((k: unknown, i: number) => {
    const n = `.yardMotion.keys[${i}]`;
    const o = isObject(k) ? k : bad(n);
    return {
      t: whole(o.t, `${n}.t`, 0),
      body: num(o.body, `${n}.body`),
      heading: num(o.heading, `${n}.heading`),
      x: num(o.x, `${n}.x`),
      z: num(o.z, `${n}.z`),
      y: num(o.y, `${n}.y`),
      yaw: num(o.yaw, `${n}.yaw`),
    };
  });
  return {
    center: point(m.center, '.yardMotion.center'),
    along: num(m.along, '.yardMotion.along'),
    keys,
    latchAt: m.latchAt === null ? null : whole(m.latchAt, '.yardMotion.latchAt', 0),
    endAt: whole(m.endAt, '.yardMotion.endAt', 0),
    containerId: whole(m.containerId, '.yardMotion.containerId', 1),
    spreader: m.spreader === 20 || m.spreader === 40 ? m.spreader : bad('.yardMotion.spreader'),
    half: m.half === 'pick' || m.half === 'place' ? m.half : bad('.yardMotion.half'),
  };
}

/** Checks the hook motion of a saved HMC (CraneMotion), its fields in the order of the type. */
function checkMotion(
  v: unknown,
  bad: (name: string) => never,
  num: (n: unknown, name: string) => number,
  whole: (n: unknown, name: string, min: number) => number,
  point: (p: unknown, name: string) => Vec2,
): CraneMotion {
  const m = isObject(v) ? v : bad('.motion');
  if (!Array.isArray(m.keys) || m.keys.length === 0) return bad('.motion.keys');
  const keys: CraneKey[] = m.keys.map((k: unknown, i: number) => {
    const n = `.motion.keys[${i}]`;
    const o = isObject(k) ? k : bad(n);
    const radius = num(o.radius, `${n}.radius`);
    return {
      t: whole(o.t, `${n}.t`, 0),
      angle: num(o.angle, `${n}.angle`),
      radius: radius >= 0 ? radius : bad(`${n}.radius`),
      y: num(o.y, `${n}.y`),
      yaw: num(o.yaw, `${n}.yaw`),
    };
  });
  const out: CraneMotion = {
    center: point(m.center, '.motion.center'),
    heading: num(m.heading, '.motion.heading'),
    keys,
    latchAt: m.latchAt === null ? null : whole(m.latchAt, '.motion.latchAt', 0),
    endAt: whole(m.endAt, '.motion.endAt', 0),
    spreader: 20,
  };
  if (m.shipId !== undefined) out.shipId = whole(m.shipId, '.motion.shipId', 1);
  out.spreader = m.spreader === 20 || m.spreader === 40 ? m.spreader : bad('.motion.spreader');
  if (m.half !== undefined) {
    out.half = m.half === 'pick' || m.half === 'place' ? m.half : bad('.motion.half');
  }
  if (m.waiting !== undefined) out.waiting = m.waiting === true ? true : bad('.motion.waiting');
  return out;
}

/** Checks the post of a saved unit. */
function checkPost(v: unknown, bad: (name: string) => never): UnitPost {
  const p = isObject(v) ? v : bad('.post');
  const id = (n: unknown, name: string): number =>
    isWholeNumber(n) && n >= 1 ? n : bad(`.post.${name}`);
  switch (p.at) {
    case 'quay':
      return { at: 'quay', quayId: id(p.quayId, 'quayId') };
    case 'yard':
      return { at: 'yard', blockId: id(p.blockId, 'blockId') };
    case 'pool':
      return { at: 'pool' };
    default:
      return bad('.post.at');
  }
}

function isObject(v: unknown): v is RawSave {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isWholeNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v);
}
