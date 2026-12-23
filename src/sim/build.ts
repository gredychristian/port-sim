// Building from the design mode (GDD 4.5, docs/architecture.md section 4).
//
// The UI sends the whole plan in one applyPlan command. The sim checks it
// again with the same pure functions the UI used for its preview
// (shared/plan.ts), then applies all of it or none of it: money is taken,
// demolished structures go, new structures appear with ids from
// world.nextId. Rejected = nothing changes, and the answer lists the
// problem of each plan object.
//
// A resize gives a built quay or container yard a new rectangle (same id,
// a new object: structures are never changed in place). Only what is not
// in use may be resized: no ship holding a berth on the quay, no equipment
// posted there, no containers in the yard or on their way to it. Its
// YardBlock is made again for the new slot grid (it is empty).
//
// Yard structures also have a YardBlock in world.yardBlocks (same id),
// which the yard systems work with. It is kept in step here, and rebuilt
// from the structures after load (yardBlocksOf).
//
// After an applied plan the road graph is rebuilt when road pieces
// (roads, gates, trestles) came or went, and the path warnings are found
// again (nav/roadGraph.ts), and so are the quays ships cannot reach
// (sim/sea.ts).
//
// The ground under what was built or resized is flattened to GROUND_M
// (GDD 4.1, flattenFootprints): the map gets a new terrain object (shared/
// berth.ts and sim/sea.ts cache by it), the next snapshot carries it, and
// a terrainChanged event names the box that changed.
import { shapePolygon, checkPlan, resizedShape, type Plan } from '../shared/plan';
import type { CommandResult } from '../shared/protocol';
import {
  cellSizeM,
  cloneHeightmap,
  flattenPolygon,
  GROUND_M,
  unionRect,
  type Heightmap,
  type Rect,
} from '../shared/terrain/heightmap';
import type {
  BuildRules,
  RulesData,
  Structure,
  StructureShape,
  YardBlock,
  YardBlockShape,
} from '../shared/types';
import { yardBlockOf } from '../shared/yard';
import rulesJson from '../data/rules.json';
import { afterStructuresChanged, isRoadPiece } from './nav/roadGraph';
import { defaultName } from './naming';
import { updateSeaWarnings } from './sea';
import { PRICES } from './prices';
import { QUAY_LANES, TRUCK_LENGTH_M } from './quays';
import { pay, spendable } from './systems/economy';
import type { World } from './world';

const rules: RulesData = rulesJson;

/** What plans are checked against: rules.json and the build prices (prices.json). Also sent to the UI. */
export const BUILD_RULES: BuildRules = {
  buildCost: PRICES.buildCost,
  build: rules.build,
  berth: rules.berth,
  yard: rules.yard,
  road: rules.road,
  gate: rules.gate,
  truckPool: rules.truckPool,
  quayMinWidthM: QUAY_LANES.minWidthM, // whole meters, as the quay is drawn
  truckLengthM: TRUCK_LENGTH_M,
};

export function applyPlan(w: World, plan: Plan): CommandResult {
  const check = checkPlan(plan, {
    money: spendable(w),
    structures: w.structures,
    map: w.map,
    rules: BUILD_RULES,
  });
  // Only the sim knows the ships, the equipment, and the containers: a quay
  // a ship is towed to, lies at, or is taken out from stays (GDD 3.4.5), and
  // so does a quay or container yard equipment is posted to, and a container
  // yard with containers in it (or on their way there).
  for (const item of plan.items) {
    if (item.action !== 'demolish' && item.action !== 'resize') continue;
    const id = item.structureId;
    if (w.ships.some((s) => s.berthId === id)) {
      check.issues.push({
        key: item.key,
        reason: 'Dermaga ini sedang dipakai kapal. Tunggu sampai kapal pergi.',
      });
    } else if (
      w.units.some(
        (u) =>
          (u.post?.at === 'quay' && u.post.quayId === id) ||
          (u.post?.at === 'yard' && u.post.blockId === id),
      )
    ) {
      check.issues.push({
        key: item.key,
        reason: 'Ada alat yang ditugaskan di sini. Tugaskan alat itu ke tempat lain dulu.',
      });
    } else if (yardInUse(w, id)) {
      check.issues.push({
        key: item.key,
        reason: 'Container yard ini masih berisi container. Tunggu sampai semuanya diambil.',
      });
    }
  }
  if (check.issues.length > 0) {
    const n = check.issues.length;
    return {
      ok: false,
      reason: n === 1 ? check.issues[0]!.reason : `Rencana ditolak: ada ${n} masalah.`,
      issues: check.issues,
    };
  }

  pay(w, 'build', check.cost);
  const demolish = new Set<number>();
  for (const item of plan.items) {
    if (item.action === 'demolish') demolish.add(item.structureId);
  }
  // A resized quay or yard gets new service points on the roads it touches.
  const roadsChanged =
    w.structures.some((s) => demolish.has(s.id) && isRoadPiece(s)) ||
    plan.items.some((i) => (i.action === 'build' && isRoadPiece(i.shape)) || i.action === 'resize');
  w.structures = w.structures.filter((s) => !demolish.has(s.id));
  w.yardBlocks = w.yardBlocks.filter((b) => !demolish.has(b.id));
  for (const item of plan.items) {
    if (item.action !== 'setYardUse') continue;
    // Structures are never changed in place (shared/berth.ts caches by object).
    w.structures = w.structures.map((s) =>
      s.id === item.structureId && s.type === 'yardBlock' ? { ...s, use: item.use } : s,
    );
    const block = w.yardBlocks.find((b) => b.id === item.structureId);
    if (block) block.use = item.use;
  }
  const placed: StructureShape[] = [];
  for (const item of plan.items) {
    if (item.action !== 'resize') continue;
    const old = w.structures.find((s) => s.id === item.structureId);
    if (!old) continue; // checked above
    const structure = toStructure(old.id, old.name, resizedShape(old, item.rect));
    placed.push(structure);
    w.structures = w.structures.map((s) => (s.id === old.id ? structure : s));
    if (structure.type === 'yardBlock') {
      w.yardBlocks = w.yardBlocks.map((b) =>
        b.id === old.id ? yardBlockOfStructure(structure) : b,
      );
    }
  }
  for (const item of plan.items) {
    if (item.action !== 'build') continue;
    const structure = toStructure(
      w.nextId++,
      defaultName(w.nameCounters, item.shape.type),
      item.shape,
    );
    placed.push(structure);
    w.structures.push(structure);
    if (structure.type === 'yardBlock') w.yardBlocks.push(yardBlockOfStructure(structure));
  }
  flattenBuilt(w, placed);
  w.structuresChanged = true;
  afterStructuresChanged(w, roadsChanged);
  updateSeaWarnings(w, { events: true });
  return { ok: true };
}

