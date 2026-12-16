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
import { isInsideMap, convexPolygonsOverlap, rectCorners } from './geometry';
import { isPolygonOnLand } from './map';
import { formatMoney } from './units';
import type { BuildCosts, MapPreset, Structure, StructureShape, Vec2 } from './types';

/**
 * One line of the plan. key is given by the UI and is unique inside the
 * plan, so a problem can point at its object. It is not a world id: the
 * sim gives built structures their own id from world.nextId.
 */
export type PlanItem =
  | { key: number; action: 'build'; shape: StructureShape }
  | { key: number; action: 'demolish'; structureId: number };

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
  map: MapPreset | null; // null = map preset not built yet: no land check
  costs: BuildCosts;
}

/** Outline of a shape on the ground, as a convex polygon. */
export function shapePolygon(shape: StructureShape): Vec2[] {
  switch (shape.type) {
    case 'testBox':
      return rectCorners(shape.center, shape.rotation, shape.lengthM, shape.widthM);
  }
}

/** Build cost of one shape. A shape with broken numbers costs 0 (it is rejected anyway). */
export function shapeCost(shape: StructureShape, costs: BuildCosts): number {
  switch (shape.type) {
    case 'testBox': {
      const cost = Math.round(shape.lengthM * shape.widthM * costs.testBoxPerM2);
      return Number.isFinite(cost) && cost > 0 ? cost : 0;
    }
  }
}

/** Total build cost of a plan. Demolishing is free for now. */
export function planCost(plan: Plan, costs: BuildCosts): number {
  let total = 0;
  for (const item of plan.items) {
    if (item.action === 'build') total += shapeCost(item.shape, costs);
  }
  return total;
}

/**
 * Checks the whole plan against the world. Each object is checked on its
 * own (numbers, map area, land, overlap), then the plan as a whole (empty,
 * money). The structures this plan demolishes no longer block new ones.
 */
export function checkPlan(plan: Plan, ctx: PlanContext): PlanCheck {
  const issues: PlanIssue[] = [];
  const cost = planCost(plan, ctx.costs);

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

  // New objects: valid on their own first, then no overlap.
  const kept = ctx.structures.filter((s) => !demolished.has(s.id)).map((s) => shapePolygon(s));
  const builds: { key: number; poly: Vec2[] }[] = [];
  for (const item of plan.items) {
    if (item.action !== 'build') continue;
    const reason = checkShape(item.shape, ctx.map);
    if (reason) {
      issues.push({ key: item.key, reason });
      continue;
    }
    const poly = shapePolygon(item.shape);
    if (kept.some((other) => convexPolygonsOverlap(poly, other))) {
      issues.push({ key: item.key, reason: 'Tumpang tindih dengan bangunan yang sudah ada.' });
      continue;
    }
    builds.push({ key: item.key, poly });
  }
  for (let i = 0; i < builds.length; i++) {
    for (let j = 0; j < i; j++) {
      if (convexPolygonsOverlap(builds[i]!.poly, builds[j]!.poly)) {
        issues.push({
          key: builds[i]!.key,
          reason: 'Tumpang tindih dengan objek lain di rencana ini.',
        });
        break;
      }
    }
  }

  if (plan.items.length === 0) issues.push({ key: null, reason: 'Rencana masih kosong.' });
  if (cost > ctx.money) {
    issues.push({
      key: null,
      reason: `Uang tidak cukup: butuh ${formatMoney(cost)}, ada ${formatMoney(ctx.money)}.`,
    });
  }
  return { cost, issues };
}

/** Problems of one shape on its own, or null when it is fine. */
function checkShape(shape: StructureShape, map: MapPreset | null): string | null {
  switch (shape.type) {
    case 'testBox': {
      const nums = [shape.center.x, shape.center.z, shape.rotation, shape.lengthM, shape.widthM];
      if (!nums.every(Number.isFinite)) return 'Ukuran atau posisi tidak valid.';
      if (shape.lengthM <= 0 || shape.widthM <= 0) return 'Panjang dan lebar harus lebih dari 0 m.';
      break;
    }
    default:
      return 'Jenis objek tidak dikenal.';
  }
  const poly = shapePolygon(shape);
  if (!isInsideMap(poly)) return 'Di luar area peta.';
  if (map && !isPolygonOnLand(map, poly)) return 'Harus seluruhnya di atas daratan.';
  return null;
}
