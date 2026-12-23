// Shared data types (docs/architecture.md sections 7 and 9).
// Used by both the sim worker and the main thread, so this file must not
// import Three.js, React, or touch the DOM.
// All numbers are SI units: meters, seconds, m/s, tons.
import type { GameStartDate } from './time';
import type { Heightmap } from './terrain/heightmap';

/** A point on the flat ground. x = east, z = south (Three.js axes), in meters. */
export interface Vec2 {
  x: number;
  z: number;
}

export type GameMode = 'sandbox' | 'career';

export type ContainerSize = 20 | 40;

export type ContainerFlow = 'import' | 'export';

/**
 * Where a container is right now.
 * bay is counted in 20 ft bays: a 40 ft container uses two bays in a row,
 * and bay points to the first one. In the yard that first bay is even, so a
 * 40 ft container fills exactly one 40 ft slot (GDD 4.3). tier 1 = bottom.
 * On a ship (shared/shipStowage.ts) the tiers go on from the hold to the
 * deck: tier 1 .. hold.tiers is in the hold, the tiers above on deck (on
 * the hatch cover). row counts across the hold or the deck: the deck has
 * its own rows.
 */
export type ContainerLoc =
  | { at: 'ship'; shipId: number; bay: number; row: number; tier: number }
  | { at: 'yard'; blockId: number; bay: number; row: number; tier: number }
  // Being lifted by a crane or carried by a truck. slot: on a terminal
  // truck carrying two 20 ft, its half of the chassis; none = the middle.
  | { at: 'unit'; unitId: number; slot?: ChassisSlot }
  | { at: 'gateTruck'; truckId: number } // external truck of the cargo owner
  | { at: 'outside' } // export, still at its shipper: its truck has not come in yet (Task 19)
  | { at: 'gone' }; // has left the terminal (removed on cleanup)

export interface Container {
  id: number; // internal ID, from world.nextId
  code: string; // display code in ISO 6346 style, e.g. "LMBU 123456 7"
  size: ContainerSize;
  highCube: boolean; // 2.90 m tall if true, 2.59 m if false
  weightT: number;
  flow: ContainerFlow;
  lineId: string; // shipping line, see shipping-lines.json
  contractId: number;
  loc: ContainerLoc;
  arrivedAt?: number; // gameTime it entered the yard (storage fee, dwell time)
}

/**
 * Where a ship is in its visit (GDD 3.4):
 * approaching = sailing in along the shipping lane to its anchor spot,
 * anchored = waiting at the anchorage for a tugboat,
 * towing / berthed = with a tugboat, at a quay (Task 16),
 * departing = sailing out to the map edge, then it leaves the game.
 * 'left' is kept for the shape in docs/architecture.md section 9.1: a ship
 * that reaches the map edge is removed at once, so no ship is ever in it.
 */
export type ShipState = 'approaching' | 'anchored' | 'towing' | 'berthed' | 'departing' | 'left';

/** A ship currently in the game (runtime state, saved). */
export interface Ship {
  id: number;
  classId: string; // ship class in ships.json
  lineId: string; // shipping line
  contractId: number; // 0 = no contract (a ship from an old save, a test); else its contract (Task 21)
  kind: 'ship';
  name: string; // default: its class name and a number per class, "Feeder 4" (sim/naming.ts)
  state: ShipState;
  pos: Vec2;
  heading: number; // radians, 0 = east, counter-clockwise seen from above
  /** Points still to sail through, in order: route[0] is the next one. Empty = not sailing. */
  route: Vec2[];
  anchorSpot?: Vec2; // its place in the anchorage, held from arrival until it leaves
  anchoredSince?: number; // gameTime; used for the 24 hour wait limit
  leftAngry?: boolean; // waited too long and sails off to another port
  /** Game seconds it waited at anchor, from anchoring until a tugboat took it (contract SLA). */
  waitedS?: number;
  berthId?: number; // the quay it is towed to, lies at, or leaves (until let go)
  berthAtM?: number; // where its middle is along that quay's front, meters from the front's start
  berthedSince?: number; // gameTime it tied up at the quay
  tugId?: number; // the tugboat on its way to it or towing it
  /**
   * Game seconds the weather held it in port: at anchor or towing while no
   * tow may start, berthed while the cranes stand still (systems/weather.ts).
   * Still counted toward the SLA; recorded with the contract.
   */
  weatherS?: number;
  /**
   * Set on a carrier bringing bought equipment (GDD 3.5.4.2): what is
   * still on board, and how many units it has unloaded so far. A carrier
   * needs no tugboat and has no wait limit (systems/deliveries.ts).
   */
  cargo?: ShipCargo;
  /** The work at the quay so far (KPI, GDD 5.4): set when it berths (systems/tugs.ts). */
  tally?: ShipTally;
  /**
   * The hatch cover of each 40 ft bay, from the bow (sim/hatches.ts). A
   * ship comes with all of them closed. Not set on a ship without holds
   * (the carrier).
   */
  hatches?: Hatch[];
}

/**
 * Where a hatch cover is (GDD 7.1.6): on its hold (closed), on a crane's
 * spreader (lifted), or put down on the quay beside the ship (onQuay).
 */
export type HatchState = 'closed' | 'lifted' | 'onQuay';

/** The hatch cover of one 40 ft bay of a ship (runtime state, saved with the ship). */
export interface Hatch {
  state: HatchState;
  /** The HMC moving it: from the moment it takes the work until the cover is down again. */
  craneId?: number;
  /** While a crane moves it: off the hold to the quay (open), or back on (close). */
  move?: 'open' | 'close';
  /**
   * Its place on the quay (sim/hatches.ts quayCoverSpot): the middle of the
   * stack it lies in, its heading, and its level in the stack (0 = on the
   * quay). Kept from the moment a crane takes it off until it is back on
   * its hold, so no other cover takes that place meanwhile.
   */
  pos?: Vec2;
  heading?: number;
  level?: number;
}

/**
 * One key pose of a crane's hook (shared/craneMotion.ts): at gameTime t
 * the spreader hangs `radius` meters from the crane's slewing center in
 * the direction `angle` (radians, 0 = east, counter-clockwise from above),
 * its bottom at world height y, its long side turned to `yaw`.
 */
export interface CraneKey {
  t: number;
  angle: number;
  radius: number;
  y: number;
  yaw: number;
}

/**
 * What an HMC's hook does (runtime state, saved with the unit): key poses
 * in time order; between two keys the hook turns round the center
 * (angle and radius) and moves up or down. After the last key it stays in
 * that pose relative to the crane. latchAt: gameTime the spreader locks
 * onto or lets go of its load (null once done); endAt: the time of the
 * last key.
 */
export interface CraneMotion {
  center: Vec2;
  /** The crane's heading then: after the last key the pose turns with the crane. */
  heading: number;
  keys: CraneKey[];
  latchAt: number | null;
  endAt: number;
  /** The ship it works for (KPI: its time counts until the hook is up again). */
  shipId?: number;
  /** Length the spreader is set to for this load (a hatch cover: 40). */
  spreader: ContainerSize;
  /** Picking a load up or putting it down; none for a parked boom. */
  half?: 'pick' | 'place';
  /** The hook only swung over its spot and waits there (for a truck, or for the place to open). */
  waiting?: boolean;
}

/** Moves of one crane for one ship, and the time it worked for it (KPI, GDD 5.4.1). */
export interface CraneTally {
  unitId: number;
  moves: number;
  workS: number; // game seconds the crane had a job for this ship
}

/** The work for one ship at the quay (sim/kpi.ts). */
export interface ShipTally {
  discharged: number; // containers taken off
  loaded: number; // containers put on board
  cranes: CraneTally[]; // in the order they first worked for it
  /** gameTime a container last came off or went on board (or it berthed). None = an old save: since it berthed. */
  movedAt?: number;
}

/**
 * One finished ship visit, recorded when the tugboat pulls the ship off
 * the quay (KPI, GDD 5.4, sim/kpi.ts). Saved as `visits`.
 */
export interface ShipVisit {
  shipId: number;
  name: string;
  lineId: string;
  contractId: number;
  waitedS: number; // waiting time: at anchor until a tugboat took it
  berthS: number; // berth time: from tying up until the tugboat pulled it off
  discharged: number;
  loaded: number;
  cranes: CraneTally[];
  leftBerthAt: number; // gameTime
}

/**
 * What money came in or went out for (GDD 5.1 and 5.2, sim/systems/economy.ts):
 * income = stevedoring, storage, berth; costs = build, equipment, operations,
 * maintenance (service, Task 22), repair (broken equipment, Task 22),
 * penalty (contract SLA missed, Task 21; work accidents, Task 22).
 */
export type LedgerKind =
  | 'stevedoring'
  | 'storage'
  | 'berth'
  | 'build'
  | 'equipment'
  | 'operations'
  | 'maintenance'
  | 'repair'
  | 'penalty'
  | 'upgrade';

