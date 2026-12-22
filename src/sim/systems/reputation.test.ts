import { describe, expect, it } from 'vitest';
import { addGameMonths, SECONDS_PER_DAY } from '../../shared/time';
import type { SimEvent } from '../../shared/protocol';
import type { ContractOutcome, FaultKind, GameMode, Unit } from '../../shared/types';
import rulesJson from '../../data/rules.json';
import { stepWorld } from '../clock';
import { applyCommand } from '../commands';
import { buildSnapshot } from '../snapshot';
import { createWorld, type World } from '../world';
import { post } from './economy';
import { fail } from './maintenance';
import { clampReputation, licenseRevokeAt, reputation, reputationChange } from './reputation';
import { newUnitName } from '../naming';

const R = rulesJson.reputation;
const START = rulesJson.startDate;

function world(mode: GameMode = 'career'): World {
  return createWorld({ mapId: 'test', mode, seed: 1 });
}

/** A contract closed now with this outcome (as systems/contracts.ts writes it). */
function closeContract(w: World, outcome: ContractOutcome): void {
  w.contracts.history.push({
    id: w.nextId++,
    lineId: 'lembayung',
    shipName: 'MV Uji',
    shipId: w.nextId++,
    outcome,
    waitedS: 0,
    berthS: 0,
    waitOverS: 0,
    berthOverS: 0,
    weatherS: 0,
    penalty: 0,
    closedAt: w.gameTime,
  });
}

/** A unit at the terminal that has a fault now (systems/maintenance.ts fail). */
function faultNow(w: World, kind: FaultKind): void {
  const u: Unit = {
    id: w.nextId++,
    equipmentId: 'terminal-truck',
    ...newUnitName(w, 'terminal-truck'),
    state: 'idle',
    pos: { x: 0, z: 0 },
    heading: 0,
    condition: 0.5,
    hoursUsed: 0,
    boughtAt: 0,
  };
  w.units.push(u);
  fail(w, u, kind);
}

const eventsOf = (w: World, type: SimEvent['type']) => w.events.filter((e) => e.type === type);

describe('reputation points', () => {
  it('a new game starts at rules.json reputation.start, not low', () => {
    const w = world();
    expect(w.reputation).toBe(R.start);
    expect(R.start).toBeGreaterThanOrEqual(R.warnBelow);
    expect(licenseRevokeAt(w)).toBeNull();
  });

  it('goes up for a contract within its SLA, down when late, more when the ship left', () => {
    const w = world();
    closeContract(w, 'met');
    reputation(w);
    expect(w.reputation).toBe(R.start + R.contractMet);
    w.gameTime++;
    closeContract(w, 'late');
    reputation(w);
    expect(w.reputation).toBe(R.start + R.contractMet + R.contractLate);
    w.gameTime++;
    closeContract(w, 'missed');
    reputation(w);
    expect(w.reputation).toBe(R.start + R.contractMet + R.contractLate + R.contractMissed);
    expect(R.contractMet).toBeGreaterThan(0);
    expect(R.contractMissed).toBeLessThan(R.contractLate);
    expect(R.contractLate).toBeLessThan(0);
  });

  it('goes down for a breakdown, more for a work accident', () => {
    const w = world();
    faultNow(w, 'breakdown');
    expect(reputationChange(w)).toBe(R.breakdown);
    faultNow(w, 'accident');
    expect(reputationChange(w)).toBe(R.breakdown + R.accident);
    reputation(w);
    expect(w.reputation).toBe(R.start + R.breakdown + R.accident);
    expect(R.accident).toBeLessThan(R.breakdown);
    expect(R.breakdown).toBeLessThan(0);
  });

  it('counts each record once: only those of this step', () => {
    const w = world();
    closeContract(w, 'missed');
    faultNow(w, 'accident');
    stepWorld(w); // the step of the records
    const after = w.reputation;
    expect(after).toBe(R.start + R.contractMissed + R.accident);
    for (let i = 0; i < 10; i++) stepWorld(w);
    expect(w.reputation).toBe(after);
  });

  it('stays within 0..100', () => {
    expect(clampReputation(-5)).toBe(0);
    expect(clampReputation(130)).toBe(100);
    const w = world();
    w.reputation = 99;
    closeContract(w, 'met');
    reputation(w);
    expect(w.reputation).toBe(100);
    w.reputation = 2;
    closeContract(w, 'missed');
    reputation(w);
    expect(w.reputation).toBe(0);
  });

  it('moves the same in Sandbox', () => {
    const w = world('sandbox');
    closeContract(w, 'late');
    faultNow(w, 'breakdown');
    reputation(w);
    expect(w.reputation).toBe(R.start + R.contractLate + R.breakdown);
  });
});

