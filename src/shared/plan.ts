// Design mode plan (GDD 4.5, docs/architecture.md section 4).
//
// A Plan is what the player draws in the design mode: things to build and
// structures to demolish. It lives in the UI store until the player
// approves it; the sim knows nothing about it before that.
//
// The cost and checks here are pure functions, used twice:
// - by the UI, on every change, for an instant preview (cost, red objects);
// - by the sim, when the plan arrives with the applyPlan command, for the
//   final decision. The sim never trusts the UI's answer.
//
// Build rules (GDD 4.1 and 4.3):
// - everything inside the play area, nothing overlapping, except a quay
//   and a trestle, which join by overlapping;
// - test box: wholly on land;
// - trestle: starts on land, reaches out over the sea, at most
//   build.trestleMaxLengthM long;
// - quay: touches land, or a trestle; its front (shared/berth.ts) faces
//   water. A plan may not leave a quay cut off from land;
// - yard block: wholly on land, sized in whole slots (at least one) and
//   rules.json yard.minRows..maxRows rows plus the truck lane, with the
//   empty buffer at both ends (shared/yard.ts yardSizeProblem). Its use
//   (import or export) can be changed later by a setYardUse item, for
//   free. An old yard (legacyLane) or one without end buffers
//   (noEndBuffer) stays as it is: it cannot be built new nor resized;
// - road: wholly on land, width within rules road.minWidthM..maxWidthM,
//   at least road.minLengthM long along its center line (only new roads:
//   shorter ones from older saves stay, and vehicles drive them too).
//   A curved road (shared/road.ts) turns no sharper than
//   road.minCurveRadiusM. Roads may overlap roads (crossroads), gates and
//   trestles (where they join them);
// - gate: wholly on land, exactly the size of rules gate. A road may only
//   join a gate at its open ends, in line with it (trucks drive through a
//   gate along its length), never at its sides (roadJoinsGateSideways);
// - resize: a built quay or container yard gets a new rectangle (the
//   player moves its sides). It is checked like a new object in its place.
//   The area it gains costs the build price; the area it loses pays back
//   buildCost.resizeRefundShare of it. The sim also refuses to resize what
//   is in use (sim/build.ts).
// Places that no road reaches are warnings, not problems: they do not stop
// a plan (shared/roadGraph.ts).
//
// Overlaps are checked piece by piece: a curved road is many straight
// pieces (shapePieces), every other shape one rectangle.
import { quayFront } from './berth';
import {
  angleToDir,
  closestOnSegment,
  convexPolygonsOverlap,
  convexPolygonsTouch,
  isInsideMap,
  rectCorners,
} from './geometry';
import { isPolygonOnLand, polygonTouchesLand } from './map';
import {
  closestOnPath,
  minCurveRadiusM,
  pathCrossings,
  pathOutline,
  pathPieces,
  roadLengthM,
  roadPath,
} from './road';
import { formatMoney, formatNumber } from './units';
import { poolLayout } from './truckPool';
import { isLegacyYard, yardSizeProblem } from './yard';
import type {
  BuildCosts,
  BuildRules,
  ContainerFlow,
  GameMap,
  RectShape,
  Structure,
  StructureShape,
  StructureType,
  Vec2,
} from './types';

/**
 * One line of the plan. key is given by the UI and is unique inside the
 * plan, so a problem can point at its object. It is not a world id: the
 * sim gives built structures their own id from world.nextId.
 */
export type PlanItem =
  | { key: number; action: 'build'; shape: StructureShape }
  | { key: number; action: 'demolish'; structureId: number }
  | { key: number; action: 'setYardUse'; structureId: number; use: ContainerFlow }
  | { key: number; action: 'resize'; structureId: number; rect: RectShape };

/** Types of built structures whose size can be changed (resize). */
export const RESIZABLE: readonly StructureType[] = ['quay', 'yardBlock'];

export interface Plan {
  items: PlanItem[];
}

/** One problem with the plan. key = the plan item, or null for the whole plan. */
export interface PlanIssue {
  key: number | null;
  reason: string;
}

