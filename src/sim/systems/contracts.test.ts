import { describe, expect, it } from 'vitest';
import { SECONDS_PER_HOUR } from '../../shared/time';
import type { Container, Contract, ContractOffer, LedgerKind } from '../../shared/types';
import { teu } from '../../shared/units';
import prices from '../../data/prices.json';
import rules from '../../data/rules.json';
import lines from '../../data/shipping-lines.json';
import { stepWorld } from '../clock';
import { runTo, runUntil, seaWorld } from '../testing/terminal';
import { createWorld, FIRST_OFFER_AT, type World } from '../world';
import {
  acceptContract,
  contracts,
  contractsView,
  HISTORY_SHOWN,
  latePenalty,
  makeOffer,
  offerGapS,
  rejectContract,
  slaFor,
} from './contracts';
import { earnStevedoring } from './economy';
import { MAX_ANCHOR_WAIT_S, spawnShip } from './ships';

const H = SECONDS_PER_HOUR;
const R = rules.contracts;

const total = (w: World, kind: LedgerKind) =>
  w.ledger.filter((e) => e.kind === kind).reduce((n, e) => n + e.amount, 0);

/** Accepts an offer and returns its contract. */
function accept(w: World, offer: ContractOffer): Contract {
  const result = acceptContract(w, offer.id);
  if (!result.ok) throw new Error(result.reason);
  return w.contracts.active.find((c) => c.id === offer.id)!;
}

const containersOf = (w: World, contractId: number): Container[] =>
  [...w.containers.values()].filter((c) => c.contractId === contractId);

