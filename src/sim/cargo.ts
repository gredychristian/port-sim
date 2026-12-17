// Import containers on board a ship (GDD 3.3 and 3.7, Task 18), and
// export containers booked on it (Task 19).
//
// A ship coming in brings import containers. Until contracts set the
// numbers (Task 21), a dev ship gets rules.json imports.debugShipTeu TEU.
// The sizes follow rules.json containerMix: teuShare40ft of the TEU in
// 40 ft containers, the rest in 20 ft.
//
// On board they stand in the ship's grid (ships.json bays, rows, tiers):
// bays of 20 ft from the bow, a 40 ft container on two bays from an even
// one, like a yard slot. Each stack (bay pair and row) holds one size, and
// the stacks fill tier by tier, so no container floats. The sizes,
// weights, and codes are random through w.rng, so the same seed gives the
// same ship.
//
// Export containers (Task 19): a ship is booked with about teu TEU of them
// (rules.json exports.debugShipTeu for a dev ship, until contracts set the
// numbers in Task 21), sizes, weights, and codes picked the same way. Each
// waits at its shipper (loc outside) with a receive job: its truck comes in
// through the gate at a random time in a window before the ship comes
// (systems/gate.ts). Once in the yard, a load job takes it on board.
//
// Stowage plan for loading (simple and automatic, GDD 3.7.2): a container
// goes on the lowest stack on board that takes its size (one size per
// stack, as above; containers on their way there count), so none floats
// and the ship fills tier by tier.
//
// Also here: moving containers (the change goes to the main thread), and
// the discharge jobs of a ship that just berthed.
import { SECONDS_PER_HOUR } from '../shared/time';
import { CONTAINER_LENGTH_M, YARD_GAP_M } from '../shared/geometry';
import type {
  Container,
  ContainerFlow,
  ContainerLoc,
  ContainerSize,
  NumberRange,
  RulesData,
  Ship,
  ShipClass,
  ShipStack,
  ShippingLinesData,
} from '../shared/types';
import linesJson from '../data/shipping-lines.json';
import rulesJson from '../data/rules.json';
import { containerCode } from './containerCode';
import { shipClassOf } from './systems/ships';
import type { World } from './world';

const rules: RulesData = rulesJson;
const lines: ShippingLinesData = linesJson;

/** Bay pitch on board, meters: one 20 ft container and a gap. */
export const SHIP_BAY_PITCH_M = CONTAINER_LENGTH_M[20] + YARD_GAP_M;

/**
 * Where a container sits along the ship, meters from the ship's middle
 * toward the bow. The bays are centered on the middle; bay 0 is at the bow.
 */
export function shipBayAlongM(cls: ShipClass, bay: number, size: ContainerSize): number {
  const span = size === 40 ? 2 : 1;
  return (cls.bays * SHIP_BAY_PITCH_M) / 2 - (bay + span / 2) * SHIP_BAY_PITCH_M;
}

/** Moves a container (in the sim) and tells the main thread. */
export function moveContainer(w: World, c: Container, loc: ContainerLoc): void {
  c.loc = loc;
  w.containerChanges.push({ type: 'move', id: c.id, loc: { ...loc } });
}

/** A container has left the terminal: it is removed from the game. */
export function removeContainer(w: World, c: Container): void {
  w.containers.delete(c.id);
  w.containerChanges.push({ type: 'remove', id: c.id });
}

/**
 * A ship has berthed: each import container on board becomes a discharge
 * job in the job queue (systems/jobs.ts), in id order.
 */
export function queueDischarge(w: World, ship: Ship): void {
  const queued = new Set(w.jobs.map((j) => j.containerId));
  for (const c of w.containers.values()) {
    if (c.loc.at !== 'ship' || c.loc.shipId !== ship.id || queued.has(c.id)) continue;
    w.jobs.push({
      id: w.nextId++,
      kind: 'discharge',
      containerId: c.id,
      stage: 'quay',
      shipId: ship.id,
    });
  }
}

