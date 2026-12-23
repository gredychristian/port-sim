// Messages between the sim worker and the main thread (docs/architecture.md section 5).
//
// - Command:  main thread -> worker. A player action.
// - Snapshot: worker -> main thread, about 20 times per real second.
// - SimEvent: something that happened in the game, carried inside a Snapshot.
//
// Comlink turns every SimApi call into a Promise on the main thread side.
import type {
  BuildRules,
  Container,
  Contract,
  ContractOffer,
  ContractRecord,
  ContractSla,
  ContainerLoc,
  ContainerSpec,
  CraneMotion,
  YardMotion,
  EquipmentItem,
  EquipmentKind,
  FaultKind,
  GameMode,
  GateTruckRules,
  StructureModelsData,
  TutorialLayout,
  HatchState,
  GameOverReason,
  Incident,
  GameMap,
  LedgerKind,
  PricesData,
  ReputationRules,
  ShipState,
  ShipClass,
  ShippingLine,
  Structure,
  UnitPost,
  UnitState,
  UnitUpgrade,
  Vec2,
  WeatherRules,
  WeatherState,
  YardBlock,
} from './types';
import type { Plan, PlanIssue } from './plan';
import type { PathProblemReason } from './roadGraph';
import type { Heightmap, Rect } from './terrain/heightmap';
import type { GameStartDate } from './time';

/**
 * How many game seconds pass per real second (GDD 3.2): 0 = pause, 1 = real
 * time, 60 = the default (1 real second = 1 game minute), 300, and 1200.
 */
export type Speed = 0 | 1 | 60 | 300 | 1200;

/** Every speed, slowest first. */
export const SPEEDS: readonly Speed[] = [0, 1, 60, 300, 1200];

/** The speed a game starts at, and the one the sim falls back to when something needs the player (GDD 3.2). */
export const DEFAULT_SPEED = 60;

/** Player commands. One type per action (discriminated union on `type`). */
export type Command =
  | { type: 'setSpeed'; speed: Speed }
  // Design mode (GDD 4.5): build and demolish the whole plan at once, or nothing.
  | { type: 'applyPlan'; plan: Plan }
  // Container yard panel of the 3D view: import or export, free (GDD 4.5.5).
  | { type: 'setYardUse'; blockId: number; use: 'import' | 'export' }
  // Shapes of plan objects from before the design mode. From the UI only
  // applyPlan and setYardUse are sent: quays, yard blocks, roads
  // (RoadShape), and gates (GateShape) are build items of a plan.
  | { type: 'buildQuay'; polygon: Vec2[]; trestle?: Vec2[] }
  | { type: 'buildYardBlock'; polygon: Vec2[]; use: 'import' | 'export' }
  | { type: 'buildRoad'; from: Vec2; to: Vec2; width: number; oneWay: boolean }
  | { type: 'buildGate'; position: Vec2; rotation: number }
  | { type: 'demolish'; objectId: number }
  // Equipment (GDD 3.5): buy (delivered after a lead time), and post a unit that arrived.
  | { type: 'buyEquipment'; equipmentId: string; count: number }
  | { type: 'assignUnit'; unitId: number; post: UnitPost }
  // Contracts (GDD 5.3): accept or reject an offer of a shipping line.
  | { type: 'acceptContract'; offerId: number }
  | { type: 'rejectContract'; offerId: number }
  // Maintenance (GDD 3.5): service a unit once it is free, or repair it at once when broken.
  | { type: 'scheduleService'; unitId: number }
  // Upgrades (GDD 10.2, Task 25): the next level of one unit's upgrade, or of a terminal upgrade.
  | { type: 'upgradeUnit'; unitId: number }
  | { type: 'upgradeTerminal'; upgradeId: string }
  // Names (GDD 7.3.6): a unit, ship, or structure gets the name the player typed (sim/naming.ts).
  | { type: 'renameEntity'; id: number; name: string }
  // Dev only, perf test mode (?perf=1): move 50 random containers per real second.
  | { type: 'devShuffleContainers'; enabled: boolean }
  // Dev mode only: trucks driving between a gate and the yard blocks (Task 14).
  | { type: 'devSpawnTrucks'; count: number }
  | { type: 'devClearTrucks' }
  // Dev mode only: a contract offer at once, its ship coming soon (Task 21: ships come only from contracts).
  | { type: 'devOfferContract' }
  // Dev mode only: a free tugboat at once at the base, without waiting for a delivery (Task 16).
  | { type: 'devAddTug' }
  // Dev mode only: every unit at the terminal loses half its condition (Task 22).
  | { type: 'devWearUnits' }
  // Dev mode only: a storm in one game hour, lasting four (Task 24).
  | { type: 'devStormSoon' };