/** Result of checkPlan: the plan may be approved when issues is empty. */
export interface PlanCheck {
  cost: number; // total build cost, whole money units; below 0 when resizes pay back more
  issues: PlanIssue[];
}

/** What a plan is checked against: the world as it is now. */
export interface PlanContext {
  money: number;
  structures: readonly Structure[];
  map: GameMap | null; // null = map preset not built yet: no land or water checks
  rules: BuildRules;
}

/** Why an old yard (YardBlockShape.legacyLane) cannot be resized. */
export const LEGACY_YARD_RESIZE =
  'Container yard lama (jalur alat 15 m) tidak bisa diubah ukurannya. Bongkar lalu bangun ulang.';

/** Why a yard without the end buffers (YardBlockShape.noEndBuffer) cannot be resized. */
export const NO_BUFFER_YARD_RESIZE =
  'Container yard tanpa zona buffer tidak bisa diubah ukurannya. Bongkar lalu bangun ulang.';

/** A quay and a trestle closer than this count as joined. */
export const JOIN_TOLERANCE_M = 0.5;

/**
 * Outline of a shape on the ground: its rectangle, or for a curved road
 * the outline along its curve (not convex).
 */
export function shapePolygon(shape: StructureShape): Vec2[] {
  if (shape.type === 'road' && shape.bend) return pathOutline(roadPath(shape), shape.widthM);
  return rectCorners(shape.center, shape.rotation, shape.lengthM, shape.widthM);
}

/** Convex pieces that make up a shape: one rectangle, or one per piece of a curved road. */
export function shapePieces(shape: StructureShape): Vec2[][] {
  if (shape.type === 'road' && shape.bend) return pathPieces(roadPath(shape), shape.widthM);
  return [rectCorners(shape.center, shape.rotation, shape.lengthM, shape.widthM)];
}

/** True when two shapes (as their convex pieces) overlap with a real area. */
function piecesOverlap(a: readonly Vec2[][], b: readonly Vec2[][]): boolean {
  return a.some((p) => b.some((q) => convexPolygonsOverlap(p, q)));
}

/** Ground area of a shape, m². A road is its length along the curve times its width. */
export function shapeAreaM2(shape: StructureShape): number {
  const length = shape.type === 'road' ? roadLengthM(shape) : shape.lengthM;
  return length * shape.widthM;
}

const COST_PER_M2: Record<StructureType, keyof BuildCosts> = {
  testBox: 'testBoxPerM2',
  quay: 'quayPerM2',
  trestle: 'trestlePerM2',
  yardBlock: 'yardPerM2',
  road: 'roadPerM2',
  gate: 'gatePerM2',
  truckPool: 'truckPoolPerM2',
};

const YARD_USES: readonly ContainerFlow[] = ['import', 'export'];

/** Build cost of one shape. A shape with broken numbers costs 0 (it is rejected anyway). */
export function shapeCost(shape: StructureShape, costs: BuildCosts): number {
  const perM2 = costs[COST_PER_M2[shape.type]];
  const cost = Math.round(shapeAreaM2(shape) * perM2);
  return Number.isFinite(cost) && cost > 0 ? cost : 0;
}

/** A built structure with a new rectangle (its type, use, and so on stay). */
export function resizedShape(structure: StructureShape, rect: RectShape): StructureShape {
  return {
    ...structure,
    center: { x: rect.center.x, z: rect.center.z },
    rotation: rect.rotation,
    lengthM: rect.lengthM,
    widthM: rect.widthM,
  };
}

/**
 * What a resize costs: the build price of the area gained, or minus
 * buildCost.resizeRefundShare of the price of the area lost (a refund).
 */
export function resizeCost(structure: StructureShape, rect: RectShape, costs: BuildCosts): number {
  const diff = shapeCost(resizedShape(structure, rect), costs) - shapeCost(structure, costs);
  return diff >= 0 ? diff : Math.round(diff * costs.resizeRefundShare);
}