describe('offers', () => {
  it('come rarely at reputation 0 and more often at 100', () => {
    expect(offerGapS(0)).toBe(R.offerGapH.max * H);
    expect(offerGapS(100)).toBe(R.offerGapH.min * H);
    expect(offerGapS(50)).toBe(((R.offerGapH.min + R.offerGapH.max) / 2) * H);
    expect(offerGapS(-10)).toBe(offerGapS(0));
    expect(offerGapS(150)).toBe(offerGapS(100));
  });

  it('the first comes at FIRST_OFFER_AT, the next one gap later', () => {
    const w = seaWorld();
    runTo(w, FIRST_OFFER_AT);
    expect(w.contracts.offers).toHaveLength(0);
    stepWorld(w);
    expect(w.contracts.offers).toHaveLength(1);
    expect(w.events).toContainEqual({ type: 'contractOffer', offerId: w.contracts.offers[0]!.id });
    const gap = w.contracts.nextOfferAt - FIRST_OFFER_AT;
    const base = offerGapS(w.reputation); // a new game starts at rules.json reputation.start
    expect(gap).toBeGreaterThanOrEqual(base * (1 - R.offerGapJitter) - 1);
    expect(gap).toBeLessThanOrEqual(base * (1 + R.offerGapJitter) + 1);
  });

  it('do not come on a map without a shipping lane', () => {
    const w = createWorld({ mapId: 'no-such-map', mode: 'sandbox', seed: 1 });
    runTo(w, FIRST_OFFER_AT + 10);
    expect(w.contracts.offers).toHaveLength(0);
    expect(w.contracts.nextOfferAt).toBeGreaterThan(FIRST_OFFER_AT);
  });

  it('hold the terms of their line, tariff, SLA, and penalties', () => {
    const w = seaWorld();
    for (let i = 0; i < 30; i++) {
      const o = makeOffer(w);
      const line = lines.lines.find((l) => l.id === o.lineId)!;
      expect(o.classId).toBe(R.shipClassId);
      expect(o.importTeu).toBeGreaterThanOrEqual(line.importTeu.min);
      expect(o.importTeu).toBeLessThanOrEqual(line.importTeu.max);
      expect(o.exportTeu).toBeGreaterThanOrEqual(line.exportTeu.min);
      expect(o.exportTeu).toBeLessThanOrEqual(line.exportTeu.max);
      for (const size of [20, 40] as const) {
        const base = prices.tariffs.stevedoringPerBox[size];
        expect(o.stevedoringPerBox[size] % 1000).toBe(0);
        expect(o.stevedoringPerBox[size]).toBeGreaterThanOrEqual(
          base * prices.contracts.rateFactor.min - 500,
        );
        expect(o.stevedoringPerBox[size]).toBeLessThanOrEqual(
          base * prices.contracts.rateFactor.max + 500,
        );
      }
      expect(o.sla.maxWaitS % H).toBe(0);
      expect(o.sla.maxWaitS).toBeGreaterThanOrEqual(R.slaWaitH.min * H);
      expect(o.sla.maxWaitS).toBeLessThanOrEqual(R.slaWaitH.max * H);
      expect(o.sla.maxBerthS).toBe(slaFor(o.importTeu, o.exportTeu, 0).maxBerthS);
      expect(o.arriveAt - w.gameTime).toBeGreaterThanOrEqual(R.arriveAfterH.min * H);
      expect(o.arriveAt - w.gameTime).toBeLessThanOrEqual(R.arriveAfterH.max * H);
      expect(o.expiresAt).toBe(Math.min(o.offeredAt + R.offerValidH * H, o.arriveAt));
      expect(o.latePenaltyPerHour).toBe(prices.contracts.latePenaltyPerHour);
      expect(o.missPenalty).toBe((o.importTeu + o.exportTeu) * prices.contracts.missPenaltyPerTeu);
    }
    // No ship name yet: it comes at acceptance (sim/naming.ts).
    for (const o of w.contracts.offers) expect(o).not.toHaveProperty('shipName');
  });

  it('are the same for the same seed', () => {
    const a = seaWorld();
    const b = seaWorld();
    expect([makeOffer(a), makeOffer(a)]).toEqual([makeOffer(b), makeOffer(b)]);
  });

  it('no new one while maxOpenOffers wait', () => {
    const w = seaWorld();
    for (let i = 0; i < R.maxOpenOffers; i++) makeOffer(w);
    w.contracts.nextOfferAt = w.gameTime;
    stepWorld(w);
    expect(w.contracts.offers).toHaveLength(R.maxOpenOffers);
    expect(w.contracts.nextOfferAt).toBeGreaterThan(w.gameTime);
  });

  it('expire without penalty when not answered', () => {
    const w = seaWorld();
    const o = makeOffer(w);
    runTo(w, o.expiresAt);
    expect(w.contracts.offers).toContain(o);
    stepWorld(w);
    expect(w.contracts.offers).not.toContain(o);
    expect(total(w, 'penalty')).toBe(0);
    expect(acceptContract(w, o.id)).toEqual({ ok: false, reason: expect.any(String) });
  });

  it('can be rejected, once', () => {
    const w = seaWorld();
    const o = makeOffer(w);
    expect(rejectContract(w, o.id)).toEqual({ ok: true });
    expect(w.contracts.offers).toHaveLength(0);
    expect(rejectContract(w, o.id).ok).toBe(false);
    expect(w.contracts.active).toHaveLength(0);
  });
});

