// A quay that never got its HMC (GDD 3.4.5): a contract accepted while the
// HMC is still on its way, at a terminal with one 300 m quay. The ship of
// the contract waits at the anchorage (not at the quay with no HMC), the
// carrier with the HMC takes the quay first, and the ship is served once
// the HMC is posted. An old save where the ship already lies at the quay
// with no HMC gets loose: a tugboat tows it back to the anchorage.
import { describe, expect, it } from 'vitest';
import { SECONDS_PER_HOUR } from '../src/shared/time';
import type { Ship, Unit } from '../src/shared/types';
import { equipmentItem } from '../src/sim/equipment';
import { loadWorld, saveWorld } from '../src/sim/save/serialize';
import { acceptContract, makeOffer } from '../src/sim/systems/contracts';
import { buyEquipment, leadS } from '../src/sim/systems/deliveries';
import { shipWork } from '../src/sim/systems/jobs';
import { MAX_ANCHOR_WAIT_S, shipViews } from '../src/sim/systems/ships';
import { NO_HMC, addTug, fetchHeld } from '../src/sim/systems/tugs';
import { assignUnit } from '../src/sim/systems/units';
import { stepWorld } from '../src/sim/clock';
import {
  equippedTerminal,
  exportTerminal,
  incomingShip,
  runUntil,
} from '../src/sim/testing/terminal';
import type { World } from '../src/sim/world';

const HOUR = SECONDS_PER_HOUR;
const HMC = 'hmc-lhm-420';

const carrier = (w: World): Ship | undefined => w.ships.find((s) => s.cargo);
const newHmc = (w: World): Unit | undefined =>
  w.units.find((u) => u.kind === 'hmc' && u.post === undefined);

function buyHmc(w: World): void {
  const r = buyEquipment(w, HMC, 1);
  if (!r.ok) throw new Error(r.reason);
}

/** Posts the HMC the carrier put on the quay to that quay. */
function postNewHmc(w: World, quayId: number): void {
  runUntil(w, () => newHmc(w) !== undefined, 50_000);
  expect(assignUnit(w, newHmc(w)!.id, { at: 'quay', quayId })).toEqual({ ok: true });
}

describe('a quay with no HMC yet (GDD 3.4.5)', () => {
  it('a contract accepted while the HMC is shipped: the ship waits, the HMC comes, the ship is served', () => {
    const t = exportTerminal(3);
    const { w, quayId } = t;
    w.units = w.units.filter((u) => u !== t.hmc); // no HMC yet: it is bought now
    addTug(w);
    buyHmc(w);
    // The ship comes 3 hours before the carrier sets off.
    const offer = makeOffer(w, leadS(equipmentItem(HMC)!) - 3 * HOUR);
    offer.importTeu = 8;
    offer.exportTeu = 6;
    offer.sla = { maxWaitS: 24 * HOUR, maxBerthS: 100 * HOUR };
    expect(acceptContract(w, offer.id).ok).toBe(true);
    const contract = w.contracts.active[0]!;

    runUntil(w, () => w.ships.some((s) => s.contractId === contract.id && s.state === 'anchored'));
    const ship = w.ships.find((s) => s.contractId === contract.id)!;
    // Not fetched to the quay with no HMC: it says why.
    stepWorld(w);
    expect(ship.state).toBe('anchored');
    expect(ship.tugId).toBeUndefined();
    expect(fetchHeld(w, ship)).toBe(NO_HMC);

    // The carrier takes the quay; the ship still waits.
    runUntil(w, () => carrier(w)?.state === 'berthed');
    expect(carrier(w)!.berthId).toBe(quayId);
    expect(ship.state).toBe('anchored');

    postNewHmc(w, quayId);
    runUntil(w, () => w.contracts.history.length > 0, 400_000);
    const record = w.contracts.history[0]!;
    expect(record.id).toBe(contract.id);
    expect(record.shipId).toBe(ship.id);
    expect(record.outcome).not.toBe('missed');
    expect(ship.leftAngry).toBeUndefined();
    expect(w.visits.at(-1)).toMatchObject({ shipId: ship.id, contractId: contract.id });
    expect(w.visits.at(-1)!.discharged).toBeGreaterThan(0);
  });

  it('an old save with a ship at the quay with no HMC: towed back to the anchorage for the carrier', () => {
    const t = equippedTerminal(2);
    const { w, quayId } = t;
    addTug(w);
    const ship = incomingShip(w, 8);
    // As an old game did: the ship is towed in, and the quay has no HMC.
    runUntil(w, () => ship.state === 'towing');
    w.units = w.units.filter((u) => u !== t.hmc);
    runUntil(w, () => ship.state === 'berthed');
    expect(w.jobs.some((j) => j.shipId === ship.id && j.kind === 'discharge')).toBe(true);
    buyHmc(w);
    runUntil(w, () => carrier(w)?.state === 'anchored', 300_000);
    // Nothing moves until the carrier waits: it was stuck like this.
    expect(ship.state).toBe('berthed');

    // Saved as version 27 and loaded.
    const save = JSON.parse(saveWorld(w, 'now'));
    save.version = 27;
    const l = loadWorld(JSON.stringify(save));
    const s = l.ships.find((x) => x.id === ship.id)!;
    const firstWait = s.waitedS!;

    runUntil(l, () => s.tugId !== undefined, 10);
    const view = () => shipViews(l, shipWork(l)).find((v) => v.id === s.id)!;
    expect(view().towedBack).toBe(true);
    runUntil(l, () => s.state === 'towing', 10_000);
    runUntil(l, () => s.berthId === undefined, 10_000); // off the quay: its stretch is free
    runUntil(l, () => s.state === 'anchored', 50_000);
    expect(s.anchorSpot).toBeDefined();
    expect(s.tally).toBeUndefined();
    expect(l.jobs.some((j) => j.shipId === s.id && j.kind === 'discharge')).toBe(false);
    expect(l.units.find((u) => u.tugTask)).toBeUndefined();

    // The carrier berths; the ship waits for the HMC, and never leaves for another port.
    runUntil(l, () => carrier(l)?.state === 'berthed', 50_000);
    expect(fetchHeld(l, s)).toBe(NO_HMC);
    const since = s.anchoredSince!;
    s.anchoredSince = since - MAX_ANCHOR_WAIT_S - 100;
    stepWorld(l);
    expect(s.state).toBe('anchored');
    expect(s.leftAngry).toBeUndefined();
    expect(view().leaveAt).toBeNull();
    s.anchoredSince = since;

    // The HMC is posted: the ship is fetched again and served; both waits count.
    postNewHmc(l, quayId);
    runUntil(l, () => s.state === 'berthed', 100_000);
    expect(s.waitedS!).toBeGreaterThan(firstWait);
    runUntil(l, () => s.state === 'departing', 200_000);
    expect(l.visits.at(-1)).toMatchObject({ shipId: s.id, discharged: expect.any(Number) });
    expect(l.visits.at(-1)!.discharged).toBeGreaterThan(0);
  });
});