/**
 * The sim's answer to a Command. When rejected, `reason` is shown to the
 * player; applyPlan also lists the problem of each plan object in `issues`.
 */
export type CommandResult =
  { ok: true; id?: number } | { ok: false; reason: string; issues?: PlanIssue[] };

/** Game events. Used for notifications and sound, never for game logic on the main thread. */
export type SimEvent =
  | { type: 'shipArrivedAnchorage'; shipId: number }
  | { type: 'shipLeftAngry'; shipId: number }
  // rules.json ships.waitWarnH before an anchored ship (no tugboat coming) goes over its
  // contract's SLA wait ('sla': the late penalty starts) or leaves for another port ('leave').
  | { type: 'shipWaitWarning'; shipId: number; kind: 'sla' | 'leave'; inS: number }
  | { type: 'shipBerthed'; shipId: number }
  | { type: 'equipmentDelivered'; unitId: number }
  | { type: 'breakdown'; unitId: number }
  | { type: 'accident'; unitId: number }
  | { type: 'contractOffer'; offerId: number }
  // Career (GDD 2.3): the reputation went below the warning line (monthsLow 0),
  // or a reminder after each whole game month it stayed there.
  | { type: 'reputationWarning'; value: number; monthsLow: number }
  | { type: 'weatherChanged'; state: WeatherState }
  // warnAheadH game hours before weather that stops the cranes (GDD 5.5): what, how strong, from when.
  | { type: 'weatherWarning'; state: WeatherState; windMs: number; at: number }
  | { type: 'pathInvalid'; targetId: number; at: Vec2 }
  | { type: 'craneMove'; unitId: number } // for sound
  // The sim flattened build areas (GDD 4.1): the terrain in this box changed (Snapshot.terrain).
  | { type: 'terrainChanged'; area: Rect }
  // A quay ships cannot reach from the map edge (GDD 3.6, sim/sea.ts).
  | { type: 'berthUnreachable'; quayId: number }
  | { type: 'gameOver'; reason: GameOverReason };

/**
 * A quay whose berth ships cannot reach from the map edge (GDD 3.6,
 * sim/sea.ts): no water wide enough leads there. Shown as a warning mark;
 * ships are not sent to it.
 */
export interface SeaWarning {
  quayId: number;
  at: Vec2; // where the mark goes
  /** An old quay narrower than the narrowest quay now (BuildRules.quayMinWidthM): no new ship berths there. */
  narrow?: true;
}

/**
 * A quay, yard block, or gate that trucks cannot use because no road
 * reaches it (GDD 3.6.6, shared/roadGraph.ts). Shown as a warning mark.
 */
export interface PathWarning {
  targetId: number; // the structure
  at: Vec2; // where the mark goes
  reason: PathProblemReason;
}

/**
 * What the renderer and the ship panel need for one ship. There are few
 * ships (<= 20), so plain objects, all of them in every snapshot.
 */
export interface ShipView {
  id: number;
  classId: string;
  lineId: string;
  name: string;
  state: ShipState;
  pos: Vec2;
  heading: number;
  anchoredSince: number | null; // gameTime it dropped anchor; null = not at anchor
  leaveAt: number | null; // gameTime it gives up and leaves, if no tugboat comes; null = not waiting
  leftAngry: boolean; // waited too long and sails off to another port
  tugComing: boolean; // a tugboat is on its way to it or tows it
  towedBack: boolean; // that tugboat tows it from a quay with no HMC back to the anchorage (GDD 3.4.5.3)
  waitedS: number | null; // game seconds it waited at anchor before a tugboat took it (SLA); null = not yet
  weatherS: number; // game seconds the weather held it in port so far (counted toward the SLA)
  berthId: number | null; // the quay it is towed to or lies at
  /** Import containers still on board (discharged when berthed, systems/jobs.ts). */
  imports: number;
  /** Export containers still to go on board: at their shippers, in the yard, or on their way (Task 19). */
  exports: number;
  /**
   * Berthed with containers still to take off or put on board: what the
   * work waits for (no HMC at the quay, trucks, yard machines, yard room,
   * a broken HMC in the way, wind, exports not in yet). At the anchorage:
   * why no tugboat has come for it yet (no tugboat, all busy, no free
   * quay, wind). null = nothing holds it.
   */
  workHeld: string | null;
  /**
   * Berthed with work left, but no container came off or went on board
   * for rules.json jobs.stalledAfterS: shown in the flow card with
   * workHeld, until the work goes on again.
   */
  stalled: boolean;
  /** A carrier bringing bought equipment: what is still on board. null = an ordinary ship. */
  cargo: ShipCargoView | null;
  /** KPI of this visit (GDD 5.4, sim/kpi.ts), from berthing on. null = not berthed yet. */
  kpi: ShipVisitKpi | null;
  /**
   * How long it has lain at the quay so far, game seconds (the whole time
   * once the visit is over), carriers too (GDD 7.3.6 "Durasi sandar").
   * null = not berthed yet.
   */
  berthS: number | null;
  /** The contract it comes for (0 = none), and the SLA limits of that contract. */
  contractId: number;
  sla: ContractSla | null;
  /** Containers on board now (Task 34): on deck, in the hold, their TEU, and the slots' TEU. */
  load: ShipLoadView;
  /** The hatch cover of each 40 ft bay from the bow (sim/hatches.ts); empty for a ship without holds. */
  hatches: HatchView[];
}

