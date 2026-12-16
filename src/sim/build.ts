// Building from the design mode (GDD 4.5, docs/architecture.md section 4).
//
// The UI sends the whole plan in one applyPlan command. The sim checks it
// again with the same pure functions the UI used for its preview
// (shared/plan.ts), then applies all of it or none of it: money is taken,
// demolished structures go, new structures appear with ids from
// world.nextId. Rejected = nothing changes, and the answer lists the
// problem of each plan object.
import { checkPlan, type Plan } from '../shared/plan';
import type { CommandResult } from '../shared/protocol';
import type { RulesData, Structure, StructureShape } from '../shared/types';
import rulesJson from '../data/rules.json';
import type { World } from './world';

const rules: RulesData = rulesJson;

export function applyPlan(w: World, plan: Plan): CommandResult {
  const check = checkPlan(plan, {
    money: w.money,
    structures: w.structures,
    map: w.map,
    costs: rules.buildCost,
  });
  if (check.issues.length > 0) {
    const n = check.issues.length;
    return {
      ok: false,
      reason: n === 1 ? check.issues[0]!.reason : `Rencana ditolak: ada ${n} masalah.`,
      issues: check.issues,
    };
  }

  w.money -= check.cost;
  const demolish = new Set<number>();
  for (const item of plan.items) {
    if (item.action === 'demolish') demolish.add(item.structureId);
  }
  w.structures = w.structures.filter((s) => !demolish.has(s.id));
  for (const item of plan.items) {
    if (item.action === 'build') w.structures.push(toStructure(w.nextId++, item.shape));
  }
  w.structuresChanged = true;
  return { ok: true };
}

/**
 * Copies only the known fields of a shape, so extra fields sent by the UI
 * never end up in the world or the save file.
 */
function toStructure(id: number, shape: StructureShape): Structure {
  switch (shape.type) {
    case 'testBox':
      return {
        id,
        type: 'testBox',
        center: { x: shape.center.x, z: shape.center.z },
        rotation: shape.rotation,
        lengthM: shape.lengthM,
        widthM: shape.widthM,
      };
  }
}