describe('Career: low reputation', () => {
  /** A Career world whose reputation is low from gameTime 0. */
  function lowWorld(): World {
    const w = world();
    w.reputation = R.warnBelow - 1;
    reputation(w);
    return w;
  }

  it('warns the first time it goes below the line', () => {
    const w = world();
    w.reputation = R.warnBelow;
    reputation(w);
    expect(eventsOf(w, 'reputationWarning')).toHaveLength(0);
    w.reputation = R.warnBelow - 0.5;
    w.gameTime = 1000;
    reputation(w);
    expect(w.events).toContainEqual({
      type: 'reputationWarning',
      value: R.warnBelow - 0.5,
      monthsLow: 0,
    });
    expect(w.reputationLowSince).toBe(1000);
    expect(licenseRevokeAt(w)).toBe(addGameMonths(1000, R.loseAfterMonths, START));
    // Not again in the next steps of the same month.
    w.events = [];
    for (let t = 1001; t < 1100; t++) {
      w.gameTime = t;
      reputation(w);
    }
    expect(w.events).toHaveLength(0);
  });

  it('reminds every game month, and revokes the license after loseAfterMonths months', () => {
    const w = lowWorld();
    expect(R.loseAfterMonths).toBe(3);
    w.events = [];
    for (let m = 1; m < R.loseAfterMonths; m++) {
      const due = addGameMonths(0, m, START);
      w.gameTime = due - 1;
      reputation(w);
      expect(w.events).toHaveLength(0);
      w.gameTime = due;
      reputation(w);
      expect(w.events).toEqual([
        { type: 'reputationWarning', value: R.warnBelow - 1, monthsLow: m },
      ]);
      w.events = [];
    }
    w.speed = 300;
    w.gameTime = addGameMonths(0, R.loseAfterMonths, START) - 1;
    reputation(w);
    expect(w.gameOver).toBeNull();
    w.gameTime++;
    reputation(w);
    expect(w.gameOver).toBe('reputation');
    expect(w.events).toEqual([{ type: 'gameOver', reason: 'reputation' }]);
    expect(w.speed).toBe(0);
    // 3 calendar months from 1 Jan: 1 Apr, so 90 days (2027 is no leap year).
    expect(w.gameTime).toBe(90 * SECONDS_PER_DAY);
  });

  it('going back above the line ends the streak: the next drop starts from zero', () => {
    const w = lowWorld();
    w.gameTime = addGameMonths(0, 2, START) + 10; // two reminders due
    reputation(w);
    expect(w.reputationWarnedMonths).toBe(1);
    w.reputation = R.warnBelow;
    reputation(w);
    expect(w.reputationLowSince).toBeNull();
    expect(w.reputationWarnedMonths).toBe(0);
    expect(licenseRevokeAt(w)).toBeNull();
    // Low again: a new first warning, and three whole months again.
    const again = w.gameTime + 100;
    w.gameTime = again;
    w.reputation = R.warnBelow - 5;
    w.events = [];
    reputation(w);
    expect(w.events).toEqual([{ type: 'reputationWarning', value: R.warnBelow - 5, monthsLow: 0 }]);
    w.gameTime = addGameMonths(again, R.loseAfterMonths, START) - 1;
    for (let i = 0; i < R.loseAfterMonths; i++) reputation(w); // catch up the reminders
    expect(w.gameOver).toBeNull();
  });

  it('a lost game refuses every command and is not checked again', () => {
    const w = lowWorld();
    w.gameTime = addGameMonths(0, R.loseAfterMonths, START);
    for (let i = 0; i < R.loseAfterMonths; i++) reputation(w);
    expect(w.gameOver).toBe('reputation');
    expect(applyCommand(w, { type: 'setSpeed', speed: 1 })).toEqual({
      ok: false,
      reason: 'Permainan sudah berakhir. Mulai game baru.',
    });
    expect(w.speed).toBe(0);
    w.events = [];
    w.money = -1;
    reputation(w);
    expect(w.events).toHaveLength(0);
    expect(w.gameOver).toBe('reputation');
  });

  it('the snapshot carries the revoke date and the game over', () => {
    const w = lowWorld();
    expect(buildSnapshot(w)).toMatchObject({
      licenseRevokeAt: addGameMonths(0, R.loseAfterMonths, START),
      gameOver: null,
    });
    w.gameTime = addGameMonths(0, R.loseAfterMonths, START);
    for (let i = 0; i < R.loseAfterMonths; i++) reputation(w);
    expect(buildSnapshot(w).gameOver).toBe('reputation');
  });
});