/** The service level of a contract (GDD 5.3.4): limits the terminal promises to keep. */
export interface ContractSla {
  /** Longest wait at the anchorage, from anchoring until a tugboat takes the ship (game seconds). */
  maxWaitS: number;
  /** Longest berth time, from tying up until the tugboat pulls it off (game seconds). */
  maxBerthS: number;
}

/**
 * What a shipping line asks for one ship call (GDD 5.3, single call):
 * the schedule, the containers, the tariff, the SLA, and the penalties.
 */
export interface ContractTerms {
  lineId: string; // shipping-lines.json
  classId: string; // ships.json (MVP: the feeder)
  /** gameTime the ship enters the map; it sails in to the anchorage from there. */
  arriveAt: number;
  importTeu: number; // on board when it comes, to discharge
  exportTeu: number; // booked on it, to load: the trucks bring them before it comes
  /** The contract's stevedoring tariff per container, by size (rupiah). */
  stevedoringPerBox: Record<ContainerSize, number>;
  sla: ContractSla;
  /** Rupiah per started hour over each SLA limit. */
  latePenaltyPerHour: number;
  /** Rupiah when the ship leaves for another port, tired of waiting. */
  missPenalty: number;
}

/** An offer the player may accept or reject until it expires (systems/contracts.ts). */
export interface ContractOffer extends ContractTerms {
  id: number; // also the id of the contract once accepted
  offeredAt: number; // gameTime
  expiresAt: number; // gameTime: gone, without penalty, if not answered by then
}

/** An accepted contract whose ship is still to come or still in port. */
export interface Contract extends ContractTerms {
  id: number;
  acceptedAt: number; // gameTime
  /** The ship's id, kept from acceptance on, so its export containers can be booked on it. */
  shipId: number;
  /** The ship's name, given at acceptance ("Feeder 4"); a rename of the ship changes it too. */
  shipName: string;
  arrived: boolean; // the ship has entered the map
}

/**
 * How a contract ended: met = every SLA limit kept; late = served, but over
 * a limit (penalty per hour); missed = the ship left for another port (penalty).
 */
export type ContractOutcome = 'met' | 'late' | 'missed';

/**
 * A closed contract (saved in contracts.history). The SLA data for the
 * reputation (Task 23): closedAt says when, the rest how well.
 */
export interface ContractRecord {
  id: number;
  lineId: string;
  shipName: string;
  shipId: number;
  outcome: ContractOutcome;
  waitedS: number; // at anchor until a tugboat took it, or until it left
  berthS: number; // 0 when missed
  waitOverS: number; // waitedS over the SLA limit
  berthOverS: number; // berthS over the SLA limit
  weatherS: number; // of waitedS + berthS, held by the weather (counted all the same)
  penalty: number; // rupiah
  closedAt: number; // gameTime
}

/** Every contract of the game (runtime state, saved as `contracts`). */
export interface ContractsState {
  offers: ContractOffer[]; // in id order
  active: Contract[]; // in id order
  history: ContractRecord[]; // oldest first, at most MAX_HISTORY (systems/contracts.ts)
  nextOfferAt: number; // gameTime the next offer comes
}

/**
 * The ledger: the total of one kind on one game day (runtime state, saved
 * in economy.ledger). amount is in rupiah: positive = income, negative = cost.
 */
export interface LedgerEntry {
  day: number; // whole game days since the start: floor(gameTime / 86400)
  kind: LedgerKind;
  amount: number;
}

/** Equipment on board a carrier. */
export interface ShipCargo {
  equipmentId: string; // item in equipment.json
  count: number; // units still on board
  unloaded: number; // units put on the quay so far
  boughtAt: number; // gameTime of the order, for the units
  /** Berthed: gameTime the next unit may come off (it waits longer while the quay has no room). */
  nextAt?: number;
}

export type EquipmentKind = 'hmc' | 'rtg' | 'reachStacker' | 'terminalTruck' | 'tug';

export type UnitState =
  'onOrder' | 'delivering' | 'idle' | 'working' | 'traveling' | 'inService' | 'broken';

/** What a tugboat is doing for a ship: bringing it in, or taking it out. */
export interface TugTask {
  /** return (since save version 28): a ship at a quay with no HMC, towed back to the anchorage (GDD 3.4.5.3). */
  kind: 'fetch' | 'escort' | 'return';
  shipId: number;
  /**
   * Escort: the ship is off the quay and towed over the sea to the base (since save version 18).
   * Return: off the quay, towed to its anchor spot.
   */
  pulledOff?: boolean;
}

/** One piece of equipment the player owns (runtime state, saved). */
export interface Unit {
  id: number;
  equipmentId: string; // item id in equipment.json
  kind: EquipmentKind; // the kind of that item
  name: string; // default: kind label and a number per kind, "HMC 1" (sim/naming.ts)
  state: UnitState;
  pos: Vec2;
  heading: number; // radians
  condition: number; // 0..1, drops with use
  hoursUsed: number;
  boughtAt: number; // gameTime
  /** The job it works for (not a terminal truck: that has truckJobs). */
  jobId?: number;
  /**
   * Terminal truck: its load, at most two slots (one 40 ft, or two 20 ft
   * for the same block or ship): the jobs of the containers it carries or
   * goes to fetch, in the order they were given. None = free.
   */
  truckJobs?: number[];
  /** Points still to sail or drive through, in order (route[0] next). Empty = not moving. */
  route?: Vec2[];
  tugTask?: TugTask; // a tugboat working for a ship; none = idle or going back to base
  /** Where the player posted it (GDD 3.5): none = not posted yet. Tugboats have none. */
  post?: UnitPost;
  /** The player asked for a service: it takes no new work, and starts the service once free. */
  serviceAsked?: boolean;
  /** inService: gameTime the service or repair is done. */
  serviceUntil?: number;
  /** broken (and inService while it is repaired): what happened to it. */
  fault?: FaultKind;
  /**
   * Game seconds it ran (working or on its way) since its last fault check.
   * The chance of a fault over that time is drawn once it is free again
   * (systems/maintenance.ts). None = it has not run since.
   */
  riskS?: number;
  /** Level of its unit upgrade (sim/upgrades.ts): faster. None = not upgraded. */
  speedLevel?: number;
  /** HMC: what its hook does now, or did last (systems/cranes.ts). None = parked boom. */
  motion?: CraneMotion;
  /** RTG or reach stacker: what its spreader does now, or did last (systems/yard.ts). None = parked. */
  yardMotion?: YardMotion;
  /**
   * Off the road, driving straight to this spot at its own speed (sim/offRoad.ts):
   * into the place it was posted to, or (a terminal truck) its spot in a block's drive lane.
   */
  parkAt?: Vec2;
  /** traveling or delivering: gameTime it last moved (systems/units.ts travelHeld). */
  movedAt?: number;
}

/**
 * One key pose of a yard machine (RTG or reach stacker) and its spreader
 * (shared/yardMachines.ts). At gameTime t the machine's middle stands
 * `body` meters along its block from the motion's center, turned to
 * `heading`; the spreader hangs x meters forward and z meters to the left
 * of that middle (in the machine's own frame), its bottom at world height
 * y, its long side turned to `yaw`. RTG: x = 0 and z is the trolley across
 * the gantry. Reach stacker: z = 0 and x is the reach of its boom.
 */
export interface YardKey {
  t: number;
  body: number;
  heading: number;
  x: number;
  z: number;
  y: number;
  yaw: number;
}

/**
 * What a yard machine's spreader does (runtime state, saved with the
 * unit), like CraneMotion: key poses in time order, straight lines
 * between them (headings the short way). After the last key the spreader
 * stays in that pose relative to the machine. latchAt: gameTime the
 * spreader locks onto or lets go of the container (null once done);
 * endAt: the time of the last key.
 */
export interface YardMotion {
  center: Vec2;
  /** The block's rotation: `body` moves along it. */
  along: number;
  keys: YardKey[];
  latchAt: number | null;
  endAt: number;
  /** The container this half moves (a rehandled one may not be the job's). */
  containerId: number;
  /** Length the spreader is set to. */
  spreader: ContainerSize;
  half: 'pick' | 'place';
}

/**
 * What can go wrong with a piece of equipment (GDD 5.5): breakdown = it
 * stops until it is repaired; accident = a work accident, it stops too, and
 * the government fines the terminal.
 */
export type FaultKind = 'breakdown' | 'accident';

/**
 * One breakdown or work accident (runtime state, saved as `incidents`):
 * the data the reputation uses (Task 23). at says when.
 */
export interface Incident {
  kind: FaultKind;
  unitId: number;
  equipmentId: string;
  at: number; // gameTime
  condition: number; // the unit's condition then, 0..1
  fine: number; // rupiah (accidents only)
}

/**
 * Where a land unit works: an HMC on a quay, an RTG or reach stacker in a
 * container yard, a terminal truck in the terminal's pool (systems/units.ts).
 */
export type UnitPost =
  { at: 'quay'; quayId: number } | { at: 'yard'; blockId: number } | { at: 'pool' };

