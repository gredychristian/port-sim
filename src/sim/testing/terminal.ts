// A small made-up terminal for tests of equipment and deliveries. Not used by the game.
//
// Map: COAST_MAP (land x 0..2000, z -2000..0) with a city road running
// north-south at x = 50. Ships come in from the map edge by the sea grid
// (sim/sea.ts), which also picks the anchorage.
// Terminal: a road from the city road to a gate, a main road from the gate
// east to a quay on the coast (front facing east), and a container yard
// beside the main road (import). exportTerminal adds an export yard on the
// other side. A container yard is served only by one-way roads (GDD
// 4.3.3): each yard gets a one-way loop off the main road (yardLoop), in
// at its west end, along its far side, out at its east end. Both yards are
// 15 slots x 6 rows + 1 truck lane (fit for an RTG 6+1), their truck lane
// facing the main road with the reach stackers' free strip between.
import { angleToDir } from '../../shared/geometry';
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
import { yardShapeSize } from '../../shared/yard';
import { applyPlan, yardBlocksOf } from '../build';
import { rebuildRoadGraph } from '../nav/roadGraph';
import { stepWorld } from '../clock';
import { loadImports } from '../cargo';
import { newUnitName } from '../naming';
import { spawnShip } from '../systems/ships';
import { addTug } from '../systems/tugs';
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

/** A one-way road, driven only from (ax, az) to (bx, bz). */
export function oneWayRoad(ax: number, az: number, bx: number, bz: number): RoadShape {
  return { ...road(ax, az, bx, bz), oneWay: true };
}

/**
 * The one-way loop that serves a yard block (any rotation) beside a road
 * whose middle line lies `roadAcrossM` from the block's middle, across it
 * (+ = to the left of its length direction). Trucks come in at the block's
 * start (-1 end) and go out at the other (GDD 4.3.3).
 *
 * Without reachM: off the road across the start (touching that short
 * side), along the block's far side, and back across the other end onto
 * the road. Trucks waiting to come in stand on the road beside the block.
 *
 * With reachM (at least lengthM / 2 + 15): off the road reachM past the
 * start, to the far side, along it to the start, across that end toward
 * the road; out across the other end (from the road toward the far side),
 * along the far side, and back onto the road reachM past that end. Trucks
 * waiting to come in stand on the loop, so a busy terminal does not lock
 * the road where the trucks that come out join it.
 */
export function oneWayLoop(
  block: YardBlockShape,
  roadAcrossM: number,
  reachM?: number,
): RoadShape[] {
  const d = angleToDir(block.rotation);
  const n = { x: d.z, z: -d.x }; // across, to the left of d seen from above
  const far = -Math.sign(roadAcrossM) * (block.widthM / 2 + 5); // a 10 m road along the far side
  const half = block.lengthM / 2 + 5; // 10 m roads whose edges touch the block's ends
  const p = (along: number, across: number) => ({
    x: block.center.x + d.x * along + n.x * across,
    z: block.center.z + d.z * along + n.z * across,
  });
  const leg = (a: { x: number; z: number }, b: { x: number; z: number }) =>
    oneWayRoad(a.x, a.z, b.x, b.z);
  if (reachM === undefined) {
    return [
      leg(p(-half, roadAcrossM), p(-half, far)), // in, across the start
      leg(p(-half, far), p(half, far)),
      leg(p(half, far), p(half, roadAcrossM)), // out, across the end
    ];
  }
  return [
    leg(p(-reachM, roadAcrossM), p(-reachM, far)),
    leg(p(-reachM, far), p(-half, far)),
    leg(p(-half, far), p(-half, roadAcrossM)), // in, across the start
    leg(p(half, roadAcrossM), p(half, far)), // out, across the end
    leg(p(half, far), p(reachM, far)),
    leg(p(reachM, far), p(reachM, roadAcrossM)),
  ];
}

/** The one-way loop of a yard block (rotation 0 or pi) beside the main road at z = mainZ (oneWayLoop). */
export function yardLoop(block: YardBlockShape, mainZ: number, reachM?: number): RoadShape[] {
  const n = { x: 0, z: -angleToDir(block.rotation).x };
  return oneWayLoop(block, (mainZ - block.center.z) * n.z, reachM);
}

/** The main road's middle line (z). */
export const MAIN_ROAD_Z = -1000;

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

/** The test yards' size: 15 slots x 6 rows + 1 truck lane. */
export const YARD_SIZE = yardShapeSize(15, 6, rules.yard);

/** The reach stackers' free strip between a yard's truck lane edge and the main road's edge. */
const APRON_GAP_M = rules.yard.reachStackerApronM;

/** North of the main road (rotation 0: its truck lane on its south side, facing the road). */
export const YARD: YardBlockShape = {
  type: 'yardBlock',
  center: { x: 1000, z: MAIN_ROAD_Z - 5 - APRON_GAP_M - YARD_SIZE.widthM / 2 },
  rotation: 0,
  ...YARD_SIZE,
  use: 'import',
};

/** South of the main road, east of the import yard (turned round: its truck lane faces the road). */
export const EXPORT_YARD: YardBlockShape = {
  type: 'yardBlock',
  center: { x: 1400, z: MAIN_ROAD_Z + 5 + APRON_GAP_M + YARD_SIZE.widthM / 2 },
  rotation: Math.PI,
  ...YARD_SIZE,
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
    ...yardLoop(YARD, MAIN_ROAD_Z),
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
 * Posts an HMC (idle, in the middle of the quay) to every quay that has
 * none yet: a ship is fetched only to a quay with an HMC (GDD 3.4.5.1).
 */
export function staffQuays(w: World): void {
  for (const s of w.structures) {
    if (s.type !== 'quay' || w.units.some((u) => u.post?.at === 'quay' && u.post.quayId === s.id)) {
      continue;
    }
    addUnit(w, 'hmc-lhm-420', s.center, { at: 'quay', quayId: s.id });
  }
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
  const [exportYardId] = build(t.w, EXPORT_YARD, ...yardLoop(EXPORT_YARD, MAIN_ROAD_Z));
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

/**
 * Adds a (new, free) tugboat, which fetches the ship by itself once it is
 * at anchor (GDD 3.4.3), and steps until the ship is berthed.
 */
export function fetchShip(w: World, ship: Ship): void {
  const tug = addTug(w);
  if (typeof tug === 'string') throw new Error(tug);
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

/**
 * Turns a built yard into an old one (as a save from before version 31
 * loads: YardBlockShape.legacyLane, the 15 m drive lane): its grid, its
 * service points, and the way trucks come to it change with it.
 */
export function makeLegacyYard(w: World, yardId: number): void {
  const s = w.structures.find((x) => x.id === yardId);
  if (s?.type !== 'yardBlock') throw new Error(`no yard ${yardId}`);
  s.legacyLane = true;
  w.yardBlocks = yardBlocksOf(w.structures);
  rebuildRoadGraph(w);
}