/** Structures that stand on the ground (raised to it); quays and trestles stand on piles. */
const ON_GROUND: ReadonlySet<StructureShape['type']> = new Set([
  'testBox',
  'yardBlock',
  'road',
  'gate',
  'truckPool',
]);

/**
 * Flattens the ground under these shapes to GROUND_M (GDD 4.1). Under
 * every shape, and within one terrain cell around it, ground higher than
 * that is lowered, so nothing pokes through; under the shapes that stand
 * on the ground, lower ground is raised to it too. Lowering never turns
 * land into sea, and quays and trestles never raise the sea floor, so the
 * coast stays where it was. Returns the box that changed, or null.
 */
export function flattenFootprints(
  terrain: Heightmap,
  shapes: readonly StructureShape[],
): Rect | null {
  let area: Rect | null = null;
  for (const shape of shapes) {
    const changed = flattenPolygon(terrain, shapePolygon(shape), GROUND_M, {
      raise: ON_GROUND.has(shape.type),
      marginM: cellSizeM(terrain),
    });
    area = unionRect(area, changed);
  }
  return area;
}

/** Flattens under what was just built or resized; a new terrain object when something changed. */
function flattenBuilt(w: World, shapes: readonly StructureShape[]): void {
  if (!w.map || shapes.length === 0) return;
  const terrain = cloneHeightmap(w.map.terrain);
  const area = flattenFootprints(terrain, shapes);
  if (!area) return;
  w.map = { ...w.map, terrain };
  w.terrainChanged = true;
  w.events.push({ type: 'terrainChanged', area });
}

/** The YardBlocks of the built yard structures, in build order (for a loaded world). */
/** True when containers stand in a yard block, or jobs bring them there. */
function yardInUse(w: World, blockId: number): boolean {
  for (const c of w.containers.values()) {
    if (c.loc.at === 'yard' && c.loc.blockId === blockId) return true;
  }
  return w.jobs.some((j) => j.to?.blockId === blockId || j.rehandleTo?.blockId === blockId);
}

export function yardBlocksOf(structures: readonly Structure[]): YardBlock[] {
  return structures.flatMap((s) => (s.type === 'yardBlock' ? [yardBlockOfStructure(s)] : []));
}

function yardBlockOfStructure(s: Structure & { type: 'yardBlock' }): YardBlock {
  return yardBlockOf(s.id, s, rules.yard, rules.containerMix.teuShare40ft);
}

/**
 * Copies only the known fields of a shape, so extra fields sent by the UI
 * never end up in the world or the save file.
 */
function toStructure(id: number, name: string, shape: StructureShape): Structure {
  const rect = {
    center: { x: shape.center.x, z: shape.center.z },
    rotation: shape.rotation,
    lengthM: shape.lengthM,
    widthM: shape.widthM,
  };
  switch (shape.type) {
    case 'yardBlock': {
      const yard: Structure & YardBlockShape = {
        id,
        type: shape.type,
        kind: shape.type,
        name,
        ...rect,
        use: shape.use,
      };
      if (shape.legacyLane) yard.legacyLane = true;
      if (shape.noEndBuffer) yard.noEndBuffer = true;
      return yard;
    }
    case 'road': {
      const road: Structure = {
        id,
        type: shape.type,
        kind: shape.type,
        name,
        ...rect,
        oneWay: shape.oneWay,
      };
      if (shape.bend) road.bend = { x: shape.bend.x, z: shape.bend.z };
      if (shape.lanes === 2) road.lanes = 2;
      return road;
    }
    default:
      return { id, type: shape.type, kind: shape.type, name, ...rect };
  }
}