/**
 * Bought equipment on its way (runtime state, saved as `orders`). Batch k
 * (0 = first) of delivery.batch units is due at orderedAt + leadDays +
 * k x rules.json deliveries.batchGapH (systems/deliveries.ts).
 */
export interface EquipmentOrder {
  id: number;
  equipmentId: string;
  count: number;
  orderedAt: number; // gameTime
  sent: number; // units already on their way: through the gate, on a carrier, or sailing in
}

/**
 * What a job does with its container (GDD 3.6.3, systems/jobs.ts):
 * discharge = from a berthed ship to a stack in an import yard block;
 * pickup = from the yard onto the cargo owner's truck, out through the gate;
 * receive = an export container comes in on its shipper's truck, through
 *   the gate, to a stack in an export yard block (Task 19);
 * load = from the yard onto the ship it is booked on (Task 19).
 */
export type JobKind = 'discharge' | 'pickup' | 'receive' | 'load';

/**
 * Where a job is:
 * quay = an HMC takes the container off the ship; a terminal truck comes under it.
 *   load: the truck brings it to the HMC, which puts it on board;
 * toYard = on the terminal truck, driving to the yard block;
 * yard = the truck stands in the block's drive lane; yard equipment lifts;
 * waiting = in the yard until the cargo owner's truck sets off (startAt).
 *   receive: at its shipper until the truck sets off (startAt);
 *   load: in the yard until its ship is berthed and unloaded;
 * toBlock = that truck drives in through the gate to the block (load: a terminal truck);
 * out = on that truck, driving out through the gate (receive: the empty truck).
 */
export type JobStage = 'quay' | 'toYard' | 'yard' | 'waiting' | 'toBlock' | 'out';

/** One stack in a yard block: a bay and a row (the tier is the top of the stack). */
export interface YardStack {
  blockId: number;
  bay: number;
  row: number;
}

/** One stack on board a ship: a bay (20 ft bays from the bow), a row, and in the hold or on deck. */
export interface ShipStack {
  bay: number;
  row: number;
  deck: boolean;
}

/** One container move in the job queue (runtime state, saved). */
/**
 * A half of a 40 ft chassis, where one of two 20 ft containers stands
 * (shared/chassis.ts): fore = toward the tractor, aft = toward the rear.
 */
export type ChassisSlot = 'fore' | 'aft';

export interface Job {
  id: number;
  kind: JobKind;
  containerId: number;
  stage: JobStage;
  shipId?: number; // discharge: the ship it comes off; receive, load: the ship it goes on
  craneId?: number; // discharge, load: the HMC
  /** discharge, load: the terminal truck (a unit); pickup, receive: the cargo owner's truck (a vehicle id). */
  truckId?: number;
  /** discharge, load: its half of the chassis, when the truck carries two 20 ft (none = the middle). */
  truckSlot?: ChassisSlot;
  /** The truck stands at its service spot (under the crane, in the block's drive lane). */
  truckParked?: boolean;
  /** pickup, receive: where the cargo owner's truck is (it is not a unit), and its heading. */
  truckPos?: Vec2;
  truckHeading?: number;
  passedGate?: boolean; // pickup, receive: the cargo owner's truck went through the gate this way
  /** pickup, receive: off the road, the cargo owner's truck drives straight to this spot in the block. */
  truckTo?: Vec2;
  yardUnitId?: number; // the RTG or reach stacker
  to?: YardStack; // discharge, receive: the stack it goes to, kept for it
  rehandleTo?: YardStack; // pickup, load: a container on top of it is moved here first
  toShip?: ShipStack; // load: where on board it goes, kept for it (the tier is the top then)
  startAt?: number; // pickup, receive: gameTime the cargo owner's truck sets off
}

/**
 * The weather (GDD 5.5, systems/weather.ts): clear, rain, strong wind, or
 * a storm. The wind of each spell decides what stops (rules.json weather).
 */
export type WeatherState = 'calm' | 'rain' | 'windy' | 'storm';

/** One spell of weather: what, how strong the wind is (whole m/s), and how long (game seconds). */
export interface WeatherSpell {
  state: WeatherState;
  windMs: number;
  durationS: number;
}

/**
 * The weather now (saved as `weather`). The next spell is rolled when this
 * one starts, so the forecast and the warning before a storm are exact.
 * The weather has its own random numbers (World.weatherRng, seeded from the
 * game seed, its state saved with this), so it never shifts the other
 * systems' numbers.
 */
export interface WeatherNow {
  state: WeatherState;
  windMs: number;
  since: number; // gameTime this spell started
  until: number; // gameTime it ends and `next` starts
  next: WeatherSpell;
  warned: boolean; // the weatherWarning for `next` was sent
}

/**
 * A yard block: a grid of bays x rows, stacked up to a tier.
 * bays is counted in 20 ft bays and is even: two bays make one slot of the
 * fixed slot grid (GDD 4.3). A slot lane (the same slot in every row, one
 * line across the block) holds one container size only (slotSizes). Slot
 * and row sizes are in shared/geometry.ts.
 * origin is the outer corner of bay 0, row 0. Bays run in the direction of
 * rotation (radians, 0 = east, counter-clockwise seen from above). Rows run
 * 90 degrees to the left of that.
 */
export interface YardBlock {
  id: number;
  origin: Vec2;
  rotation: number;
  bays: number;
  rows: number;
  /**
   * Container size of each slot lane (length = bays / 2, index = slot):
   * a 20 ft lane or a 40 ft lane, the same in every row and tier.
   */
  slotSizes: YardSlotSize[];
  use: ContainerFlow;
}

/** The one container size a yard slot lane holds. */
export type YardSlotSize = ContainerSize;

/** One fictional shipping line (src/data/shipping-lines.json). */
export interface ShippingLine {
  id: string;
  name: string;
  color: string; // CSS hex color, used for its containers
  kodePrefix: string; // 3 letters, start of the container code
  importTeu: NumberRange; // TEU to discharge per ship call (its offers, GDD 5.3.1)
  exportTeu: NumberRange; // TEU to load per ship call
}

export interface ShippingLinesData {
  version: number;
  lines: ShippingLine[];
}

/** A corrugated wall: trapezoid ribs side by side (render/models/container.ts). */
export interface CorrugationSpec {
  pitchM: number; // one rib and the flat between it and the next
  outerFlatM: number; // the flat top of a rib
  depthM: number; // how far a rib stands out
  insetM: number; // rib tops behind the outer face of the frame
}

/**
 * src/data/containers.json: ISO outside sizes of the containers and the
 * sizes of the details of their 3D model (GDD 3.1, 7.1). The outside sizes
 * must match CONTAINER_LENGTH_M and friends in shared/geometry.ts, which
 * place them in the yard (tests/containerModel.test.ts checks it).
 */
export interface ContainerSpec {
  version: number;
  lengthM: Record<ContainerSize, number>;
  widthM: number;
  heightM: number;
  highCubeHeightM: number;
  detail: {
    cornerCasting: { lengthM: number; widthM: number; heightM: number };
    cornerPostInsetM: number; // corner posts behind the outer faces of the castings
    railDepthM: number; // rails: how deep they go in from the outer face
    railInsetM: number; // rails behind the outer faces of the castings
    topSideRailHeightM: number;
    bottomSideRailHeightM: number;
    topEndRailHeightM: number; // the door header and the front header
    bottomEndRailHeightM: number; // the door sill and the front sill
    roofInsetM: number; // roof below the top of the castings
    sideWall: CorrugationSpec;
    frontWall: CorrugationSpec; // the blind end, opposite the doors
    door: {
      insetM: number; // door faces behind the end of the container
      seamM: number; // gap between the two doors
      lockBarOffsetsM: number[]; // lock bars of one door, from the seam
      lockBarDiameterM: number;
      lockBarStandoffM: number; // lock bars in front of the door face
      handleLengthM: number;
      handleHeightM: number; // above the bottom of the container
      handleSectionM: number;
    };
  };
  lod1: { bevelM: number }; // the far model: a box with bevelled edges
}

/**
 * Whose containers a ship carries (rules.json cargoOwners, GDD 3.3.7): most
 * belong to the ship's own line, the rest to a few other lines. Drawn per
 * ship, for its imports and its exports apart.
 */
export interface CargoOwnerRules {
  ownShareMin: number; // least part of the containers that are the ship's line's, 0..1
  ownShareMax: number; // most part of them, 0..1
  otherLinesMax: number; // other lines in one load, at most (at least 1 when any is not the ship's)
}

/** src/data/rules.json. More rule numbers are added as their systems are built. */
export interface RulesData {
  version: number;
  startDate: GameStartDate;
  containerMix: {
    teuShare40ft: number; // part of all TEU in 40 ft containers, 0..1 (GDD 3.3)
  };
  build: BuildLimits;
  berth: BerthRules;
  sea: SeaRules;
  yard: YardRules;
  road: RoadRules;
  gate: GateRules;
  truckPool: TruckPoolRules;
  traffic: TrafficRules;
  ships: ShipRules;
  quay: QuayRules;
  tugs: TugRules;
  deliveries: DeliveryRules;
  imports: ImportRules;
  cargoOwners: CargoOwnerRules;
  contracts: ContractRules;
  jobs: JobRules;
  gateTrucks: GateTruckRules;
  maintenance: MaintenanceRules;
  reputation: ReputationRules;
  weather: WeatherRules;
}