describe('an accepted contract', () => {
  it('books the exports on the kept ship id, their trucks before the ship', () => {
    const w = seaWorld();
    const o = makeOffer(w, 30 * H);
    const c = accept(w, o);
    expect(c.id).toBe(o.id);
    expect(c.arrived).toBe(false);
    expect(w.contracts.offers).toHaveLength(0);
    expect(w.ships.some((s) => s.id === c.shipId)).toBe(false);
    const exports = containersOf(w, c.id);
    expect(exports.reduce((n, e) => n + teu(e.size), 0)).toBe(c.exportTeu);
    expect(exports.every((e) => e.flow === 'export' && e.loc.at === 'outside')).toBe(true);
    const jobs = w.jobs.filter((j) => j.kind === 'receive');
    expect(jobs).toHaveLength(exports.length);
    for (const j of jobs) {
      expect(j.shipId).toBe(c.shipId);
      expect(j.startAt).toBeGreaterThanOrEqual(c.arriveAt - R.exportsBeforeH.max * H);
      expect(j.startAt).toBeLessThanOrEqual(c.arriveAt - R.exportsBeforeH.min * H);
    }
  });

  it('brings its ship at arriveAt with its imports; its exports wait for it', () => {
    const w = seaWorld();
    const c = accept(w, makeOffer(w, 2 * H));
    const exports = containersOf(w, c.id).length;
    runTo(w, c.arriveAt);
    expect(w.ships).toHaveLength(0);
    // No gate here: the export trucks cannot come, and the jobs are not dropped.
    expect(containersOf(w, c.id)).toHaveLength(exports);
    stepWorld(w);
    const ship = w.ships[0]!;
    expect(ship).toMatchObject({
      id: c.shipId,
      name: c.shipName,
      lineId: c.lineId,
      classId: c.classId,
      contractId: c.id,
      state: 'approaching',
    });
    expect(c.arrived).toBe(true);
    const imports = containersOf(w, c.id).filter((x) => x.flow === 'import');
    expect(imports.every((x) => x.loc.at === 'ship' && x.loc.shipId === ship.id)).toBe(true);
    expect(imports.reduce((n, x) => n + teu(x.size), 0)).toBe(c.importTeu);
  });

  it('pays its own stevedoring tariff', () => {
    const w = seaWorld();
    const o = makeOffer(w, 2 * H);
    o.stevedoringPerBox = { 20: 2_000_000, 40: 3_000_000 };
    const c = accept(w, o);
    const box = containersOf(w, c.id).find((x) => x.size === 40) ?? containersOf(w, c.id)[0]!;
    earnStevedoring(w, box);
    expect(total(w, 'stevedoring')).toBe(c.stevedoringPerBox[box.size]);
    // Without a contract: the usual tariff.
    earnStevedoring(w, { ...box, contractId: 0 });
    expect(total(w, 'stevedoring')).toBe(
      c.stevedoringPerBox[box.size] + prices.tariffs.stevedoringPerBox[box.size],
    );
  });
});