/**
 * Total cost of a plan: new objects plus resizes (which may pay back).
 * Demolishing and changing a yard block's use are free for now.
 */
export function planCost(
  plan: Plan,
  costs: BuildCosts,
  structures: readonly Structure[] = [],
): number {
  let total = 0;
  for (const item of plan.items) {
    if (item.action === 'build') total += shapeCost(item.shape, costs);
    if (item.action === 'resize') {
      const target = structures.find((s) => s.id === item.structureId);
      if (target) total += resizeCost(target, item.rect, costs);
    }
  }
  return total;
}

/**
 * Shapes that may overlap: a quay and its trestle, and a road with a road,
 * a gate, or a trestle (where they join).
 */
function mayOverlap(a: StructureType, b: StructureType): boolean {
  const pair = (x: StructureType, y: StructureType) => (a === x && b === y) || (a === y && b === x);
  return (
    pair('quay', 'trestle') ||
    pair('road', 'road') ||
    pair('road', 'gate') ||
    pair('road', 'trestle')
  );
}

/** True when two shapes overlap where the rules allow no overlap (the tutorial hides such an example). */
export function shapesClash(a: StructureShape, b: StructureShape): boolean {
  return !mayOverlap(a.type, b.type) && piecesOverlap(shapePieces(a), shapePieces(b));
}

/** A road this close to parallel with a gate (sine of the angle between them) counts as in line. */
const GATE_ALIGN_SIN = 0.01;

/** Center line of a rectangle, from end A to end B along its rotation. */
function axisOf(s: StructureShape): [Vec2, Vec2] {
  const d = angleToDir(s.rotation);
  const h = s.lengthM / 2;
  return [
    { x: s.center.x - d.x * h, z: s.center.z - d.z * h },
    { x: s.center.x + d.x * h, z: s.center.z + d.z * h },
  ];
}

/**
 * True when the road joins the gate (as the road graph joins them: their
 * center lines cross, or an end of one lies on the other) but not in line
 * with it: trucks would enter the gate from the side, through its posts.
 * In line = parallel, with the gate's center line on the road's line.
 */
export function roadJoinsGateSideways(road: StructureShape, gate: StructureShape, tolM: number) {
  const path = road.type === 'road' ? roadPath(road) : axisOf(road);
  const ra = path[0]!;
  const rb = path[path.length - 1]!;
  const [ga, gb] = axisOf(gate);
  const joined =
    pathCrossings(path, [ga, gb]).length > 0 ||
    [ra, rb].some((p) => closestOnSegment(p, ga, gb).dist <= gate.widthM / 2 + tolM) ||
    [ga, gb].some((p) => closestOnPath(p, path).dist <= road.widthM / 2 + tolM);
  if (!joined) return false;
  // The piece of the road nearest the gate (the road itself when straight).
  const near = closestOnPath(gate.center, path);
  const rd = near.dir;
  const gd = angleToDir(gate.rotation);
  const sin = Math.abs(rd.x * gd.z - rd.z * gd.x);
  // Distance of the gate's center from that piece's (endless) line.
  const offset = Math.abs(
    (gate.center.x - near.point.x) * rd.z - (gate.center.z - near.point.z) * rd.x,
  );
  return sin > GATE_ALIGN_SIN || offset > tolM;
}

/** Gate sizes this close (meters) to rules gate count as equal. */
const SIZE_EPS_M = 1e-6;

interface Placed {
  key: number | null; // null = an existing structure
  id: number | null; // world id of an existing structure
  name: string | null; // its name ("Dermaga 2"); null = not built yet
  shape: StructureShape;
  pieces: Vec2[][]; // convex pieces (shapePieces)
}

/**
 * Checks the whole plan against the world. Each object is checked on its
 * own (numbers, map area, land and water), then against the others
 * (overlap, quay joined to land), then the plan as a whole (empty, money).
 * The structures this plan demolishes no longer block new ones.
 */