/** The weather of one season (rules.json weather.wet and .dry). */
export interface WeatherSeason {
  /** Hours each kind of weather lasts once it comes. */
  durationH: Record<WeatherState, NumberRange>;
  /**
   * Weights of the weather that follows each kind (need not add up to 1).
   * A kind missing from a list never follows it: no storm straight out of
   * a clear sky.
   */
  next: Record<WeatherState, Partial<Record<WeatherState, number>>>;
}

/** One level of the unit upgrade: speed x speedFactor (1 = no change). */
export interface UnitUpgradeLevel {
  speedFactor: number;
}

/**
 * The upgrade of one unit (src/data/upgrades.json unit, sim/upgrades.ts,
 * Task 25): bought level by level from the unit panel, for that unit only.
 * The price of level n is the unit's price x prices.json
 * upgrades.unitSpeedPriceShare[n - 1].
 */
export interface UnitUpgrade {
  id: string;
  name: string;
  description: string;
  kinds: EquipmentKind[]; // the equipment it fits
  levels: UnitUpgradeLevel[]; // level 1 first
}

/** One level of a terminal upgrade. */
export interface TerminalUpgradeLevel {
  extraYardTiers: number; // tiers added to the stack height of every yard block (in total)
}

/**
 * An upgrade of the whole terminal (upgrades.json terminal), bought level
 * by level; the price of each level is in prices.json upgrades.terminal.
 */
export interface TerminalUpgrade {
  id: string;
  name: string;
  description: string;
  levels: TerminalUpgradeLevel[]; // level 1 first
}

export interface UpgradesData {
  version: number;
  unit: UnitUpgrade;
  terminal: TerminalUpgrade[];
}

/** Prices of the upgrades (prices.json upgrades, Task 25). */
export interface UpgradePrices {
  /** Unit upgrade level n costs the unit's price x [n - 1]. */
  unitSpeedPriceShare: number[];
  /** Rupiah per level, by terminal upgrade id. */
  terminal: Record<string, number[]>;
}

/** Seasonal weather and the wind limits of the equipment (GDD 5.5, systems/weather.ts). */
export interface WeatherRules {
  /** Calendar months (1..12) of the rainy season; the others are the dry season. */
  wetMonths: number[];
  /** A new game has no strong wind and no storm before this many game hours (GDD 6.2). */
  calmStartH: number;
  /** Wind of each kind of weather, m/s (one whole number rolled per spell). */
  windMs: Record<WeatherState, NumberRange>;
  wet: WeatherSeason;
  dry: WeatherSeason;
  /** The warning comes this many game hours before weather that stops the cranes. */
  warnAheadH: number;
  /** HMCs stop above this wind, m/s (safe working limit). */
  craneMaxWindMs: number;
  /** Tugboats (and the ship they tow) sail slower above this wind, m/s. */
  tugSlowWindMs: number;
  /** Their speed then, as a part of the normal speed. */
  tugSlowFactor: number;
  /** Above this wind no tow starts (fetching, escorting, a carrier berthing), m/s. */
  tugMaxWindMs: number;
}

/** Reputation and the Career lose rules (GDD 2.3, systems/reputation.ts). Points on the 0..100 scale. */
export interface ReputationRules {
  /** Reputation of a new game. */
  start: number;
  /** Points per contract closed within its SLA (outcome met). */
  contractMet: number;
  /** Points per contract served late (outcome late): slow service. */
  contractLate: number;
  /** Points per contract whose ship left tired of waiting (outcome missed). */
  contractMissed: number;
  /** Points per equipment breakdown. */
  breakdown: number;
  /** Points per work accident. */
  accident: number;
  /** Career: reputation below this is low: a warning, then a reminder every game month. */
  warnBelow: number;
  /** Career: low for this many game months in a row loses the operating license. */
  loseAfterMonths: number;
}

/** Why a Career game was lost (GDD 2.3): out of money, or the license revoked for low reputation. */
export type GameOverReason = 'bankrupt' | 'reputation';

/**
 * The reputation state (saved). lowSince is the gameTime the reputation
 * last went below warnBelow (Career only), null while it is not low;
 * warnedMonths counts the monthly reminders sent since then.
 */
export interface ReputationState {
  value: number; // 0..100
  lowSince: number | null;
  warnedMonths: number;
}

/**
 * The chance of a fault per hour a unit runs (rules.json maintenance):
 * new + worn x (1 - condition)², so it climbs fast as the condition drops.
 */
export interface FaultChance {
  new: number; // at condition 1
  worn: number; // added at condition 0
}

/** Equipment condition, service, and faults (GDD 3.5 and 5.5, systems/maintenance.ts). */
export interface MaintenanceRules {
  /** Condition lost per hour of running (working or on its way), when new. */
  wearPerHour: number;
  /** Condition lost per game day of age, running or not. */
  agingPerDay: number;
  /** Wear per hour x (1 + this x age / life span): old equipment wears faster. */
  ageWearFactor: number;
  /** A service brings the condition back to 1 - this x age / life span (never below 0). */
  serviceAgeLoss: number;
  /** Game hours a service takes. */
  serviceH: number;
  /** Game hours the repair of a breakdown takes. */
  repairH: number;
  /** Game hours the repair after a work accident takes. */
  accidentRepairH: number;
  breakdownPerHour: FaultChance;
  accidentPerHour: FaultChance;
  /** Both chances x (1 + this x age / life span): old equipment fails more. */
  ageRiskFactor: number;
}

/** A range of numbers, min and max included. */
export interface NumberRange {
  min: number;
  max: number;
}

/** Import containers (GDD 3.3, rules.json imports). */
export interface ImportRules {
  /** Part of the containers that are high cube, 0..1. */
  highCubeShare: number;
  /** Gross weight of a 20 ft container, tons. */
  weight20T: NumberRange;
  /** Gross weight of a 40 ft container, tons. */
  weight40T: NumberRange;
  /** Game hours an import container stays in the yard before its owner's truck comes. */
  dwellH: NumberRange;
}

/** Single-call contracts (GDD 5.3, rules.json contracts, systems/contracts.ts). */
export interface ContractRules {
  /** The ship class of every contract (the MVP has one size, GDD 10.2). */
  shipClassId: string;
  /** Game hours from the start of a new game to the first offer. */
  firstOfferH: number;
  /** Game hours between two offers: max at reputation 0 (rare), min at 100 (often). */
  offerGapH: NumberRange;
  /** The gap is made up to this part longer or shorter at random (0.25 = ±25 %). */
  offerGapJitter: number;
  /** Most offers waiting for an answer at once: no new one comes while this many wait. */
  maxOpenOffers: number;
  /** Game hours an offer waits for an answer (never past the ship's arrival). */
  offerValidH: number;
  /** Game hours from the offer to the ship's arrival (random). */
  arriveAfterH: NumberRange;
  /** Dev tool (devOfferContract): the ship arrives this many game hours after the offer. */
  devArriveAfterH: number;
  /** Game hours before the ship's arrival that the shippers' export trucks come in (random). */
  exportsBeforeH: NumberRange;
  /** SLA: longest wait at the anchorage, game hours (random, whole hours). */
  slaWaitH: NumberRange;
  /** SLA: longest berth time = this + slaBerthPerTeuH x the TEU to move, rounded up to whole hours. */
  slaBerthBaseH: number;
  slaBerthPerTeuH: number;
}

/** The job queue (GDD 3.6.3, rules.json jobs). */
export interface JobRules {
  /**
   * Room kept between two cranes on one quay, or two yard machines in one
   * block, as they move along it (meters).
   */
  unitGapM: number;
  /** A vehicle with no route tries again this often (game seconds). */
  retryS: number;
  /**
   * An HMC swings its load at least this far above everything under it
   * (the ships at its quay, the trucks, the cover stacks), meters.
   */
  hookClearanceM: number;
  /**
   * Terminal trucks bringing loads to one crane at once (two 20 ft on one
   * truck are one load), under the crane or on their way.
   */
  loadsPerCrane: number;
  /**
   * Two 20 ft containers go on one terminal truck only when the crane's
   * spots for them are at most this far apart along the quay (meters): the
   * truck stands under the first, the crane reaches it from the second.
   */
  pairAlongM: number;
  /**
   * A berthed ship with work left but no container taken off or put on
   * board for this long (game seconds) shows in the flow card, with the
   * reason (ShipView.stalled, systems/jobs.ts workHeld).
   */
  stalledAfterS: number;
  /**
   * Every lifting machine (HMC, RTG, reach stacker, later STS and the like)
   * handles containers this many times faster than its catalog
   * movesPerHour (GDD 3.5.2.1). Used only by sim/rail.ts liftS, so the
   * hook motions and the sim go faster together. Driving speeds stay real.
   */
  handlingSpeedFactor: number;
}

