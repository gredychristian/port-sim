import { describe, expect, it } from 'vitest';
import { applyCommand } from './commands';
import { liftS } from './rail';
import { topTier } from './systems/yard';
import { berthedShip, equippedTerminal, runUntil } from './testing/terminal';
import { UPGRADES } from './upgrades';
import type { World } from './world';

const price = (id: string) => UPGRADES.find((u) => u.id === id)!.price;

/** Game seconds of the first lift an HMC starts for a berthed ship. */
function firstLiftS(upgrade: boolean): number {
  const { w, hmc } = equippedTerminal(1);
  if (upgrade)
    expect(applyCommand(w, { type: 'buyUpgrade', upgradeId: 'hmc-speed-1' }).ok).toBe(true);
  berthedShip(w, 2);
  const lifting = () => w.jobs.find((j) => j.craneId === hmc.id && j.liftUntil !== undefined);
  runUntil(w, () => lifting() !== undefined);
  return lifting()!.liftUntil! - (w.gameTime - 1); // set during the step just run
}

describe('upgrades', () => {
  it('pay through the ledger, once, and work at once', () => {
    const { w, yardId } = equippedTerminal(1);
    const money = w.money;
    const tiers = topTier(w, yardId);
    expect(applyCommand(w, { type: 'buyUpgrade', upgradeId: 'yard-tier-1' })).toEqual({ ok: true });
    expect(topTier(w, yardId)).toBe(tiers + 1);
    expect(w.money).toBe(money - price('yard-tier-1'));
    expect(w.ledger.filter((e) => e.kind === 'upgrade').reduce((n, e) => n + e.amount, 0)).toBe(
      -price('yard-tier-1'),
    );
    expect(applyCommand(w, { type: 'buyUpgrade', upgradeId: 'yard-tier-1' }).ok).toBe(false);
    expect(applyCommand(w, { type: 'buyUpgrade', upgradeId: 'nope' }).ok).toBe(false);
    const poor: World = equippedTerminal(1).w;
    poor.money = 1;
    expect(applyCommand(poor, { type: 'buyUpgrade', upgradeId: 'hmc-speed-1' })).toEqual({
      ok: false,
      reason: 'Uang tidak cukup.',
    });
  });

  it('makes HMC lifts 20% faster', () => {
    const { hmc } = equippedTerminal(1);
    expect(firstLiftS(false)).toBe(liftS(hmc));
    expect(firstLiftS(true)).toBe(Math.round(liftS(hmc) / 1.2));
  });
});