/** What a carrier brings (systems/deliveries.ts), for the ship panel and the units drawn on its deck. */
export interface ShipCargoView {
  equipmentId: string;
  count: number; // units still on board
  total: number; // units it came with (on board and unloaded)
  /** Berthed: gameTime the next unit comes off, if the quay has room; null otherwise. */
  nextAt: number | null;
  /** The next unit is due but the quay has no room for it: why (null = nothing holds it). */
  held: string | null;
}

/** What a ship carries now, for the ship panel. */
export interface ShipLoadView {
  deck: number;
  hold: number;
  teu: number;
  capacityTeu: number; // all its slots (shared/shipStowage.ts stowageTeu)
}

/**
 * One hatch cover: where it is; on the quay where its stack stands (its
 * middle), its heading, and its level in the stack (0 = on the quay); the
 * HMC moving it (lifted: it hangs on that crane's spreader).
 */
export interface HatchView {
  state: HatchState;
  pos: Vec2 | null;
  heading: number | null;
  level: number;
  craneId: number | null;
}

/**
 * The hook of one HMC (shared/craneMotion.ts): its current or last
 * motion. The render draws the boom, the rope, and the spreader from it,
 * at its own game time between snapshots.
 */
export interface CraneView {
  id: number;
  motion: CraneMotion;
}

/**
 * The spreader of one yard machine (RTG or reach stacker,
 * shared/yardMachines.ts): its current or last motion, drawn like a
 * crane's at the render's own game time between snapshots.
 */
export interface YardMachineView {
  id: number;
  equipmentId: string; // its model (equipment.json rtgModel or reachStackerModel)
  motion: YardMotion;
  /** RTG: leg to leg across its block (its model is built that wide); null otherwise. */
  spanM: number | null;
}

/** KPI of one ship visit so far: berth time, moves, and moves per hour per crane. */
export interface ShipVisitKpi {
  berthS: number; // at the quay so far (the whole berth time once it left)
  discharged: number;
  loaded: number;
  /** All the cranes' moves for it / all their working hours. null = no crane worked yet. */
  craneRate: number | null;
}

/**
 * One unit of the player's equipment, for the equipment screen, the
 * maintenance screen, and the unit panel. The numbers are rounded, so the
 * fleet is sent again only now and then (systems/maintenance.ts).
 */
export interface UnitView {
  id: number;
  equipmentId: string;
  kind: EquipmentKind;
  name: string; // "HMC 1", or the name the player gave it
  state: UnitState;
  post: UnitPost | null;
  conditionPct: number; // whole percent, 0..100
  hoursUsed: number; // whole hours run
  ageDays: number; // whole game days since bought
  lifeDays: number; // its life span in game days (equipment.json lifeYears)
  serviceAsked: boolean; // a service is asked for: it starts once the unit is free
  serviceUntil: number | null; // inService: gameTime it is done
  fault: FaultKind | null; // broken, or being repaired: what happened
  /** What the service button costs now: the repair when broken, else a service (rupiah). */
  serviceCost: number;
  speedLevel: number; // level of its unit upgrade, 0 = none (Task 25)
  upgradeCost: number | null; // price of its next upgrade level; null = none left, or it fits none
  /**
   * traveling, but it has not moved for rules.json traffic.stuckAfterS: no
   * route to its post, or held up in traffic (systems/units.ts travelHeld).
   */
  travelHeld: 'noRoute' | 'traffic' | null;
  /**
   * An HMC, RTG, reach stacker, or terminal truck at its post: what it does
   * or waits for, in words ("Menunggu tugas", "Menunggu HMC 2", "Menunggu
   * diangkat di CY 1", sim/unitTask.ts). null otherwise.
   */
  task: string | null;
}