/**
 * Sizes of the detailed structure models (structure-models.json, Task 38,
 * render/models/quay.ts, yardBlock.ts, road.ts, gate.ts). The structure's
 * own size is the one the player drew; these are its details.
 */
export interface StructureModelsData {
  version: number;
  quay: {
    coping: { widthM: number; heightM: number }; // the capping beam along the front edge
    edgeLine: { widthM: number; insetM: number }; // faded yellow line behind the bollards
    waterBandM: number; // the darker, wet band of the front wall above the sea
    fender: {
      spacingM: number;
      widthM: number;
      heightM: number;
      depthM: number;
      belowTopM: number;
    };
    bollard: {
      spacingM: number;
      insetM: number; // its middle, back from the front edge
      plateM: number;
      plateHeightM: number;
      diameterM: number;
      heightM: number;
      headM: number;
    };
  };
  trestle: {
    bentSpacingM: number; // a row of piles across the deck every this many meters
    pileDiameterM: number;
    pileGapM: number; // at most this far apart across a bent
    pileInsetM: number;
    cap: { widthM: number; depthM: number }; // the beam on top of a bent, under the deck
    kerb: { widthM: number; heightM: number };
    edgeLine: { widthM: number; insetM: number };
  };
  yard: {
    markWidthM: number; // old yards (legacyLane): the line between the 15 m drive lane and the slots
    laneLineWidthM: number; // old yards: the line between the drive lane and the slots
    /** A white plus at every slot corner: each arm this long from the corner, this wide. */
    plus: { armM: number; widthM: number };
    /** The RTG wheel tracks: an orange border this wide, and slanted hatch lines across them. */
    wheelTrack: { lineM: number; hatchSpacingM: number; hatchWidthM: number };
    /** One-way arrows in the truck lane, every spacingM (as the road arrows). */
    arrow: { spacingM: number; lengthM: number; widthM: number; headM: number };
    /** The painted IMP or EXP: letter height (across the lane), stroke, and gap between letters. */
    letter: { heightM: number; strokeM: number; gapM: number };
    lamp: {
      heightM: number;
      insetM: number; // from the block's corner, both ways
      footM: number;
      footHeightM: number;
      poleBaseM: number;
      poleTopM: number;
      headWidthM: number;
      headHeightM: number;
      headDepthM: number;
    };
  };
  road: {
    markWidthM: number;
    dashM: number;
    gapM: number;
    edgeInsetM: number; // the edge lines, in from the road's sides
    /** A four-lane road's middle: two solid lines this wide, gapM apart. */
    middle: { widthM: number; gapM: number };
    arrow: { spacingM: number; lengthM: number; widthM: number; headM: number };
  };
  gate: {
    laneM: number;
    /** A wing across the gate on one pillar: under the middle at clearM, rising riseM to its edges. */
    canopy: {
      clearM: number;
      lengthM: number;
      middleM: number;
      edgeM: number;
      riseM: number;
      overhangM: number;
    };
    /** The one pillar (base and top widths) and the spine under the canopy. */
    pillar: { baseM: number; topM: number; spineM: number };
    curb: { thicknessM: number; heightM: number };
    island: { widthM: number; heightM: number; insetM: number };
    booth: { lengthM: number; widthM: number; heightM: number };
    barrier: { postM: number; postHeightM: number; armM: number; openDeg: number };
    stopLineM: number;
  };
}

/** The cargo owners' trucks that come through the gate (rules.json gateTrucks). */
export interface GateTruckRules {
  lengthM: number;
  maxSpeedKmh: number;
  deckHeightM: number; // top of the chassis, where a container stands
  truckModel: TruckModelSpec; // render/models/truck.ts
}

/** Bought equipment on its way (GDD 3.5.4, rules.json deliveries). */
export interface DeliveryRules {
  /** Most units in one order. */
  maxPerOrder: number;
  /** Game hours between two batches of one order. */
  batchGapH: number;
  /** Game hours to unload one unit from a carrier onto the quay. */
  unloadPerUnitH: number;
  /** A unit from the dealer drives this far along the city road before it reaches the terminal's road. */
  roadApproachM: number;
}

/** Tugboats (GDD 3.4, rules.json tugs). */
export interface TugRules {
  /** Idle tugs wait side by side at their base, this far apart (meters). */
  baseSpacingM: number;
  /** Water between a towing tug's stern and the ship's bow (meters). */
  towGapM: number;
}

/** Ships at the anchorage (GDD 3.4, rules.json ships). */
export interface ShipRules {
  /** A ship waits at anchor at most this long (game hours), then leaves for another port. */
  maxAnchorWaitH: number;
  /** Hours before an anchored ship gets late (its SLA wait) or leaves: a warning (shipWaitWarning). */
  waitWarnH: number;
  /** Distance between two anchor spots in the anchorage, meters. */
  anchorSpacingM: number;
  /** Water between a berthed ship's side and the quay front, meters. */
  berthGapM: number;
  /** A towed ship turns in toward its berth from this far out from the quay front, meters. */
  approachOffsetM: number;
}

/**
 * The lanes of a quay, from the water inward (GDD 4.3, shared/quayLanes.ts):
 * the HMC lane (as wide as the widest HMC), the truck lane under the crane
 * (as wide as a terminal truck), a row for the hatch cover stacks and a
 * buffer, and the return road. Meters.
 */
export interface QuayRules {
  frontGapM: number; // quay front to the HMC lane
  laneGapM: number; // between the HMC lane, the two truck lanes, and the cover row
  coverRowM: number; // width of the cover row (a cover lies turned: its length across the row)
  coverGapM: number; // between two cover stacks along the row
  coverStackMax: number; // covers in one stack
  returnLaneM: number; // the road along the back of the quay, trucks going back
  minWidthM: number; // narrowest quay that may be built (at least all the lanes)
  turnRadiusM: number; // trucks turn from the truck lanes into the return lane (and back) on this radius
  turnMarginM: number; // between a turn and the quay's end
  /** Room kept around equipment parked on a quay (unloaded from a carrier), meters. */
  parkGapM: number;
}

/** Vehicles on the road graph (GDD 3.6, rules.json traffic). */
export interface TrafficRules {
  /** Space kept to the vehicle in front, bumper to bumper, meters. */
  safeGapM: number;
  /** Smallest junction box: a vehicle waits this far before a node at least, meters. */
  minJunctionM: number;
  /**
   * Added to the box of a junction (not of a joint in a straight road):
   * room for a long vehicle swinging through a turn, meters.
   */
  junctionClearM: number;
  /** A* cost added per vehicle already on an edge, game seconds. */
  congestionPenaltyS: number;
  /** A vehicle held up this long (game seconds) looks for another route. */
  rerouteAfterS: number;
  /** A cached route is found again after this long (game seconds), for fresh congestion. */
  routeCacheS: number;
  /** A unit on its way that has not moved this long (game seconds) says why in its panel. */
  stuckAfterS: number;
}

/** Build prices in rupiah per m² of area (prices.json buildCost). */
export interface BuildCosts {
  testBoxPerM2: number; // test object of the design mode (Task 10)
  quayPerM2: number;
  trestlePerM2: number;
  yardPerM2: number; // yard block: paved ground with the slot grid painted on
  roadPerM2: number;
  gatePerM2: number; // a gate has one fixed size (rules.json gate), so in effect one price
  truckPoolPerM2: number; // paved lot with lane lines
  /** Share of the build cost paid back for the area a resize takes off a quay or container yard. */
  resizeRefundShare: number;
}

/**
 * Price of one unit of equipment, what it costs per hour while running
 * (fuel, power), and what a service and a repair cost when it is new (Task 22).
 */
export interface EquipmentPrice {
  price: number;
  opCostPerHour: number;
  servicePrice: number;
  repairPrice: number;
}

/** What the terminal charges its customers (GDD 5.1, income in the MVP), in rupiah. */
export interface Tariffs {
  /** Stevedoring: per container taken off or put on board, by size. */
  stevedoringPerBox: Record<ContainerSize, number>;
  /** Storage: per TEU per started day in the yard, after the free days. */
  storagePerTeuDay: number;
  /** The first days in the yard are free. */
  storageFreeDays: number;
  /** Berth fee (dockage): per meter of ship length per started hour at the quay. */
  berthPerMeterHour: number;
}

/**
 * src/data/prices.json: every price and tariff of the game (Task 20). The
 * currency is the rupiah; amounts are whole rupiah, close to real prices
 * in Indonesia but not exact, balanced after playtest.
 */