/**
 * Ships with containers still to come off (on board, or in a crane's
 * hands), or export containers still to go on board (at their shipper, on
 * their way in, in the yard, or on their way to the ship). A ship leaves
 * only when it has none (systems/tugs.ts).
 */
export function shipsAtWork(w: World): Set<number> {
  const out = new Set<number>();
  for (const j of w.jobs) {
    if (j.shipId === undefined) continue;
    const busy =
      (j.kind === 'discharge' && j.stage === 'quay') ||
      j.kind === 'load' ||
      (j.kind === 'receive' && j.stage !== 'out'); // out: the empty truck drives off
    if (busy) out.add(j.shipId);
  }
  return out;
}

/** A random number in a range, rounded to tenths. */
function inRange(w: World, r: NumberRange): number {
  return Math.round((r.min + w.rng.next() * (r.max - r.min)) * 10) / 10;
}

/** One stack on board while stowing: its size (0 = empty yet) and the height of each bay. */
interface StowStack {
  pair: number; // bay pair from the bow
  row: number;
  size: 0 | ContainerSize;
  heights: [number, number]; // bay 2 x pair and the next one; a 40 ft stack uses the first
}

/**
 * Container sizes for about teu TEU (random through w.rng): a 40 ft
 * container is 2 TEU, so with a TEU share s in 40 ft, a container is
 * 40 ft with chance s / (2 - s).
 */
function pickSizes(w: World, teu: number): ContainerSize[] {
  const share = rules.containerMix.teuShare40ft;
  const p40 = share / (2 - share);
  const sizes: ContainerSize[] = [];
  let left = teu;
  while (left > 0) {
    const size: ContainerSize = left >= 2 && w.rng.next() < p40 ? 40 : 20;
    sizes.push(size);
    left -= size / 20;
  }
  return sizes;
}

/**
 * A new container of the ship's line (code, high cube, and weight random
 * through w.rng). It joins w.containers and is sent to the main thread as added.
 */
function newContainer(
  w: World,
  ship: Ship,
  size: ContainerSize,
  flow: ContainerFlow,
  loc: ContainerLoc,
): Container {
  const owner = lines.lines.find((l) => l.id === ship.lineId)?.kodePrefix ?? 'XXX';
  const c: Container = {
    id: w.nextId++,
    code: containerCode(`${owner}U`, w.rng.int(0, 1_000_000)),
    size,
    highCube: w.rng.next() < rules.imports.highCubeShare,
    weightT: inRange(w, size === 40 ? rules.imports.weight40T : rules.imports.weight20T),
    flow,
    lineId: ship.lineId,
    contractId: ship.contractId,
    loc,
  };
  w.containers.set(c.id, c);
  w.containerChanges.push({ type: 'add', container: { ...c, loc: { ...c.loc } } });
  return c;
}

/**
 * Puts about teu TEU of import containers on board a ship (as many as fit
 * in its grid), and returns them. They join w.containers and are sent to
 * the main thread as added.
 */
export function loadImports(w: World, ship: Ship, teu: number): Container[] {
  const cls = shipClassOf(ship.classId);
  if (!cls || cls.bays < 2 || cls.rows < 1) return [];
  const tiers = cls.tiersBelow + cls.tiersAbove;
  const sizes = pickSizes(w, teu);
  // Stow them tier by tier, spread along the ship: each container goes on
  // the lowest stack that takes its size (a 20 ft stack is two columns,
  // one per bay), the rows nearest the bow first on a tie. So the cranes
  // find work all along the ship.
  const pairs = Math.floor(cls.bays / 2);
  const stacks: StowStack[] = Array.from({ length: pairs * cls.rows }, (_, i) => ({
    pair: i % pairs,
    row: Math.floor(i / pairs),
    size: 0,
    heights: [0, 0],
  }));
  const out: Container[] = [];
  for (const size of sizes) {
    let best: { stack: StowStack; half: 0 | 1; h: number } | null = null;
    for (const stack of stacks) {
      if (stack.size !== 0 && stack.size !== size) continue;
      const half = size === 40 || stack.heights[0] <= stack.heights[1] ? 0 : 1;
      const h = stack.heights[half];
      if (h < tiers && (!best || h < best.h)) best = { stack, half, h };
    }
    if (!best) break; // the ship is full
    const { stack, half, h } = best;
    stack.size = size;
    stack.heights[half] = h + 1;
    const bay = stack.pair * 2 + half;
    out.push(
      newContainer(w, ship, size, 'import', {
        at: 'ship',
        shipId: ship.id,
        bay,
        row: stack.row,
        tier: h + 1,
      }),
    );
  }
  return out;
}