export function checkPlan(plan: Plan, ctx: PlanContext): PlanCheck {
  const issues: PlanIssue[] = [];
  const cost = planCost(plan, ctx.rules.buildCost, ctx.structures);

  const keys = new Set<number>();
  for (const item of plan.items) {
    if (keys.has(item.key)) {
      issues.push({ key: null, reason: 'Rencana rusak: ada dua objek dengan kunci yang sama.' });
      return { cost, issues };
    }
    keys.add(item.key);
  }

  // Structures to demolish: they must exist, once each.
  const existing = new Set(ctx.structures.map((s) => s.id));
  const demolished = new Set<number>();
  for (const item of plan.items) {
    if (item.action !== 'demolish') continue;
    if (!existing.has(item.structureId)) {
      issues.push({ key: item.key, reason: 'Bangunan ini sudah tidak ada.' });
    } else if (demolished.has(item.structureId)) {
      issues.push({ key: item.key, reason: 'Bangunan ini sudah ditandai untuk dibongkar.' });
    } else {
      demolished.add(item.structureId);
    }
  }

  // Yard use changes: a built yard block that stays, once each.
  const useChanged = new Set<number>();
  for (const item of plan.items) {
    if (item.action !== 'setYardUse') continue;
    const target = ctx.structures.find((s) => s.id === item.structureId);
    let reason: string | null = null;
    if (!target) reason = 'Bangunan ini sudah tidak ada.';
    else if (target.type !== 'yardBlock') reason = 'Bukan container yard.';
    else if (!YARD_USES.includes(item.use)) reason = 'Peruntukan container yard tidak dikenal.';
    else if (demolished.has(item.structureId))
      reason = 'Container yard ini juga ditandai untuk dibongkar.';
    else if (useChanged.has(item.structureId)) {
      reason = 'Peruntukan container yard ini sudah diubah di rencana ini.';
    }
    if (reason) issues.push({ key: item.key, reason });
    else useChanged.add(item.structureId);
  }

  // Resizes: a built quay or container yard that stays, once each.
  const resized = new Set<number>(); // structure ids
  const resizedShapes = new Map<number, StructureShape>(); // plan key -> the new shape
  for (const item of plan.items) {
    if (item.action !== 'resize') continue;
    const target = ctx.structures.find((s) => s.id === item.structureId);
    let reason: string | null = null;
    if (!target) reason = 'Bangunan ini sudah tidak ada.';
    else if (!RESIZABLE.includes(target.type)) reason = 'Ukuran bangunan ini tidak bisa diubah.';
    else if (demolished.has(item.structureId))
      reason = 'Bangunan ini juga ditandai untuk dibongkar.';
    else if (resized.has(item.structureId))
      reason = 'Ukuran bangunan ini sudah diubah di rencana ini.';
    else if (Math.abs(item.rect.rotation - target.rotation) > 1e-9)
      reason = 'Mengubah ukuran tidak boleh memutar bangunan.';
    else if (target.type === 'yardBlock' && isLegacyYard(target)) reason = LEGACY_YARD_RESIZE;
    else if (target.type === 'yardBlock' && target.noEndBuffer) reason = NO_BUFFER_YARD_RESIZE;
    if (reason) {
      issues.push({ key: item.key, reason });
    } else {
      resized.add(item.structureId);
      resizedShapes.set(item.key, resizedShape(target!, item.rect));
    }
  }

  // What stands after the plan: kept structures, then the valid new and resized objects.
  const standing: Placed[] = ctx.structures
    .filter((s) => !demolished.has(s.id) && !resized.has(s.id))
    .map((s) => ({ key: null, id: s.id, name: s.name, shape: s, pieces: shapePieces(s) }));
  const builds: Placed[] = [];
  for (const item of plan.items) {
    if (item.action !== 'build' && item.action !== 'resize') continue;
    const shape = item.action === 'build' ? item.shape : resizedShapes.get(item.key);
    if (!shape) continue; // a resize with a problem, listed above
    const reason = checkShape(shape, ctx);
    if (reason) {
      issues.push({ key: item.key, reason });
      continue;
    }
    const placed: Placed = {
      key: item.key,
      id: item.action === 'resize' ? item.structureId : null,
      name: null, // a plan item: its issues name the item by key
      shape,
      pieces: shapePieces(shape),
    };
    const clash = [...standing, ...builds].find(
      (o) => !mayOverlap(placed.shape.type, o.shape.type) && piecesOverlap(placed.pieces, o.pieces),
    );
    if (clash) {
      issues.push({
        key: item.key,
        reason:
          clash.key === null
            ? 'Tumpang tindih dengan bangunan yang sudah ada.'
            : 'Tumpang tindih dengan objek lain di rencana ini.',
      });
      continue;
    }
    const tol = ctx.rules.road.joinToleranceM;
    const sideways = [...standing, ...builds].some((o) => {
      const t = placed.shape.type;
      if (t === 'road' && o.shape.type === 'gate')
        return roadJoinsGateSideways(placed.shape, o.shape, tol);
      if (t === 'gate' && o.shape.type === 'road')
        return roadJoinsGateSideways(o.shape, placed.shape, tol);
      return false;
    });
    if (sideways) {
      issues.push({
        key: item.key,
        reason: 'Jalan harus masuk gate lurus dari ujungnya yang terbuka, bukan dari samping.',
      });
      continue;
    }
    builds.push(placed);
  }

  // Every quay that stands after the plan must touch land or a trestle.
  // (Every trestle starts on land, checked above for new ones.)
  if (ctx.map) {
    const all = [...standing, ...builds];
    const trestles = all.filter((p) => p.shape.type === 'trestle');
    for (const q of all) {
      if (q.shape.type !== 'quay') continue;
      const poly = q.pieces[0]!;
      const joined =
        polygonTouchesLand(ctx.map, poly) ||
        trestles.some((t) => convexPolygonsTouch(poly, t.pieces[0]!, JOIN_TOLERANCE_M));
      if (joined) continue;
      issues.push(
        q.key === null
          ? { key: null, reason: `${q.name} akan terputus dari daratan.` }
          : { key: q.key, reason: 'Dermaga harus menempel daratan atau tersambung ke trestle.' },
      );
    }
  }

  if (plan.items.length === 0) issues.push({ key: null, reason: 'Rencana masih kosong.' });
  if (cost > ctx.money) {
    issues.push({
      key: null,
      reason: `Uang tidak cukup: butuh ${formatMoney(cost)}, ada ${formatMoney(ctx.money)}.`,
    });
  }
  // Problems of plan objects first, in plan order, then those of the whole plan.
  const order = new Map(plan.items.map((item, i) => [item.key, i]));
  issues.sort(
    (a, b) =>
      (a.key === null ? Infinity : order.get(a.key)!) -
      (b.key === null ? Infinity : order.get(b.key)!),
  );
  return { cost, issues };
}