export interface PricesData {
  version: number;
  startingMoney: number; // money at the start of a new game (GDD 5.2)
  buildCost: BuildCosts;
  /**
   * By item id in equipment.json. Running cost is fuel and power only
   * (wages are not in the MVP, GDD 10.3), paid while working or on its way.
   */
  equipment: Record<string, EquipmentPrice>;
  tariffs: Tariffs;
  contracts: ContractPrices;
  maintenance: MaintenancePrices;
  upgrades: UpgradePrices;
}

/** Money of the maintenance (prices.json maintenance, Task 22). */
export interface MaintenancePrices {
  /**
   * Service and repair cost more with age: price x (1 + this x age / life
   * span), the age counted in whole game days (GDD 5.2.4).
   */
  costAgeFactor: number;
  /** The government's fine for one work accident (GDD 5.2.6), rupiah. */
  accidentFine: number;
}

/** Money of the contracts (prices.json contracts, Task 21). */
export interface ContractPrices {
  /** An offer's stevedoring tariff = tariffs.stevedoringPerBox x a factor in this range (random). */
  rateFactor: NumberRange;
  /** Penalty per started game hour over each SLA limit (rupiah). */
  latePenaltyPerHour: number;
  /** Penalty per TEU of the contract when its ship leaves for another port (rupiah). */
  missPenaltyPerTeu: number;
}

/**
 * The parts of rules.json and prices.json the design mode needs (sent to
 * the UI in FullState).
 */
export type BuildRules = Pick<
  RulesData,
  'build' | 'berth' | 'yard' | 'road' | 'gate' | 'truckPool'
> &
  Pick<PricesData, 'buildCost'> & {
    /** Narrowest quay: all its lanes (shared/quayLanes.ts), from rules.json quay and equipment.json. */
    quayMinWidthM: number;
    /** The longest terminal truck (equipment.json footprint): a truck pool slot's length. */
    truckLengthM: number;
  };

/** The truck pool's parking (rules.json truckPool, shared/truckPool.ts). */
export interface TruckPoolRules {
  laneM: number; // width of one parking lane
  gapM: number; // between two trucks one behind the other
  edgeM: number; // kept clear along the lot's edges
}

/** Limits on what may be built (rules.json build). */
export interface BuildLimits {
  /** Longest trestle: places farther from the shore cannot be built on (GDD 4.1). */
  trestleMaxLengthM: number;
}

/** Berthing rule (GDD 3.4.7, rules.json berth). Sea depth is not used (GDD 4.1). */
export interface BerthRules {
  safetyLengthM: number; // quay stretch needed = ship length + this
  waterSampleOffsetM: number; // water is looked for this far out from the quay front
}

/** Ships at sea (GDD 3.6, rules.json sea; sim/nav/seaGrid.ts, sim/sea.ts). */
export interface SeaRules {
  /** A ship sails only where the land is at least half its beam plus this away. */
  marginM: number;
  /** Most a ship sails off the sea grid, in a straight line, to reach a berth or leave one. */
  linkMaxM: number;
  /** Radius of the anchorage the sim picks in open water. */
  anchorageRadiusM: number;
  /** The tugboat base lies this far past the anchorage's edge, toward the map center. */
  tugBaseOffsetM: number;
}

/** How a drawn yard block is split into slots (GDD 4.3, rules.json yard). */
export interface YardRules {
  /**
   * An empty buffer this long (meters, one 40 ft container) at both ends
   * (short sides) of a yard with buffers (YardBlockShape.noEndBuffer
   * missing): never stacked on, where the trucks come in from the road and
   * go out to it (GDD 4.3.3).
   */
  endBufferM: number;
  /**
   * Old yards only (YardBlockShape.legacyLane): width of the drive lane
   * for trucks and yard equipment along one long side of a block.
   */
  equipmentLaneM: number;
  /** Stack height used for the capacity shown in the design mode. */
  capacityTiers: number;
  /**
   * A truck served in the drive lane stands with its middle this far from
   * the first row's outer edge (close to the stacks, under an RTG).
   */
  truckLineM: number;
  /** The truck's outer side, this far from the first row: yard machines keep clear of it. */
  truckSideM: number;
  /** Rows of a new yard (GDD 4.3.3): at least minRows, at most maxRows, plus one truck lane. */
  minRows: number;
  maxRows: number;
  /** The truck lane: from the first row's outer edge out to this far (one truck). */
  truckLaneM: number;
  /** Width of an RTG wheel track, centered under the RTG's legs (shared/yardMachines.ts). */
  wheelTrackM: number;
  /** The yard's edge on the truck lane side, this far out from the first row's outer edge. */
  nearEdgeM: number;
  /** The yard's edge on the other side, this far beyond the last row. */
  farEdgeM: number;
  /** A reach stacker works from outside the yard: this wide a free strip beyond the truck lane edge. */
  reachStackerApronM: number;
}

/** Roads drawn by the player (GDD 3.6 and 4.3, rules.json road). */
export interface RoadRules {
  minWidthM: number;
  maxWidthM: number;
  fourLaneMinWidthM: number; // a four-lane road (RoadShape.lanes) is at least this wide
  /**
   * Road pieces closer than this (meters, past the edge of the other
   * piece) count as joined in the road graph, and so does a road and the
   * structure it touches (shared/roadGraph.ts).
   */
  joinToleranceM: number;
  /** Smallest radius of a curved road's center line, meters (a terminal truck's turning circle). */
  minCurveRadiusM: number;
  /** Shortest road that may be built, meters along its center line. Older saves keep shorter ones. */
  minLengthM: number;
}

/** The gate (rules.json gate): one fixed size, trucks drive through it along lengthM. */
export interface GateRules {
  lengthM: number;
  widthM: number;
}

/** How bought equipment arrives (GDD 3.5): over the road, by sea, or sailing itself. */
export interface EquipmentDelivery {
  by: 'road' | 'sea' | 'self';
  leadDays: number;
  batch: number;
}

/**
 * One item of src/data/equipment.json (docs/architecture.md section 9.2).
 * Brands are made up; refModel is the real model it is based on (team only,
 * never shown). specs has the numbers of its kind.
 */
export interface EquipmentItem {
  id: string;
  kind: EquipmentKind;
  brand: string;
  model: string;
  refModel: string;
  lifeYears: number; // price and running cost: prices.json
  delivery: EquipmentDelivery;
  specs: {
    teuCapacity?: number; // terminal truck
    maxSpeedKmh?: number; // every land unit: driving on the roads
    movesPerHour?: number; // cranes and yard equipment, before rules.json jobs.handlingSpeedFactor
    outreachM?: number; // HMC
    maxLiftT?: number;
    stackTiers?: number; // RTG, reach stacker
    spanRows?: number; // RTG: container rows between its legs
    speedKn?: number; // tugboat, sailing on its own
    bollardPullT?: number; // tugboat
    deckHeightM?: number; // terminal truck: top of its chassis, where a container stands
  };
  footprint: { lengthM: number; widthM: number };
  /**
   * HMC, RTG, reach stacker: the parts of one half cycle (slew is the traverse for the
   * yard machines; shares of liftS = 3600 / movesPerHour / 2 /
   * rules.json jobs.handlingSpeedFactor / upgrade, adding up to 1).
   */
  cycle?: CraneCycle;
  /** HMC: sizes of the procedural model (render/models/hmc.ts). */
  modelSpec?: HmcModelSpec;
  /** Terminal truck: sizes of the tractor and chassis model (render/models/truck.ts). */
  truckModel?: TruckModelSpec;
  /** Tugboat: sizes of the hull and superstructure model (render/models/tugboat.ts). */
  tugModel?: TugModelSpec;
  /** RTG: sizes of the gantry model (render/models/rtg.ts, shared/yardMachines.ts). */
  rtgModel?: RtgModelSpec;
  /** Reach stacker: sizes of the model (render/models/reachStacker.ts, shared/yardMachines.ts). */
  reachStackerModel?: ReachStackerModelSpec;
}

/**
 * Sizes of an RTG model (equipment.json rtgModel), meters. Along = its
 * travel along the block (+x, footprint.lengthM between the sill ends),
 * across = z: the span from leg to leg is not fixed, it follows the rows
 * of the block it works in (shared/yardMachines.ts rtgFrame).
 */
export interface RtgModelSpec {
  liftHeightM: number; // the spreader's bottom at its highest
  legClearM: number; // between a leg and the truck's outer side, or the last row
  leg: { widthM: number; depthM: number }; // a leg's section: across, along
  sill: { heightM: number; widthM: number }; // the beam along the bottom of each side
  wheel: { diameterM: number; widthM: number }; // two at each end of a sill
  girder: { depthM: number; widthM: number; gapM: number }; // two across the top, gapM apart along
  trolley: { lengthM: number; widthM: number; heightM: number }; // runs on the girders, across
  cabin: { lengthM: number; widthM: number; heightM: number }; // hangs under the trolley
  engine: { lengthM: number; widthM: number; heightM: number }; // the genset on one sill
  spreader: { heightM: number; headblockM: number };
}

/**
 * Sizes of a reach stacker model (equipment.json reachStackerModel),
 * meters. Along = its heading (+x), y up from the ground; "forward" is
 * measured from its middle (its sim position).
 */