/**
 * Books about teu TEU of export containers on a ship, and returns them.
 * They wait at their shippers (loc outside); each gets a receive job whose
 * truck sets off at a random game time in [fromS, untilS] (systems/gate.ts).
 */
export function bookExports(
  w: World,
  ship: Ship,
  teu: number,
  fromS: number,
  untilS: number,
): Container[] {
  const out: Container[] = [];
  for (const size of pickSizes(w, teu)) {
    const c = newContainer(w, ship, size, 'export', { at: 'outside' });
    w.jobs.push({
      id: w.nextId++,
      kind: 'receive',
      containerId: c.id,
      stage: 'waiting',
      shipId: ship.id,
      startAt: Math.round(fromS + w.rng.next() * (untilS - fromS)),
    });
    out.push(c);
  }
  return out;
}

/** Game seconds of a window in hours from now (a dev ship's exports: rules.json exports.debugArriveH). */
export function windowFromNow(w: World, r: NumberRange): [number, number] {
  return [w.gameTime + r.min * SECONDS_PER_HOUR, w.gameTime + r.max * SECONDS_PER_HOUR];
}

// ---- Stowage plan for loading ----

/** One place on board where a container of a size may go now, and the height of its column. */
export interface StowSpot extends ShipStack {
  height: number; // containers in that column now, those on their way included
}

/**
 * Where on board a container of this size may go now: on each stack (bay
 * pair and row) that holds this size or nothing, the lower of its columns
 * (a 40 ft container: the stack's first bay), if below the top tier.
 * Containers on board and those on their way (load jobs with toShip) count.
 */
export function stowSpots(w: World, ship: Ship, size: ContainerSize): StowSpot[] {
  const cls = shipClassOf(ship.classId);
  if (!cls || cls.bays < 2 || cls.rows < 1) return [];
  const tiers = cls.tiersBelow + cls.tiersAbove;
  const pairs = Math.floor(cls.bays / 2);
  // Per stack: its size, and the height of each of its two bays.
  const sizes = new Map<number, ContainerSize>();
  const heights = new Map<number, [number, number]>();
  const add = (bay: number, row: number, s: ContainerSize) => {
    const k = Math.floor(bay / 2) * 1000 + row;
    sizes.set(k, s);
    const h = heights.get(k) ?? [0, 0];
    h[bay % 2 === 0 ? 0 : 1] += 1;
    heights.set(k, h);
  };
  for (const c of w.containers.values()) {
    if (c.loc.at === 'ship' && c.loc.shipId === ship.id) add(c.loc.bay, c.loc.row, c.size);
  }
  for (const j of w.jobs) {
    if (j.kind !== 'load' || j.shipId !== ship.id || !j.toShip) continue;
    const c = w.containers.get(j.containerId);
    if (c && c.loc.at !== 'ship') add(j.toShip.bay, j.toShip.row, c.size);
  }
  const out: StowSpot[] = [];
  for (let row = 0; row < cls.rows; row++) {
    for (let pair = 0; pair < pairs; pair++) {
      const k = pair * 1000 + row;
      const s = sizes.get(k);
      if (s !== undefined && s !== size) continue;
      const [h0, h1] = heights.get(k) ?? [0, 0];
      const half = size === 40 || h0 <= h1 ? 0 : 1;
      const h = half === 0 ? h0 : h1;
      if (h < tiers) out.push({ bay: pair * 2 + half, row, height: h });
    }
  }
  return out;
}
