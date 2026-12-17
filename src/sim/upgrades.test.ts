import { describe, expect, it } from 'vitest';
import { equipmentPrice } from '../shared/prices';
import { applyCommand } from './commands';
import { PRICES } from './prices';
import { liftS, speedMs } from './rail';
import { addTug, dispatchTug } from './systems/tugs';
import { vehicleSpec } from './systems/vehicles';
import { topTier } from './systems/yard';
import {
  addUnit,
  berthedShip,
  equippedTerminal,
  incomingShip,
  runUntil,
  terminal,
} from './testing/terminal';
import { unitSpeedFactor, unitUpgradeCost, UNIT_UPGRADE } from './upgrades';
import { stepWorld } from './clock';
import type { World } from './world';

const upgradeUnit = (w: World, unitId: number) => applyCommand(w, { type: 'upgradeUnit', unitId });
const upgradeTerminal = (w: World, upgradeId: string) =>
  applyCommand(w, { type: 'upgradeTerminal', upgradeId });
const spentOnUpgrades = (w: World) =>
  -w.ledger.filter((e) => e.kind === 'upgrade').reduce((n, e) => n + e.amount, 0);

/** Game seconds of the first lift an HMC starts for a berthed ship, at this upgrade level. */
function firstLiftS(level: number): number {
  const { w, hmc } = equippedTerminal(1);
  for (let i = 0; i < level; i++) expect(upgradeUnit(w, hmc.id).ok).toBe(true);
  berthedShip(w, 2);
  const lifting = () => w.jobs.find((j) => j.craneId === hmc.id && j.liftUntil !== undefined);
  runUntil(w, () => lifting() !== undefined);
  return lifting()!.liftUntil! - (w.gameTime - 1); // set during the step just run
}

describe('unit upgrade', () => {
  it('goes level by level, priced as a share of the unit, paid through the ledger', () => {
    const { w, hmc } = equippedTerminal(1);
    const price = equipmentPrice(PRICES, hmc.equipmentId).price;
    const shares = PRICES.upgrades.unitSpeedPriceShare;
    const money = w.money;
    let paid = 0;
    UNIT_UPGRADE.levels.forEach((level, i) => {
      const cost = Math.round((price * shares[i]!) / 1e6) * 1e6;
      expect(unitUpgradeCost(hmc)).toBe(cost);
      expect(upgradeUnit(w, hmc.id)).toEqual({ ok: true });
      paid += cost;
      expect(hmc.speedLevel).toBe(i + 1);
      expect(unitSpeedFactor(hmc)).toBe(level.speedFactor);
    });
    expect(w.money).toBe(money - paid);
    expect(spentOnUpgrades(w)).toBe(paid);
    expect(unitUpgradeCost(hmc)).toBeNull();
    expect(upgradeUnit(w, hmc.id)).toEqual({
      ok: false,
      reason: 'Alat ini sudah di tingkat upgrade tertinggi.',
    });
  });

  it('refuses a unit that is not there, still on its way, or with too little money', () => {
    const { w, trucks } = equippedTerminal(1);
    expect(upgradeUnit(w, 9999).ok).toBe(false);
    trucks[0]!.state = 'delivering';
    expect(upgradeUnit(w, trucks[0]!.id).ok).toBe(false);
    trucks[0]!.state = 'idle';
    w.money = 1;
    expect(upgradeUnit(w, trucks[0]!.id)).toEqual({ ok: false, reason: 'Uang tidak cukup.' });
    expect(trucks[0]!.speedLevel).toBeUndefined();
  });

  it('makes an HMC lift faster, level by level', () => {
    const { hmc } = equippedTerminal(1);
    const base = liftS(hmc);
    expect(firstLiftS(0)).toBe(base);
    expect(firstLiftS(1)).toBe(Math.round(base / UNIT_UPGRADE.levels[0]!.speedFactor));
    expect(firstLiftS(3)).toBe(Math.round(base / UNIT_UPGRADE.levels[2]!.speedFactor));
  });

  it('makes a yard machine move faster, and only the unit upgraded', () => {
    const { w, stacker } = equippedTerminal(1);
    const other = addUnit(w, stacker.equipmentId, stacker.pos, stacker.post);
    const base = speedMs(stacker);
    expect(upgradeUnit(w, stacker.id).ok).toBe(true);
    expect(upgradeUnit(w, stacker.id).ok).toBe(true);
    expect(speedMs(stacker)).toBeCloseTo(base * UNIT_UPGRADE.levels[1]!.speedFactor, 9);
    expect(speedMs(other)).toBe(base);
  });

  it('makes a land unit drive faster on the road, also one already driving', () => {
    const { w, hmc, yardId } = equippedTerminal(0);
    // A new reach stacker on the quay, posted to the yard: it drives there by road.
    const unit = addUnit(w, 'reach-stacker-45', hmc.pos);
    const base = vehicleSpec(unit.equipmentId).topSpeedMs;
    expect(upgradeUnit(w, unit.id).ok).toBe(true);
    const post = { at: 'yard' as const, blockId: yardId };
    expect(applyCommand(w, { type: 'assignUnit', unitId: unit.id, post }).ok).toBe(true);
    runUntil(w, () => w.vehicles.some((v) => v.id === unit.id), 600);
    const v = w.vehicles.find((x) => x.id === unit.id)!;
    expect(v.topSpeedMs).toBeCloseTo(base * UNIT_UPGRADE.levels[0]!.speedFactor, 9);
    // Upgraded while driving: faster at once.
    expect(upgradeUnit(w, unit.id).ok).toBe(true);
    expect(v.topSpeedMs).toBeCloseTo(base * UNIT_UPGRADE.levels[1]!.speedFactor, 9);
  });

  it('makes a tugboat sail faster', () => {
    const sailed = (level: number) => {
      const { w } = terminal();
      const ship = incomingShip(w, 0);
      const tug = addTug(w);
      if (typeof tug === 'string') throw new Error(tug);
      for (let i = 0; i < level; i++) expect(upgradeUnit(w, tug.id).ok).toBe(true);
      runUntil(w, () => ship.state === 'anchored');
      expect(dispatchTug(w, ship.id).ok).toBe(true);
      const from = { ...tug.pos };
      for (let i = 0; i < 10; i++) stepWorld(w);
      return Math.hypot(tug.pos.x - from.x, tug.pos.z - from.z);
    };
    expect(sailed(3)).toBeCloseTo(sailed(0) * UNIT_UPGRADE.levels[2]!.speedFactor, 6);
  });
});

describe('terminal upgrade', () => {
  it('stacks every yard block higher, level by level, at the prices of prices.json', () => {
    const { w, yardId } = equippedTerminal(1);
    const tiers = topTier(w, yardId);
    const prices = PRICES.upgrades.terminal.yardTier!;
    expect(upgradeTerminal(w, 'yardTier')).toEqual({ ok: true });
    expect(topTier(w, yardId)).toBe(tiers + 1);
    expect(upgradeTerminal(w, 'yardTier')).toEqual({ ok: true });
    expect(topTier(w, yardId)).toBe(tiers + 2);
    expect(spentOnUpgrades(w)).toBe(prices[0]! + prices[1]!);
    expect(w.upgrades).toEqual({ yardTier: 2 });
    expect(upgradeTerminal(w, 'yardTier').ok).toBe(false); // no level left
    expect(upgradeTerminal(w, 'nope').ok).toBe(false);
  });
});
