// A small made-up terminal for tests of equipment and deliveries. Not used by the game.
//
// Map: COAST_MAP (land x 0..2000, z -2000..0) with a city road running
// north-south at x = 50. Ships come in from the map edge by the sea grid
// (sim/sea.ts), which also picks the anchorage.
// Terminal: a road from the city road to a gate, a main road from the gate
// east to a quay on the coast (front facing east), and a container yard
// south of the main road (import). exportTerminal adds an export yard north
// of the main road.
import type { PlanItem } from '../../shared/plan';
import { COAST_MAP } from '../../shared/testing/coastMap';
import type {
  GateShape,
  GameMap,
  QuayShape,
  RoadShape,
  Ship,
  StructureShape,
  Unit,
  UnitPost,
  Vec2,
  WeatherState,
  YardBlockShape,
} from '../../shared/types';
import rules from '../../data/rules.json';
import { applyPlan } from '../build';
import { stepWorld } from '../clock';
import { loadImports } from '../cargo';
import { newUnitName } from '../naming';
import { spawnShip } from '../systems/ships';
import { addTug, dispatchTug } from '../systems/tugs';
import { createWorld, type World } from '../world';

export const TERMINAL_MAP: GameMap = {
  ...COAST_MAP,
  roads: [
    {
      points: [
        [50, -1900],
        [50, -100],
      ],
      width: 10,
    },
  ],
};

export function road(ax: number, az: number, bx: number, bz: number): RoadShape {
  return {
    type: 'road',
    center: { x: (ax + bx) / 2, z: (az + bz) / 2 },
    rotation: Math.atan2(az - bz, bx - ax),
    lengthM: Math.hypot(bx - ax, bz - az),
    widthM: 10,
    oneWay: false,
  };
}

export const GATE: GateShape = {
  type: 'gate',
  center: { x: 200, z: -1000 },
  rotation: 0,
  ...rules.gate,
};

/**
 * On the east coast, running north-south; its front faces east. 300 m
 * long, 60 m wide (the narrowest quay, room for all its lanes, GDD 4.3);
 * its land side at x = 1985, where the main road ends.
 */
export const QUAY: QuayShape = {
  type: 'quay',
  center: { x: 2015, z: -1000 },
  rotation: Math.PI / 2,
  lengthM: 300,
  widthM: 60,
};

/** South of the main road, touching it. */
export const YARD: YardBlockShape = {
  type: 'yardBlock',
  center: { x: 1000, z: -1025 },
  rotation: 0,
  lengthM: 200,
  widthM: 40,
  use: 'import',
};

/** North of the main road, touching it, east of the import yard. */
export const EXPORT_YARD: YardBlockShape = {
  type: 'yardBlock',
  center: { x: 1400, z: -975 },
  rotation: 0,
  lengthM: 200,
  widthM: 40,
  use: 'export',
};

let key = 0;

/** Builds shapes through a plan, like the design mode. Returns their ids. */
export function build(w: World, ...shapes: StructureShape[]): number[] {
  const first = w.nextId;
  const items: PlanItem[] = shapes.map((shape) => ({ key: ++key, action: 'build', shape }));
  const result = applyPlan(w, { items });
  if (!result.ok) throw new Error(result.reason);
  return shapes.map((_, i) => first + i);
}

/**
 * An empty world on TERMINAL_MAP with plenty of money. Career, so the money
 * moves (in Sandbox it never changes) and tests can check what was paid.
 */
export function seaWorld(): World {
  const w = createWorld({ mapId: 'terminal-test', mode: 'career', seed: 7 });
  w.map = TERMINAL_MAP;
  w.money = 1e12;
  return w;
}

export interface Terminal {
  w: World;
  gateId: number;
  quayId: number;
  yardId: number;
}

/** The whole terminal, every place reached by road (no path warnings). */
export function terminal(): Terminal {
  const w = seaWorld();
  const [gateId, , , quayId, yardId] = build(
    w,
    GATE,
    road(40, -1000, 185, -1000),
    road(215, -1000, 1985, -1000),
    QUAY,
    YARD,
  );
  if (w.pathWarnings.length > 0)
    throw new Error(`path warnings: ${JSON.stringify(w.pathWarnings)}`);
  return { w, gateId: gateId!, quayId: quayId!, yardId: yardId! };
}

