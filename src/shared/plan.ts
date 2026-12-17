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
// - yard block: wholly on land, big enough for one row and one slot lane
//   after the drive lane (shared/yard.ts). Its use (import or export) can
//   be changed later by a setYardUse item, for free;
// - road: wholly on land, width within rules road.minWidthM..maxWidthM.
//   Roads may overlap roads (crossroads), gates and trestles (where they
//   join them);
// - gate: wholly on land, exactly the size of rules gate. A road may only
//   join a gate at its open ends, in line with it (trucks drive through a
//   gate along its length), never at its sides (roadJoinsGateSideways);
// Places that no road reaches are warnings, not problems: they do not stop
// a plan (shared/roadGraph.ts).
import { quayFront } from './berth';
import {
  angleToDir,
  closestOnSegment,
  convexPolygonsOverlap,
  convexPolygonsTouch,
  isInsideMap,
  rectCorners,
  segmentCrossing,
} from './geometry';
import { isPolygonOnLand, polygonTouchesLand } from './map';
import { BUILD_COST } from './prices';
import { formatMoney, formatNumber } from './units';
import { yardLayout } from './yard';
import type {
  BuildCosts,
  BuildRules,
  ContainerFlow,
  MapPreset,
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
  | { key: number; action: 'setYardUse'; structureId: number; use: ContainerFlow };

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
  cost: number; // total build cost, whole money units
  issues: PlanIssue[];
}

/** What a plan is checked against: the world as it is now. */
export interface PlanContext {
  money: number;
  structures: readonly Structure[];
  map: MapPreset | null; // null = map preset not built yet: no land or water checks
  rules: BuildRules;
}

/** A quay and a trestle closer than this count as joined. */
export const JOIN_TOLERANCE_M = 0.5;

/** Outline of a shape on the ground, as a convex polygon. */
export function shapePolygon(shape: StructureShape): Vec2[] {
  return rectCorners(shape.center, shape.rotation, shape.lengthM, shape.widthM);
}

const COST_PER_M2: Record<StructureType, keyof BuildCosts> = {
  testBox: 'testBoxPerM2',
  quay: 'quayPerM2',
  trestle: 'trestlePerM2',
  yardBlock: 'yardPerM2',
  road: 'roadPerM2',
  gate: 'gatePerM2',
};

const YARD_USES: readonly ContainerFlow[] = ['import', 'export'];

/** Build cost of one shape. A shape with broken numbers costs 0 (it is rejected anyway). */
export function shapeCost(shape: StructureShape, costs: BuildCosts = BUILD_COST): number {
  const perM2 = costs[COST_PER_M2[shape.type]];
  const cost = Math.round(shape.lengthM * shape.widthM * perM2);
  return Number.isFinite(cost) && cost > 0 ? cost : 0;
}

/** Total build cost of a plan. Demolishing and changing a yard block's use are free for now. */
export function planCost(plan: Plan, costs: BuildCosts = BUILD_COST): number {
  let total = 0;
  for (const item of plan.items) {
    if (item.action === 'build') total += shapeCost(item.shape, costs);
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
  const [ra, rb] = axisOf(road);
  const [ga, gb] = axisOf(gate);
  const joined =
    segmentCrossing(ra, rb, ga, gb) !== null ||
    [ra, rb].some((p) => closestOnSegment(p, ga, gb).dist <= gate.widthM / 2 + tolM) ||
    [ga, gb].some((p) => closestOnSegment(p, ra, rb).dist <= road.widthM / 2 + tolM);
  if (!joined) return false;
  const rd = angleToDir(road.rotation);
  const gd = angleToDir(gate.rotation);
  const sin = Math.abs(rd.x * gd.z - rd.z * gd.x);
  // Distance of the gate's center from the road's (endless) line.
  const offset = Math.abs((gate.center.x - ra.x) * rd.z - (gate.center.z - ra.z) * rd.x);
  return sin > GATE_ALIGN_SIN || offset > tolM;
}

/** Gate sizes this close (meters) to rules gate count as equal. */
const SIZE_EPS_M = 1e-6;

interface Placed {
  key: number | null; // null = an existing structure
  id: number | null; // world id of an existing structure
  shape: StructureShape;
  poly: Vec2[];
}

/**
 * Checks the whole plan against the world. Each object is checked on its
 * own (numbers, map area, land and water), then against the others
 * (overlap, quay joined to land), then the plan as a whole (empty, money).
 * The structures this plan demolishes no longer block new ones.
 */
export function checkPlan(plan: Plan, ctx: PlanContext): PlanCheck {
  const issues: PlanIssue[] = [];
  const cost = planCost(plan);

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

  // What stands after the plan: kept structures, then the valid new objects.
  const standing: Placed[] = ctx.structures
    .filter((s) => !demolished.has(s.id))
    .map((s) => ({ key: null, id: s.id, shape: s, poly: shapePolygon(s) }));
  const builds: Placed[] = [];
  for (const item of plan.items) {
    if (item.action !== 'build') continue;
    const reason = checkShape(item.shape, ctx);
    if (reason) {
      issues.push({ key: item.key, reason });
      continue;
    }
    const placed: Placed = {
      key: item.key,
      id: null,
      shape: item.shape,
      poly: shapePolygon(item.shape),
    };
    const clash = [...standing, ...builds].find(
      (o) =>
        !mayOverlap(placed.shape.type, o.shape.type) && convexPolygonsOverlap(placed.poly, o.poly),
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
      const joined =
        polygonTouchesLand(ctx.map, q.poly) ||
        trestles.some((t) => convexPolygonsTouch(q.poly, t.poly, JOIN_TOLERANCE_M));
      if (joined) continue;
      issues.push(
        q.key === null
          ? { key: null, reason: `Dermaga #${q.id} akan terputus dari daratan.` }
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
      if (map && quayFront(shape, map, ctx.rules.berth).water.every((w) => !w)) {
        return 'Sisi depan dermaga harus menghadap laut.';
      }
      return null;
    case 'yardBlock': {
      if (!YARD_USES.includes(shape.use)) return 'Peruntukan container yard tidak dikenal.';
      const layout = yardLayout(shape, ctx.rules.yard);
      if (layout.rows < 1 || layout.lanes < 1) {
        return 'Container yard terlalu kecil: harus muat paling sedikit 1 row dan 1 lajur slot di luar jalur alat.';
      }
      if (map && !isPolygonOnLand(map, poly))
        return 'Container yard harus seluruhnya di atas daratan.';
      return null;
    }
    case 'road': {
      if (typeof shape.oneWay !== 'boolean') return 'Arah jalan tidak dikenal.';
      const { minWidthM, maxWidthM } = ctx.rules.road;
      if (shape.widthM < minWidthM || shape.widthM > maxWidthM) {
        return `Lebar jalan harus ${minWidthM} sampai ${maxWidthM} m.`;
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
  }
}