export interface ReachStackerModelSpec {
  frontM: number; // its middle to its front (where the front tyres end)
  truckClearM: number; // its front stays this far from a served truck's side
  chassis: { widthM: number; heightM: number; clearanceM: number; rearM: number }; // rearM: middle to the rear
  wheel: {
    frontM: number; // diameter, front (twin tyres)
    rearM: number; // diameter, rear (steering)
    widthM: number;
    frontAxleM: number; // forward of the middle
    rearAxleM: number; // forward of the middle (< 0: behind it)
  };
  cab: { forwardM: number; lengthM: number; widthM: number; heightM: number };
  counterweight: { lengthM: number; heightM: number };
  boom: {
    pivotForwardM: number; // its foot, forward of the middle (< 0: behind it)
    pivotHeightM: number;
    baseLengthM: number; // the outer section, foot to its mouth
    maxExtensionM: number; // the inner section out of the mouth, at most
    depthM: number;
    widthM: number;
  };
  cylinder: { forwardM: number; heightM: number; boomAtM: number; diameterM: number }; // lift ram: frame to boom
  head: { dropM: number }; // boom tip down to the spreader's top
  spreader: { heightM: number };
}

/**
 * Sizes of a tugboat model (equipment.json tugModel, render/models/tugboat.ts),
 * meters. The footprint is the whole boat with its fenders; the hull lies
 * inside it by fenderM all round. Along = the heading (+x), across = z,
 * y up from the keel. "forwardM" places a part's middle forward of the
 * boat's middle (< 0: aft of it).
 */
export interface TugModelSpec {
  depthM: number; // keel to the main deck at the side
  draftM: number; // keel to the waterline
  bowM: number; // the rounded bow, from its tip back to the straight sides
  sternCornerM: number; // the cut corners of the transom
  bulwarkM: number; // height of the wall round the deck edge
  forecastle: { lengthM: number; heightM: number }; // raised foredeck from the bow tip, above the main deck
  fender: {
    thicknessM: number; // the thick rubber at bow and stern (the footprint margin)
    heightM: number;
    stripM: number; // thickness of the rubbing band along the sides
    tyreM: number; // diameter of the tyres hung along the sides
    tyreWidthM: number;
    tyreSpacingM: number;
  };
  deckhouse: { forwardM: number; lengthM: number; widthM: number; heightM: number }; // on the forecastle
  wheelhouse: {
    forwardM: number;
    lengthM: number;
    widthM: number;
    heightM: number;
    windowM: number; // the window band all round, under the roof
  };
  mast: { heightM: number }; // on the wheelhouse roof
  exhaust: { heightM: number; diameterM: number }; // two stacks behind the wheelhouse
  towingPost: { forwardM: number; heightM: number; widthM: number }; // the H-bitt on the aft deck
  winch: { forwardM: number; lengthM: number; widthM: number; heightM: number }; // towing winch, aft deck
}

/**
 * Sizes of a truck model: a tractor head pulling a 40 ft container chassis
 * (equipment.json truckModel for the terminal truck, rules.json gateTrucks
 * for the cargo owners' trucks; render/models/truck.ts). Meters. Along =
 * the truck's heading (+x), across = z (+z is the right side), y up from
 * the ground. The deck height (where a container stands) is the terminal
 * truck's specs.deckHeightM, or gateTrucks.deckHeightM.
 */
export interface TruckModelSpec {
  /**
   * The middle of the chassis deck (a 40 ft container's middle), forward of
   * the vehicle's middle (its sim position). 0 for the terminal truck: the
   * HMC puts a container at the truck's position.
   */
  loadForwardM: number;
  tractor: {
    lengthM: number;
    widthM: number;
    frameHeightM: number; // top of the frame rails
    frontAxleM: number; // front bumper to the front axle
    rearAxleM: number; // front bumper to the first rear axle
    rearAxles: number; // 1, or 2 (a tandem)
    axleSpacingM: number; // between the tandem axles
    wheelM: number; // diameter
    tyreM: number; // width of one tyre; the rear wheels are twin tyres
    fifthWheelM: number; // front bumper to the middle of the fifth wheel (the kingpin)
    cab: {
      frontM: number; // front bumper to the cab's front
      lengthM: number;
      widthM: number;
      floorM: number; // its underside above the ground
      topM: number; // its roof above the ground
      sideM: number; // its middle right (+) or left (-) of the truck's middle
    };
    /** The engine cover (absent on a cab-over tractor). */
    hood?: { lengthM: number; widthM: number; heightM: number; sideM: number };
    tank: { lengthM: number; diameterM: number }; // fuel tank, on the side
    exhaust: { topM: number; diameterM: number }; // upright pipe behind the cab
  };
  chassis: {
    lengthM: number;
    widthM: number;
    beamM: number; // depth of the main beams under the deck
    kingpinM: number; // the chassis front to its kingpin
    axleM: number; // the chassis rear to the middle of its axle group
    axles: number;
    axleSpacingM: number;
    wheelM: number;
    tyreM: number; // width of one tyre (twin tyres)
    legsM: number; // the chassis front to its landing legs; 0 = none
  };
  maxArticulationDeg: number; // tractor against chassis, in a tight turn
  maxSteerDeg: number; // the front wheels
}

/**
 * One half of a crane cycle (pick a load up, or put it down), as shares of
 * its time: slew (turn and luff to above the spot, hook at travel height),
 * lower (hook down), latch (twistlocks on or off), hoist (hook up again).
 */
export interface CraneCycle {
  slew: number;
  lower: number;
  latch: number;
  hoist: number;
}

/**
 * Sizes of the HMC model (equipment.json modelSpec, render/models/hmc.ts),
 * meters. Along = the crane's heading (+x), across = z, y up from the
 * ground. The boom is outreachM - boom.pivotForwardM long, so at its
 * lowest it reaches specs.outreachM.
 */
export interface HmcModelSpec {
  undercarriage: {
    lengthM: number;
    widthM: number;
    heightM: number; // top of the undercarriage (the slewing ring)
    clearanceM: number; // ground to its underside
    axles: number; // wheel lines along each side
    wheelM: number; // wheel diameter
  };
  outrigger: { padM: number; beamM: number }; // pads at the corners of the footprint
  superstructure: {
    lengthM: number;
    widthM: number;
    heightM: number; // machinery house on the slewing ring
    tailM: number; // from the slewing axis back to its rear (the counterweight)
    counterweightM: number; // depth of the counterweight block at the rear
  };
  tower: { heightM: number; widthM: number; forwardM: number }; // its middle, forward of the axis (< 0: behind)
  cabin: { lengthM: number; widthM: number; heightM: number; belowTopM: number };
  boom: {
    pivotForwardM: number; // boom foot, forward of the slewing axis
    pivotHeightM: number;
    depthM: number; // lattice depth at the foot
    widthM: number;
    tipDepthM: number; // depth at the tip
    minLuffDeg: number;
    maxLuffDeg: number;
    minRopeM: number; // the hook stays at least this far below the boom tip
  };
  spreader: { heightM: number; headblockM: number; ropeRadiusM: number };
}

export interface EquipmentData {
  version: number;
  items: EquipmentItem[];
}

/** One ship size class (src/data/ships.json). */
export interface ShipClass {
  id: string;
  name: string;
  lengthM: number;
  beamM: number;
  draftM: number;
  capacityTeu: number;
  serviceSpeedKn: number; // on the open sea and the shipping lane
  approachSpeedKn: number; // towed by a tugboat, between the anchorage and the quay
  /** The real ship the class is modelled on, and where its numbers come from (for the team only). */
  refModel?: string;
  /** Container slots on board (shared/shipStowage.ts). All 0 for the carrier. */
  stowage: ShipStowage;
  /** Sizes of the detailed model (render/models/feederShip.ts). None: a plain stand-in is drawn. */
  model?: ShipModelSpec;
}

/** Rows across and tiers up of one part of a bay: the hold or the deck. */
export interface StowZone {
  rows: number;
  tiers: number;
}

/**
 * The container slots of a ship class (shared/shipStowage.ts): bays of
 * 40 ft from the bow, each taking one 40 ft or two 20 ft containers per
 * stack, with rows and tiers in the hold and on deck (on the hatch cover).
 */
export interface ShipStowage {
  bays40: number;
  /** Bow to the front of the first bay, along the deck. */
  firstBayFromBowM: number;
  bayGapM: number; // between two 40 ft bays (cell guides, hatch coamings)
  rowGapM: number; // between two rows (cell guides)
  hold: StowZone;
  deck: StowZone;
  /** Part of the TEU stowed on deck, for the imports on board and the exports loaded. */
  deckShare: number;
  /** A hatch opening (and its cover) is this much bigger than the hold's slots on each side. */
  hatchMarginM: number;
}

/**
 * Sizes of a detailed ship model (render/models/feederShip.ts), all in
 * meters. The model's keel is y = 0; the length, beam, and draft are the
 * class's own.
 */
