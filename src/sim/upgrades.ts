// Upgrades (GDD 10.2, Task 25). Definitions in src/data/upgrades.json,
// prices in src/data/prices.json upgrades. Paid through systems/economy.ts
// (ledger kind `upgrade`); each level works at once and for good.
//
// - Unit upgrade (upgradeUnit, from the unit panel): one unit, level by
//   level. Its speed x the level's speedFactor: an HMC, RTG, or reach
//   stacker moves and lifts faster (sim/rail.ts), a land unit drives
//   faster on the road (systems/vehicles.ts), a tugboat sails faster
//   (systems/tugs.ts). Level n costs the unit's price x
//   unitSpeedPriceShare[n - 1]. Saved as Unit.speedLevel.
// - Terminal upgrades (upgradeTerminal, from the container yard panel):
//   the whole terminal, level by level. yardTier adds tiers to the stack
//   height of every yard block (systems/yard.ts topTier). Saved as
//   world.upgrades (id -> level).
import type { CommandResult, TerminalUpgradeView } from '../shared/protocol';
import { equipmentPrice } from '../shared/prices';
import type { TerminalUpgrade, Unit, UnitUpgrade, UpgradesData } from '../shared/types';
import upgradesJson from '../data/upgrades.json';
import { equipmentItem } from './equipment';
import { PRICES } from './prices';
import { pay, spendable } from './systems/economy';
import { vehicleSpec } from './systems/vehicles';
import type { World } from './world';

const DATA = upgradesJson as UpgradesData;
export const UNIT_UPGRADE: UnitUpgrade = DATA.unit;
export const TERMINAL_UPGRADES: readonly TerminalUpgrade[] = DATA.terminal;

// ---- Unit upgrade ----

/** A unit's speed with its upgrade, as a multiple of its normal speed. */
export function unitSpeedFactor(u: Unit): number {
  const level = u.speedLevel ?? 0;
  return level > 0 ? (UNIT_UPGRADE.levels[level - 1]?.speedFactor ?? 1) : 1;
}

/** True when the unit upgrade fits this equipment. */
export function fitsUnitUpgrade(equipmentId: string): boolean {
  const kind = equipmentItem(equipmentId)?.kind;
  return kind !== undefined && UNIT_UPGRADE.kinds.includes(kind);
}

/** Price of the unit's next upgrade level (rounded to a million rupiah); null = none left or none fits. */
export function unitUpgradeCost(u: Unit): number | null {
  const level = u.speedLevel ?? 0;
  if (!fitsUnitUpgrade(u.equipmentId) || level >= UNIT_UPGRADE.levels.length) return null;
  const share = PRICES.upgrades.unitSpeedPriceShare[level];
  if (share === undefined) return null;
  return Math.round((equipmentPrice(PRICES, u.equipmentId).price * share) / 1e6) * 1e6;
}

/** upgradeUnit: the unit's next level, paid now. Its vehicle on the road speeds up at once too. */
export function upgradeUnit(w: World, unitId: number): CommandResult {
  const u = w.units.find((x) => x.id === unitId);
  if (!u) return { ok: false, reason: 'Alat tidak ditemukan.' };
  if (!fitsUnitUpgrade(u.equipmentId)) {
    return { ok: false, reason: 'Alat ini tidak bisa di-upgrade.' };
  }
  if (u.state === 'onOrder' || u.state === 'delivering') {
    return { ok: false, reason: 'Alat belum tiba di terminal.' };
  }
  const cost = unitUpgradeCost(u);
  if (cost === null) return { ok: false, reason: 'Alat ini sudah di tingkat upgrade tertinggi.' };
  if (spendable(w) < cost) return { ok: false, reason: 'Uang tidak cukup.' };
  pay(w, 'upgrade', cost);
  u.speedLevel = (u.speedLevel ?? 0) + 1;
  const v = w.vehicles.find((x) => x.id === u.id);
  if (v) v.topSpeedMs = vehicleSpec(u.equipmentId).topSpeedMs * unitSpeedFactor(u);
  return { ok: true };
}

// ---- Terminal upgrades ----

/** The level of a terminal upgrade bought so far (0 = none). */
export function terminalLevel(w: World, id: string): number {
  return w.upgrades[id] ?? 0;
}

/** Tiers added to every yard block's stack height by the terminal upgrades. */
export function extraYardTiers(w: World): number {
  let n = 0;
  for (const t of TERMINAL_UPGRADES) {
    const level = terminalLevel(w, t.id);
    if (level > 0) n += t.levels[level - 1]?.extraYardTiers ?? 0;
  }
  return n;
}

/** Price of a terminal upgrade's next level; null = none left. */
function terminalCost(w: World, t: TerminalUpgrade): number | null {
  const level = terminalLevel(w, t.id);
  if (level >= t.levels.length) return null;
  return PRICES.upgrades.terminal[t.id]?.[level] ?? null;
}

/** upgradeTerminal: the next level of a terminal upgrade, paid now. */
export function upgradeTerminal(w: World, upgradeId: string): CommandResult {
  const t = TERMINAL_UPGRADES.find((x) => x.id === upgradeId);
  if (!t) return { ok: false, reason: `Upgrade "${upgradeId}" tidak dikenal.` };
  const cost = terminalCost(w, t);
  if (cost === null) return { ok: false, reason: 'Upgrade ini sudah di tingkat tertinggi.' };
  if (spendable(w) < cost) return { ok: false, reason: 'Uang tidak cukup.' };
  pay(w, 'upgrade', cost);
  w.upgrades[t.id] = terminalLevel(w, t.id) + 1;
  return { ok: true };
}

/** The terminal upgrades for the container yard panel. */
export function terminalUpgradeViews(w: World): TerminalUpgradeView[] {
  return TERMINAL_UPGRADES.map((t) => {
    const level = terminalLevel(w, t.id);
    return {
      id: t.id,
      name: t.name,
      description: t.description,
      level,
      maxLevel: t.levels.length,
      nextCost: terminalCost(w, t),
      extraYardTiers: level > 0 ? (t.levels[level - 1]?.extraYardTiers ?? 0) : 0,
    };
  });
}