/**
 * Export containers standing in one yard block for one ship (container
 * yard panel): a container goes only on board the ship of its contract.
 */
export interface ExportStockView {
  blockId: number;
  shipId: number;
  shipName: string; // the ship's name, also when it has not come yet (its contract's)
  count: number;
}

/** A terminal upgrade for the container yard panel (sim/upgrades.ts). */
export interface TerminalUpgradeView {
  id: string;
  name: string;
  description: string;
  level: number; // bought so far, 0 = none
  maxLevel: number;
  nextCost: number | null; // price of the next level; null = all bought
  extraYardTiers: number; // what the levels bought add now
}

/** One order of bought equipment still to be sent (systems/deliveries.ts). */
export interface OrderView {
  id: number;
  equipmentId: string;
  count: number;
  sent: number; // units already on their way
  nextDueAt: number; // gameTime the next batch is due
  /** Why units that are due cannot come yet (no gate, no shipping lane). null = nothing holds them. */
  held: string | null;
}

/** One line of the finance screen: the money of one kind today and in the last days. */
export interface FinanceRow {
  kind: LedgerKind;
  today: number; // rupiah: positive = income, negative = cost
  period: number; // the last FinanceView.periodDays game days, today included
}

/** The ledger summed up for the finance screen (sim/systems/economy.ts). */
export interface FinanceView {
  day: number; // today: whole game days since the start
  periodDays: number;
  rows: FinanceRow[]; // every LedgerKind, income first
}

/** The contracts for the contract screen (sim/systems/contracts.ts). */
export interface ContractsView {
  offers: ContractOffer[]; // waiting for an answer, in id order
  active: Contract[]; // accepted, ship still to come or in port, in id order
  history: ContractRecord[]; // the last closed ones, newest first
}

/** The weather for the HUD, the warning, and the 3D sky (sim/systems/weather.ts). */
export interface WeatherView {
  state: WeatherState;
  windMs: number; // whole m/s
  until: number; // gameTime this weather is expected to end
  cranesStopped: boolean; // the wind is over the HMCs' safe limit
  towsStopped: boolean; // no tugboat tow may start
  tugsSlowed: boolean; // tugboats sail slower
  /** The next weather, known warnAheadH game hours ahead; null = not yet. */
  forecast: {
    state: WeatherState;
    windMs: number;
    at: number; // gameTime it starts
    cranesStop: boolean;
    towsStop: boolean;
  } | null;
}

/** The player's equipment and orders. */
export interface FleetView {
  units: UnitView[];
  orders: OrderView[];
  incidents: Incident[]; // the last breakdowns and accidents, newest first
}

/**
 * One container that changed since the previous snapshot.
 * Only changes are sent; the full list comes once from getFullState().
 */
export type ContainerChange =
  | { type: 'add'; container: Container }
  | { type: 'move'; id: number; loc: ContainerLoc }
  | { type: 'remove'; id: number };

/** Numbers per moving object in Snapshot.movers: [id, kind, x, z, heading, extra]. */
export const MOVER_STRIDE = 6;

/** Value of `kind` in Snapshot.movers. */
export const MoverKind = {
  truck: 1,
  tug: 2,
  reachStacker: 3,
  hmc: 4,
  rtg: 5,
  externalTruck: 6, // a cargo owner's truck, through the gate (Task 18)
} as const;

/**
 * Value of `extra` in Snapshot.movers for trucks (terminal and external):
 * the size of the container on it (20 or 40), 0 = empty.
 */
export type TruckLoad = 0 | 20 | 40;