export interface ShipModelSpec {
  depthM: number; // keel to the main deck at the side
  bowLengthM: number; // the hull narrows to the stem over this length
  stemRakeM: number; // the stem leans forward this much from the keel to the deck
  sternLengthM: number; // the hull narrows to the transom over this length
  transomBeamM: number; // width of the flat stern at the deck
  forecastleLengthM: number;
  forecastleHeightM: number; // raised deck at the bow, above the main deck
  bulwarkM: number; // height of the wall along the forecastle
  bootTopM: number; // the bottom color reaches this far above the waterline
  doubleBottomM: number; // hold floor above the keel
  hatchCoamingM: number; // rim of a hatch above the main deck
  hatchCoverM: number; // thickness of a hatch cover
  cellGuideM: number; // section of a cell guide (the angle bars the containers slide in)
  house: {
    aftM: number; // stern to the back of the deckhouse
    lengthM: number;
    widthM: number;
    decks: number;
    deckHeightM: number;
    bridgeWidthM: number; // the bridge with its wings, the top deck
    windowHeightM: number; // the band of bridge windows
  };
  funnel: { aftM: number; lengthM: number; widthM: number; heightM: number };
  mast: { heightM: number; radiusM: number }; // light mast on the bridge roof
  foreMast: { heightM: number; radiusM: number }; // light mast on the forecastle
}

export interface ShipsData {
  version: number;
  classes: ShipClass[];
  /** The carrier that brings big equipment (GDD 3.5.4.2). Not a class players' ships come in. */
  carrier: ShipClass;
}

// ---- Structures (built by the design mode, GDD 4.5) ----

/**
 * A rectangle on the ground. center is its middle; lengthM runs in the
 * direction of rotation (radians, 0 = east, counter-clockwise seen from
 * above), widthM 90 degrees to the left of that.
 */
export interface RectShape {
  center: Vec2;
  rotation: number;
  lengthM: number;
  widthM: number;
}

/**
 * Test object of the design mode: a flat concrete box on land, used to
 * prove the plan and approve flow (Task 10).
 */
export interface TestBoxShape extends RectShape {
  type: 'testBox';
}

/**
 * A quay (GDD 4.3): touches the coast, or the end of a trestle. Its front,
 * where ships berth, is the long side over deeper water (shared/berth.ts).
 */
export interface QuayShape extends RectShape {
  type: 'quay';
}

/** A trestle: a bridge on piles from the land out to a quay over the sea. */
export interface TrestleShape extends RectShape {
  type: 'trestle';
}

/**
 * A yard block (GDD 4.3): paved ground on land, split into a fixed slot
 * grid (shared/yard.ts). The drive lane for equipment runs along the right
 * long side (the side drawn first). use = what the block stores; it can be
 * changed later by a plan (setYardUse).
 */
export interface YardBlockShape extends RectShape {
  type: 'yardBlock';
  use: ContainerFlow;
  /**
   * true: an old yard (saves before version 31) with the 15 m drive lane
   * (rules.json yard.equipmentLaneM) and its old way of work, kept until
   * it is demolished. Missing: a yard sized in slots and rows (GDD 4.3.3).
   */
  legacyLane?: true;
  /**
   * true: a yard sized in slots and rows from a save before version 32,
   * with no empty buffer at its ends (rules.json yard.endBufferM). Kept as
   * it is until it is demolished: served by one-way roads touching any of
   * its edges, and it cannot be resized (GDD 4.3.3).
   */
  noEndBuffer?: true;
}

/**
 * A road (GDD 4.3.4). Its rectangle is the straight line (chord) from end
 * A to end B in the direction of rotation; widthM is the paved width.
 * Without bend the road is that straight line. With bend it is curved: a
 * quadratic Bezier curve from A to B pulled toward the bend point (the
 * corner point the player clicked), see shared/road.ts.
 * A one-way road may only be driven from A to B (shared/roadGraph.ts).
 */
export interface RoadShape extends RectShape {
  type: 'road';
  oneWay: boolean;
  bend?: Vec2;
  /**
   * 2: a four-lane road, two lanes each way, with a solid double line in
   * the middle (two-way only, at least rules.json road.fourLaneMinWidthM
   * wide). Missing: one lane each way, or one lane on a one-way road.
   */
  lanes?: 2;
}

/**
 * A truck pool (GDD 3.5.1): a paved lot where the terminal trucks wait
 * between jobs, parked one behind another in lanes along lengthM, all
 * facing the same way (rotation): they drive out forward. The slots come
 * from the shape (shared/truckPool.ts); only the shape is saved.
 */
export interface TruckPoolShape extends RectShape {
  type: 'truckPool';
}

/**
 * The terminal gate: where outside trucks enter and leave. Fixed size
 * (rules.json gate); trucks drive through it along lengthM, both ways.
 */
export interface GateShape extends RectShape {
  type: 'gate';
}

/** The shape of something that can be built. */
export type StructureShape =
  TestBoxShape | QuayShape | TrestleShape | YardBlockShape | RoadShape | GateShape | TruckPoolShape;

export type StructureType = StructureShape['type'];

/**
 * A built structure in the world (runtime state, saved). kind is its type;
 * name defaults to the kind label and a number per kind, "Dermaga 1" (sim/naming.ts).
 */
export type Structure = StructureShape & { id: number; kind: StructureType; name: string };

// ---- Map preset (src/data/maps/<id>.json, docs/architecture.md section 7) ----
// Made once by tools/geo/, never at game time. Coordinates are local
// meters: [x, z], x east 0..sizeM, z south -sizeM..0.

/** A point as stored in map JSON: [x, z] in meters. */
export type MapPoint = [number, number];

/** A road that is already there when the game starts (the map's access road). */
export interface MapRoad {
  points: MapPoint[];
  width: number; // meters
}

/** An anchorage: a circle of sea where ships wait (chosen by the sim, sim/sea.ts). */
export interface MapAnchorage {
  center: MapPoint;
  radius: number; // meters
}

/** A map preset file (version 2: made-up heightmap terrain, GDD 4.1). */
export interface MapPreset {
  version: number;
  id: string;
  name: string;
  sizeM: number; // side of the square play area
  center: { lat: number; lon: number }; // the point the map was cut around
  seed: number; // the coast noise the map was cut with
  /** Heights, as shared/terrain/heightmap.ts encodeHeights() writes them. */
  terrain: { size: number; heightsDm: string };
  /** From inland near the map center to the map edge: outside trucks come in on it. */
  accessRoad: { points: MapPoint[]; widthM: number };
  /**
   * Where the camera of a new game looks (since preset version 3): land by
   * the coast, with the sea and the access road in view (GDD 7.2.4).
   */
  startView: MapPoint;
  attribution: string[]; // shown on screen
}

/**
 * The map of a running game (shared/map.ts gameMapOf): the preset with its
 * terrain decoded. The sim changes the terrain (flattened build areas) and
 * sends it again when it does (Snapshot.terrain).
 */
export interface GameMap {
  id: string;
  name: string;
  sizeM: number;
  terrain: Heightmap;
  roads: MapRoad[]; // the access road
  /** Where the camera of a new game looks (MapPreset.startView); none: a test map (its middle). */
  startView?: Vec2;
  attribution: string[];
}

// ---- Tutorial example terminal (src/data/tutorial.json, GDD 7.5.7.2) ----
// The layout the tutorial's dashed example lines show in the design mode:
// the clicks of each object, in meters [x, z]. Only the UI uses it (sent
// in FullState.tutorialLayout); the sim never reads it.

/** A compass direction a yard's first side or its width runs (x east, z south). */
export type CompassDir = 'east' | 'west' | 'north' | 'south';

/** One container yard: its first click, then which way its length and its width run. */
export interface TutorialYard {
  use: ContainerFlow; // which one this is meant to be (both are drawn as import)
  start: MapPoint;
  lengthDir: CompassDir;
  widthDir: CompassDir;
}

/** One road stretch, clicked point after point (each two points one road). */
export interface TutorialRoad {
  id: string; // A, B, C, D: the tutorial names each stretch
  oneWay: boolean;
  points: MapPoint[];
}

/** The example terminal of one map. */
export interface TutorialMapLayout {
  quay: [MapPoint, MapPoint, MapPoint]; // three clicks; the sea is on the third click's side
  yards: TutorialYard[];
  gate: { center: MapPoint; angleDeg: number };
  roads: TutorialRoad[];
  pool: [MapPoint, MapPoint, MapPoint];
}

/** src/data/tutorial.json. */
export interface TutorialData {
  version: number;
  yardSlots: number; // each example yard's slots (its size comes from shared/yard.ts yardShapeSize)
  yardRows: number;
  roadWidthM: number;
  maps: Record<string, TutorialMapLayout>;
}

/** The example terminal of the map being played (FullState.tutorialLayout). */
export interface TutorialLayout extends TutorialMapLayout {
  yardSlots: number;
  yardRows: number;
  roadWidthM: number;
}