const KNOWN_TYPES: readonly string[] = Object.keys(COST_PER_M2);

/** Problems of one shape on its own, or null when it is fine. */
function checkShape(shape: StructureShape, ctx: PlanContext): string | null {
  if (!KNOWN_TYPES.includes(shape.type)) return 'Jenis objek tidak dikenal.';
  const nums = [shape.center.x, shape.center.z, shape.rotation, shape.lengthM, shape.widthM];
  if (shape.type === 'road' && shape.bend !== undefined) {
    const bend: unknown = shape.bend;
    if (typeof bend !== 'object' || bend === null) return 'Ukuran atau posisi tidak valid.';
    nums.push(shape.bend.x, shape.bend.z);
  }
  if (!nums.every(Number.isFinite)) return 'Ukuran atau posisi tidak valid.';
  if (shape.lengthM <= 0 || shape.widthM <= 0) return 'Panjang dan lebar harus lebih dari 0 m.';
  const poly = shapePolygon(shape);
  if (!isInsideMap(poly)) return 'Di luar area peta.';
  const map = ctx.map;

  switch (shape.type) {
    case 'testBox':
      if (map && !isPolygonOnLand(map, poly)) return 'Harus seluruhnya di atas daratan.';
      return null;
    case 'trestle': {
      const max = ctx.rules.build.trestleMaxLengthM;
      if (Math.max(shape.lengthM, shape.widthM) > max) {
        return `Trestle terlalu panjang: paling panjang ${formatNumber(max)} m.`;
      }
      if (map && !polygonTouchesLand(map, poly)) return 'Trestle harus berpangkal di daratan.';
      if (map && isPolygonOnLand(map, poly)) return 'Trestle harus menjorok ke laut.';
      return null;
    }
    case 'quay':
      if (shape.widthM < ctx.rules.quayMinWidthM - 1e-6) {
        const min = formatNumber(ctx.rules.quayMinWidthM);
        return `Dermaga terlalu sempit: lebar paling sedikit ${min} m (lajur HMC, lajur truk dan lajur lewat, baris tutup palka, dan jalan balik).`;
      }
      if (map && quayFront(shape, map, ctx.rules.berth).water.every((w) => !w)) {
        return 'Sisi depan dermaga harus menghadap laut.';
      }
      return null;
    case 'yardBlock': {
      if (!YARD_USES.includes(shape.use)) return 'Peruntukan container yard tidak dikenal.';
      if (shape.legacyLane !== undefined || shape.noEndBuffer !== undefined)
        return 'Rencana rusak: container yard baru tidak boleh bertata letak lama.';
      const size = yardSizeProblem(shape, ctx.rules.yard);
      if (size) return size;
      if (map && !isPolygonOnLand(map, poly))
        return 'Container yard harus seluruhnya di atas daratan.';
      return null;
    }
    case 'road': {
      if (typeof shape.oneWay !== 'boolean') return 'Arah jalan tidak dikenal.';
      const { minWidthM, maxWidthM, minLengthM } = ctx.rules.road;
      if (shape.widthM < minWidthM || shape.widthM > maxWidthM) {
        return `Lebar jalan harus ${minWidthM} sampai ${maxWidthM} m.`;
      }
      if (shape.lanes !== undefined) {
        if (shape.lanes !== 2) return 'Jumlah lajur jalan tidak dikenal.';
        if (shape.oneWay) return 'Jalan 4 lajur selalu dua arah.';
        const min = ctx.rules.road.fourLaneMinWidthM;
        if (shape.widthM < min) return `Jalan 4 lajur paling sempit ${formatNumber(min)} m.`;
      }
      if (roadLengthM(shape) < minLengthM - 1e-6) {
        return `Jalan terlalu pendek: paling pendek ${formatNumber(minLengthM)} m.`;
      }
      // The inner edge of a curve must not fold over itself, and trucks must make the turn.
      const minRadius = Math.max(ctx.rules.road.minCurveRadiusM, shape.widthM / 2 + 1);
      if (minCurveRadiusM(shape) < minRadius - 1e-6) {
        return `Tikungan terlalu tajam: jari-jari paling kecil ${formatNumber(Math.ceil(minRadius))} m.`;
      }
      if (map && !isPolygonOnLand(map, poly)) return 'Jalan harus seluruhnya di atas daratan.';
      return null;
    }
    case 'gate': {
      const { lengthM, widthM } = ctx.rules.gate;
      if (
        Math.abs(shape.lengthM - lengthM) > SIZE_EPS_M ||
        Math.abs(shape.widthM - widthM) > SIZE_EPS_M
      ) {
        return `Ukuran gate harus ${lengthM} × ${widthM} m.`;
      }
      if (map && !isPolygonOnLand(map, poly)) return 'Gate harus seluruhnya di atas daratan.';
      return null;
    }
    case 'truckPool': {
      const { lanes, perLane } = poolLayout(shape, ctx.rules.truckPool, ctx.rules.truckLengthM);
      if (lanes < 1 || perLane < 1) {
        return 'Pool truk terlalu kecil: harus muat paling sedikit satu truk.';
      }
      if (map && !isPolygonOnLand(map, poly)) return 'Pool truk harus seluruhnya di atas daratan.';
      return null;
    }
  }
}
