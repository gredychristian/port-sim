// One whole contract across the systems (Task 21): an offer is accepted,
// its exports come in through the gate, its ship comes at the set time,
// waits at the anchorage until a tugboat fetches it, is unloaded and
// loaded at the contract's tariff, and the contract closes with its SLA
// check when the ship is pulled off the quay.
import { describe, expect, it } from 'vitest';
import { SECONDS_PER_HOUR } from '../src/shared/time';
import type { LedgerKind } from '../src/shared/types';
import { loadWorld, saveWorld } from '../src/sim/save/serialize';
import { acceptContract, makeOffer } from '../src/sim/systems/contracts';
import { addTug, dispatchTug } from '../src/sim/systems/tugs';
import { exportTerminal, runUntil } from '../src/sim/testing/terminal';
import type { World } from '../src/sim/world';

const total = (w: World, kind: LedgerKind) =>
  w.ledger.filter((e) => e.kind === kind).reduce((n, e) => n + e.amount, 0);

describe('contract visit', () => {
  it('serves the ship of an accepted contract and checks its SLA', () => {
    const { w } = exportTerminal(3);
    const offer = makeOffer(w, 2 * SECONDS_PER_HOUR);
    // A small call, so the test runs fast; no wait allowed, plenty of berth time.
    offer.importTeu = 8;
    offer.exportTeu = 6;
    offer.stevedoringPerBox = { 20: 2_000_000, 40: 3_000_000 };
    offer.sla = { maxWaitS: 0, maxBerthS: 100 * SECONDS_PER_HOUR };
    const accepted = acceptContract(w, offer.id);
    expect(accepted).toEqual({ ok: true, id: offer.id });
    const contract = w.contracts.active[0]!;
    const tug = addTug(w);
    if (typeof tug === 'string') throw new Error(tug);

    // No ship before its time; it comes from the contract only.
    runUntil(w, () => w.ships.length > 0, 3 * 3600);
    expect(w.gameTime).toBe(contract.arriveAt + 1);
    const ship = w.ships[0]!;
    expect(ship.contractId).toBe(contract.id);
    const sizes = [...w.containers.values()]
      .filter((c) => c.contractId === contract.id)
      .map((c) => c.size);
    expect(sizes.length).toBeGreaterThan(5);

    runUntil(w, () => ship.state === 'anchored');
    // Save and load while it waits: the contract goes on.
    const loaded = loadWorld(saveWorld(w, 'now'));
    expect(loaded.contracts).toEqual(w.contracts);

    const sent = dispatchTug(w, ship.id);
    expect(sent.ok).toBe(true);
    runUntil(w, () => w.contracts.history.length > 0, 200_000);

    expect(w.contracts.active).toHaveLength(0);
    const record = w.contracts.history[0]!;
    expect(record.outcome).toBe('late'); // the SLA allowed no wait at all
    expect(record.waitedS).toBeGreaterThan(0);
    expect(record.waitOverS).toBe(record.waitedS);
    expect(record.berthOverS).toBe(0);
    expect(record.penalty).toBe(
      Math.ceil(record.waitedS / SECONDS_PER_HOUR) * contract.latePenaltyPerHour,
    );
    expect(total(w, 'penalty')).toBe(-record.penalty);
    expect(w.visits.at(-1)).toMatchObject({ shipId: ship.id, contractId: contract.id });
    // Every container of the contract was moved by a crane once, at the contract's tariff.
    const tariff = sizes.reduce((n, s) => n + contract.stevedoringPerBox[s], 0);
    expect(total(w, 'stevedoring')).toBe(tariff);
  });
});