describe('Career: bankrupt', () => {
  it('is lost when the money goes below 0', () => {
    const w = world();
    w.money = 1_000_000;
    w.speed = 1;
    post(w, 'penalty', -1_000_000);
    reputation(w);
    expect(w.gameOver).toBeNull(); // exactly 0 is not bankrupt
    post(w, 'operations', -1);
    stepWorld(w);
    expect(w.gameOver).toBe('bankrupt');
    expect(w.events).toContainEqual({ type: 'gameOver', reason: 'bankrupt' });
    expect(w.speed).toBe(0);
  });
});

describe('Sandbox', () => {
  it('cannot be lost: no warning, no license revoked, no bankruptcy', () => {
    const w = world('sandbox');
    w.reputation = 0;
    w.money = -5;
    for (const m of [0, 1, 2, 3, 6, 12]) {
      w.gameTime = addGameMonths(0, m, START);
      reputation(w);
    }
    expect(w.gameOver).toBeNull();
    expect(w.reputationLowSince).toBeNull();
    expect(licenseRevokeAt(w)).toBeNull();
    expect(w.events).toHaveLength(0);
  });

  it('the money never changes, but every amount is in the ledger, fines too', () => {
    const w = world('sandbox');
    const money = w.money;
    post(w, 'penalty', -2_000_000);
    post(w, 'stevedoring', 500_000);
    expect(w.money).toBe(money);
    expect(w.ledger).toEqual([
      { day: 0, kind: 'penalty', amount: -2_000_000 },
      { day: 0, kind: 'stevedoring', amount: 500_000 },
    ]);
    faultNow(w, 'accident');
    expect(w.money).toBe(money);
    expect(w.ledger.find((e) => e.kind === 'penalty')!.amount).toBeLessThan(-2_000_000);
  });

  it('buys without enough money: the money is unlimited', () => {
    const w = world('sandbox');
    w.money = 0;
    expect(applyCommand(w, { type: 'buyEquipment', equipmentId: 'hmc-lhm-420', count: 3 })).toEqual(
      { ok: true, id: expect.any(Number) },
    );
    expect(w.money).toBe(0);
    const career = world('career');
    career.money = 0;
    expect(
      applyCommand(career, { type: 'buyEquipment', equipmentId: 'hmc-lhm-420', count: 3 }).ok,
    ).toBe(false);
  });
});
