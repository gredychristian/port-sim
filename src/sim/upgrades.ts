// Upgrades of the terminal (GDD 10.2, Task 25, minimal): src/data/upgrades.json.
// Each is bought once (buyUpgrade, paid through systems/economy.ts) and
// works at once for good: world.upgrades lists the ids bought (saved).
// - craneSpeedFactor: every HMC moves along the quay and lifts faster
//   (systems/cranes.ts);
// - extraYardTiers: every yard block stacks higher (systems/yard.ts topTier).
import type { CommandResult } from '../shared/protocol';
import type { UpgradeItem, UpgradesData } from '../shared/types';
import upgradesJson from '../data/upgrades.json';
import { pay, spendable } from './systems/economy';
import type { World } from './world';

export const UPGRADES: readonly UpgradeItem[] = (upgradesJson as UpgradesData).items;

function bought(w: World): UpgradeItem[] {
  return UPGRADES.filter((u) => w.upgrades.includes(u.id));
}

/** HMC speed (travel and lifts) as a multiple of the normal speed. */
export function craneSpeedFactor(w: World): number {
  return bought(w).reduce((f, u) => f * u.craneSpeedFactor, 1);
}

/** Tiers added to every yard block's stack height. */
export function extraYardTiers(w: World): number {
  return bought(w).reduce((n, u) => n + u.extraYardTiers, 0);
}

/** buyUpgrade: pays for it and it works at once. */
export function buyUpgrade(w: World, upgradeId: string): CommandResult {
  const item = UPGRADES.find((u) => u.id === upgradeId);
  if (!item) return { ok: false, reason: `Upgrade "${upgradeId}" tidak dikenal.` };
  if (w.upgrades.includes(item.id)) return { ok: false, reason: 'Upgrade ini sudah dibeli.' };
  if (spendable(w) < item.price) return { ok: false, reason: 'Uang tidak cukup.' };
  pay(w, 'upgrade', item.price);
  w.upgrades.push(item.id);
  return { ok: true };
}
