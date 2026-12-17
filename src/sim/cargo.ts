// Import containers on board a ship (GDD 3.3 and 3.7, Task 18).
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
// Also here: moving containers (the change goes to the main thread), and
// the discharge jobs of a ship that just berthed.
import { CONTAINER_LENGTH_M, YARD_GAP_M } from '../shared/geometry';
import type {
  Container,
  ContainerLoc,
  ContainerSize,
  NumberRange,
  RulesData,
  Ship,
  ShipClass,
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
 * hands). A ship leaves only when it has none (systems/tugs.ts).
 */
export function shipsAtWork(w: World): Set<number> {
  const out = new Set<number>();
  for (const j of w.jobs) {
    if (j.kind === 'discharge' && j.stage === 'quay' && j.shipId !== undefined) out.add(j.shipId);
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
 * Puts about teu TEU of import containers on board a ship (as many as fit
 * in its grid), and returns them. They join w.containers and are sent to
 * the main thread as added.
 */
export function loadImports(w: World, ship: Ship, teu: number): Container[] {
  const cls = shipClassOf(ship.classId);
  if (!cls || cls.bays < 2 || cls.rows < 1) return [];
  const tiers = cls.tiersBelow + cls.tiersAbove;
  // Pick the sizes first: a 40 ft container is 2 TEU, so with a TEU share s
  // in 40 ft, a container is 40 ft with chance s / (2 - s).
  const share = rules.containerMix.teuShare40ft;
  const p40 = share / (2 - share);
  const sizes: ContainerSize[] = [];
  let left = teu;
  while (left > 0) {
    const size: ContainerSize = left >= 2 && w.rng.next() < p40 ? 40 : 20;
    sizes.push(size);
    left -= size / 20;
  }
  // Stow them tier by tier, spread along the ship: each container goes on
  // the lowest stack that takes its size (a 20 ft stack is two columns,
  // one per bay), the rows nearest the bow first on a tie. So the cranes
  // find work all along the ship.
  const owner = lines.lines.find((l) => l.id === ship.lineId)?.kodePrefix ?? 'XXX';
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
    const c: Container = {
      id: w.nextId++,
      code: containerCode(`${owner}U`, w.rng.int(0, 1_000_000)),
      size,
      highCube: w.rng.next() < rules.imports.highCubeShare,
      weightT: inRange(w, size === 40 ? rules.imports.weight40T : rules.imports.weight20T),
      flow: 'import',
      lineId: ship.lineId,
      contractId: ship.contractId,
      loc: { at: 'ship', shipId: ship.id, bay: stack.pair * 2 + half, row: stack.row, tier: h + 1 },
    };
    w.containers.set(c.id, c);
    w.containerChanges.push({ type: 'add', container: { ...c, loc: { ...c.loc } } });
    out.push(c);
  }
  return out;
}