/** Steps until done() (at most limit steps). Returns the steps run. */
export function runUntil(w: World, done: () => boolean, limit = 200_000): number {
  let n = 0;
  while (!done() && n < limit) {
    stepWorld(w);
    n++;
  }
  if (!done()) throw new Error(`not done after ${limit} steps`);
  return n;
}

/** Steps until gameTime reaches t. */
export function runTo(w: World, t: number): void {
  while (w.gameTime < t) stepWorld(w);
}

/** A unit that has arrived and is posted (or not), idle where it stands. */
export function addUnit(w: World, equipmentId: string, pos: Vec2, post?: UnitPost): Unit {
  const u: Unit = {
    id: w.nextId++,
    equipmentId,
    ...newUnitName(w, equipmentId),
    state: 'idle',
    pos: { ...pos },
    heading: 0,
    condition: 1,
    hoursUsed: 0,
    boughtAt: 0,
  };
  if (post) u.post = post;
  w.units.push(u);
  return u;
}

/**
 * The terminal with equipment at work: an HMC on the quay, a reach
 * stacker in the yard, and `trucks` terminal trucks in the pool (at the gate).
 */
export function equippedTerminal(
  trucks = 1,
): Terminal & { hmc: Unit; stacker: Unit; trucks: Unit[] } {
  const t = terminal();
  const hmc = addUnit(t.w, 'hmc-lhm-420', QUAY.center, { at: 'quay', quayId: t.quayId });
  hmc.heading = QUAY.rotation;
  const stacker = addUnit(t.w, 'reach-stacker-45', YARD.center, { at: 'yard', blockId: t.yardId });
  const list = Array.from({ length: trucks }, () =>
    addUnit(t.w, 'terminal-truck', GATE.center, { at: 'pool' }),
  );
  return { ...t, hmc, stacker, trucks: list };
}

/** equippedTerminal plus the export yard, with its own reach stacker. */
export function exportTerminal(
  trucks = 2,
): ReturnType<typeof equippedTerminal> & { exportYardId: number; exportStacker: Unit } {
  const t = equippedTerminal(trucks);
  const [exportYardId] = build(t.w, EXPORT_YARD);
  if (t.w.pathWarnings.length > 0) {
    throw new Error(`path warnings: ${JSON.stringify(t.w.pathWarnings)}`);
  }
  const exportStacker = addUnit(t.w, 'reach-stacker-45', EXPORT_YARD.center, {
    at: 'yard',
    blockId: exportYardId!,
  });
  return { ...t, exportYardId: exportYardId!, exportStacker };
}

/** A feeder sailing in to the anchorage (not fetched yet), with teu TEU of import containers. */
export function incomingShip(w: World, teu: number): Ship {
  const ship = spawnShip(w, {
    classId: 'feeder-1000',
    lineId: 'lembayung',
    name: 'MV Uji',
    contractId: 0,
  });
  if (typeof ship === 'string') throw new Error(ship);
  loadImports(w, ship, teu);
  return ship;
}

/** Sends a (new, free) tugboat to a ship once it is at anchor, and steps until it is berthed. */
export function fetchShip(w: World, ship: Ship): void {
  const tug = addTug(w);
  if (typeof tug === 'string') throw new Error(tug);
  runUntil(w, () => ship.state === 'anchored');
  const sent = dispatchTug(w, ship.id);
  if (!sent.ok) throw new Error(sent.reason);
  runUntil(w, () => ship.state === 'berthed');
}

/**
 * A feeder with teu TEU of import containers, fetched by a tugboat and
 * berthed at the terminal's quay. Returns the ship once it is berthed.
 */
export function berthedShip(w: World, teu: number): Ship {
  const ship = incomingShip(w, teu);
  fetchShip(w, ship);
  return ship;
}

/**
 * Sets the weather from now for `hours` game hours (wind in m/s), then a
 * clear spell of a day. No warning is pending.
 */
export function setWeather(w: World, state: WeatherState, windMs: number, hours: number): void {
  w.weather = {
    state,
    windMs,
    since: w.gameTime,
    until: w.gameTime + Math.round(hours * 3600),
    next: { state: 'calm', windMs: 3, durationS: 24 * 3600 },
    warned: true,
  };
}