export interface Snapshot {
  step: number; // last sim step number
  gameTime: number; // game seconds since start
  /**
   * gameTime + the part of a step the loop owes (Clock.fraction x SIM_DT):
   * the game time when the snapshot was made. Only for the render's drawing
   * clock (render/renderClock.ts): not saved, never read by the sim systems.
   */
  clockTime: number;
  speed: Speed;
  money: number; // in Sandbox it never changes: the money is unlimited (GDD 2.4)
  reputation: number; // 0..100
  // Career: gameTime the license is revoked if the reputation stays low; null while not low.
  licenseRevokeAt: number | null;
  gameOver: GameOverReason | null; // Career: the game was lost; the sim stays paused
  weather: WeatherView; // small: in every snapshot
  terminalUpgrades: TerminalUpgradeView[]; // few: in every snapshot
  exportStock: ExportStockView[]; // few: in every snapshot (container yard panel)
  // All moving objects packed in one Float32Array, so it can be transferred
  // (moved, not copied) to the main thread. MOVER_STRIDE numbers per object.
  movers: Float32Array;
  cranes: CraneView[]; // few (<= 40): every HMC in every snapshot
  yardMachines: YardMachineView[]; // few: every posted RTG and reach stacker in every snapshot
  ships: ShipView[];
  containerChanges: ContainerChange[];
  // All structures, but only when they changed since the previous snapshot
  // (there are few, and they change rarely). null = no change.
  structures: Structure[] | null;
  // The yard blocks (slot grids) of those structures, sent with them. null = no change.
  yardBlocks: YardBlock[] | null;
  // All path warnings, but only when they changed. null = no change.
  pathWarnings: PathWarning[] | null;
  // All quays ships cannot reach, but only when they changed. null = no change.
  seaWarnings: SeaWarning[] | null;
  // The whole terrain, but only after it changed (flattened build areas). null = no change.
  terrain: Heightmap | null;
  // The player's equipment and orders, but only when they changed. null = no change.
  fleet: FleetView | null;
  // The ledger summed up (finance screen), but only when it changed. null = no change.
  finance: FinanceView | null;
  // The contracts (contract screen), but only when they changed. null = no change.
  contracts: ContractsView | null;
  events: SimEvent[];
}

/** The whole visible world. Sent once at start or after load. Basic shape for now. */
export interface FullState {
  mapId: string;
  map: GameMap | null; // null when the map preset is missing (a test world)
  mode: GameMode;
  startDate: GameStartDate; // from rules.json; the HUD adds gameTime to it
  perf: boolean; // perf test mode (?perf=1)
  gameTime: number;
  speed: Speed;
  money: number;
  reputation: number;
  licenseRevokeAt: number | null;
  gameOver: GameOverReason | null;
  reputationRules: ReputationRules; // rules.json reputation: the warning line and the months to lose
  weather: WeatherView;
  weatherRules: WeatherRules; // rules.json weather: the wind limits for the HUD texts
  unitUpgrade: UnitUpgrade; // upgrades.json unit: name and levels for the unit panel
  terminalUpgrades: TerminalUpgradeView[];
  shippingLines: ShippingLine[]; // container colors
  containerSpec: ContainerSpec; // containers.json: sizes of the container model
  buildRules: BuildRules; // from rules.json, for the design mode's preview (cost, checks)
  shipClasses: ShipClass[]; // from ships.json, for "largest ship" at a quay
  carrierClass: ShipClass; // from ships.json: the carrier that brings big equipment
  equipment: EquipmentItem[]; // equipment.json: what can be bought
  /** rules.json jobs.handlingSpeedFactor: the catalog shows movesPerHour x this (GDD 3.5.2.1). */
  handlingSpeedFactor: number;
  gateTrucks: GateTruckRules; // rules.json: the cargo owners' trucks (their model)
  structureModels: StructureModelsData; // structure-models.json: details of the built structures
  /** tutorial.json: the example terminal of this map (GDD 7.5.7.2); null when it has none. */
  tutorialLayout: TutorialLayout | null;
  structures: Structure[];
  pathWarnings: PathWarning[];
  seaWarnings: SeaWarning[];
  yardBlocks: YardBlock[];
  containers: Container[];
  ships: ShipView[];
  fleet: FleetView;
  prices: PricesData; // prices.json: equipment prices on the equipment screen
  finance: FinanceView;
  contracts: ContractsView;
}

/** Details for the inspector panel. Basic shape for now. */
export interface InspectInfo {
  objectId: number;
  title: string;
  fields: { label: string; value: string | number }[];
}

export interface SimInitOptions {
  mapId: string;
  mode: GameMode;
  seed: number;
  perf?: boolean; // dev perf test: 20,000 containers and 200 moving trucks
}

export interface SimApi {
  init(opts: SimInitOptions): Promise<void>;
  subscribe(onSnapshot: (s: Snapshot) => void): void; // wrapped in Comlink.proxy by the caller
  command(cmd: Command): Promise<CommandResult>;
  getFullState(): Promise<FullState>; // once at start or after load
  inspect(objectId: number): Promise<InspectInfo>; // details for the right-hand panel
  save(): Promise<string>; // save JSON (section 10)
  load(json: string): Promise<void>;
}