describe('SLA and penalties', () => {
  it('a penalty per started hour over each limit', () => {
    const terms = { sla: { maxWaitS: 4 * H, maxBerthS: 10 * H }, latePenaltyPerHour: 100 };
    expect(latePenalty(terms, 4 * H, 10 * H)).toEqual({ waitOverS: 0, berthOverS: 0, penalty: 0 });
    expect(latePenalty(terms, 4 * H + 1, 10 * H)).toEqual({
      waitOverS: 1,
      berthOverS: 0,
      penalty: 100,
    });
    expect(latePenalty(terms, 6 * H, 12 * H + 30)).toEqual({
      waitOverS: 2 * H,
      berthOverS: 2 * H + 30,
      penalty: 500,
    });
  });

  it('the SLA berth time grows with the TEU, in whole hours', () => {
    const sla = slaFor(40, 25, 5);
    expect(sla.maxWaitS).toBe(5 * H);
    expect(sla.maxBerthS).toBe(Math.ceil(R.slaBerthBaseH + R.slaBerthPerTeuH * 65) * H);
  });

  /** A contract whose ship was just pulled off the quay after waiting waitedS and lying berthS. */
  function servedContract(waitedS: number, berthS: number): { w: World; c: Contract } {
    const w = seaWorld();
    const c = accept(w, makeOffer(w, 0));
    contracts(w); // the ship comes in
    const ship = w.ships.find((s) => s.id === c.shipId)!;
    ship.state = 'departing';
    ship.waitedS = waitedS;
    w.visits.push({
      shipId: ship.id,
      name: ship.name,
      lineId: ship.lineId,
      contractId: c.id,
      waitedS,
      berthS,
      discharged: 0,
      loaded: 0,
      cranes: [],
      leftBerthAt: w.gameTime,
    });
    return { w, c };
  }

  it('a ship served within the SLA closes its contract as met, without penalty', () => {
    const { w, c } = servedContract(H, 2 * H);
    contracts(w);
    expect(w.contracts.active).toHaveLength(0);
    expect(w.contracts.history).toEqual([
      {
        id: c.id,
        lineId: c.lineId,
        shipName: c.shipName,
        shipId: c.shipId,
        outcome: 'met',
        waitedS: H,
        berthS: 2 * H,
        waitOverS: 0,
        berthOverS: 0,
        weatherS: 0,
        penalty: 0,
        closedAt: w.gameTime,
      },
    ]);
    expect(total(w, 'penalty')).toBe(0);
  });

  it('a ship served late closes its contract as late, with the penalty in the ledger', () => {
    const { w, c } = servedContract(0, 0);
    const waitedS = c.sla.maxWaitS + 90 * 60; // 1.5 h over: 2 started hours
    const berthS = c.sla.maxBerthS + 10; // 1 started hour
    w.visits[0]!.waitedS = waitedS;
    w.visits[0]!.berthS = berthS;
    const money = w.money;
    contracts(w);
    const record = w.contracts.history[0]!;
    expect(record).toMatchObject({ outcome: 'late', waitOverS: 90 * 60, berthOverS: 10 });
    expect(record.penalty).toBe(3 * c.latePenaltyPerHour);
    expect(total(w, 'penalty')).toBe(-record.penalty);
    expect(w.money).toBe(money - record.penalty);
  });

  it('a ship that waits too long leaves: the contract is missed, its exports dropped', () => {
    const w = seaWorld();
    const c = accept(w, makeOffer(w, H));
    runUntil(w, () => w.ships[0]?.state === 'anchored');
    const ship = w.ships[0]!;
    const money = w.money;
    runUntil(w, () => w.contracts.history.length > 0, MAX_ANCHOR_WAIT_S + 10);
    expect(ship.leftAngry).toBe(true);
    expect(w.contracts.active).toHaveLength(0);
    const record = w.contracts.history[0]!;
    expect(record).toMatchObject({ outcome: 'missed', penalty: c.missPenalty, berthS: 0 });
    expect(record.waitedS).toBe(MAX_ANCHOR_WAIT_S + 1);
    expect(record.waitOverS).toBe(record.waitedS - c.sla.maxWaitS);
    expect(w.money).toBe(money - c.missPenalty);
    // The ship left tired of waiting: the reputation drops in the same step (systems/reputation.ts).
    expect(w.reputation).toBe(rules.reputation.start + rules.reputation.contractMissed);
    // The exports still at their shippers go (the jobs are checked every few seconds).
    runTo(w, w.gameTime + 10);
    expect(containersOf(w, c.id).filter((x) => x.flow === 'export')).toHaveLength(0);
  });

  it('the contract screen shows the last closed contracts, newest first', () => {
    const w = seaWorld();
    for (let i = 0; i < HISTORY_SHOWN + 3; i++) {
      w.contracts.history.push({
        id: i + 1,
        lineId: 'lembayung',
        shipName: `MV ${i}`,
        shipId: 100 + i,
        outcome: 'met',
        waitedS: 0,
        berthS: 0,
        waitOverS: 0,
        berthOverS: 0,
        weatherS: 0,
        penalty: 0,
        closedAt: i,
      });
    }
    const view = contractsView(w);
    expect(view.history).toHaveLength(HISTORY_SHOWN);
    expect(view.history[0]!.id).toBe(HISTORY_SHOWN + 3);
  });

  it('a ship from an old save without a contract never closes anything', () => {
    const w = seaWorld();
    const ship = spawnShip(w, {
      classId: 'feeder-1700',
      lineId: 'lembayung',
      name: 'MV Lama',
      contractId: 0,
    });
    expect(typeof ship).not.toBe('string');
    contracts(w);
    expect(w.contracts.history).toHaveLength(0);
  });
});
