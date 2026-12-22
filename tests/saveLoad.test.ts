// Save and load in the middle of a game (Task 27): a contract ship being
// worked at the quay, trucks on the roads, containers in the yard, money,
// reputation, and weather. Only the save text survives (as when the
// browser is closed), and the loaded game finishes the work the same way.
import { describe, expect, it } from 'vitest';
import { SECONDS_PER_HOUR } from '../src/shared/time';
import type { LedgerKind } from '../src/shared/types';
import { stepWorld } from '../src/sim/clock';
import { loadWorld, saveWorld } from '../src/sim/save/serialize';
import { acceptContract, makeOffer } from '../src/sim/systems/contracts';
import { addTug } from '../src/sim/systems/tugs';
import { exportTerminal, runUntil } from '../src/sim/testing/terminal';
import type { World } from '../src/sim/world';

const total = (w: World, kind: LedgerKind) =>
  w.ledger.filter((e) => e.kind === kind).reduce((n, e) => n + e.amount, 0);

/** A game in full swing: a contract ship berthed and being unloaded and loaded. */
function gameInProgress(): World {
  const { w } = exportTerminal(3);
  const offer = makeOffer(w, 2 * SECONDS_PER_HOUR);
  offer.importTeu = 8;
  offer.exportTeu = 6;
  offer.sla = { maxWaitS: 10 * SECONDS_PER_HOUR, maxBerthS: 100 * SECONDS_PER_HOUR };
  expect(acceptContract(w, offer.id).ok).toBe(true);
  makeOffer(w, 30 * SECONDS_PER_HOUR); // one more offer, not answered yet
  const tug = addTug(w);
  if (typeof tug === 'string') throw new Error(tug);

  runUntil(w, () => w.ships.some((s) => s.state === 'anchored'), 4 * SECONDS_PER_HOUR);
  const ship = w.ships[0]!;
  expect(ship.tugId).toBeDefined(); // the tugboat set off by itself
  runUntil(w, () => ship.state === 'berthed' && w.vehicles.length > 0, 100_000);
  // A little longer: some containers moved, some still to move.
  for (let i = 0; i < 600; i++) stepWorld(w);
  return w;
}

describe('save and load in the middle of a game', () => {
  it('saves every part of the game, and save -> load -> save gives the same text', () => {
    const w = gameInProgress();
    const json = saveWorld(w, 'now');
    const data = JSON.parse(json);
    // Every part the task names is in the file, with something in it.
    expect(data.structures.length).toBeGreaterThan(0);
    expect(data.units.length).toBeGreaterThan(0);
    expect(data.ships.length).toBeGreaterThan(0);
    expect(data.containers.length).toBeGreaterThan(0);
    expect(data.jobs.length).toBeGreaterThan(0);
    expect(data.contracts.active.length).toBe(1);
    expect(data.contracts.offers.length).toBeGreaterThan(0);
    expect(data.economy.ledger.length).toBeGreaterThan(0);
    expect(data.weather.rngState).toBeTypeOf('number');
    expect(data.rngState).toBeTypeOf('number');

    // Only the text survives, as after closing the browser.
    const loaded = loadWorld(json);
    expect(saveWorld(loaded, 'now')).toBe(json);
    expect(loaded.money).toBe(w.money);
    expect(loaded.reputation).toBe(w.reputation);
    expect([...loaded.containers.values()]).toEqual([...w.containers.values()]);
  });

  it('the loaded game finishes the ship and the contract, without losing a container', () => {
    const w = gameInProgress();
    const loaded = loadWorld(saveWorld(w, 'now'));
    const boxes = w.containers.size;

    for (const world of [w, loaded]) {
      runUntil(world, () => world.contracts.history.length > 0, 200_000);
      expect(world.contracts.active).toHaveLength(0);
    }
    // Trucks start again from where they were, so the times may differ a
    // little; the work done and the money for it are the same.
    const visit = (x: World) => x.visits.at(-1)!;
    expect(visit(loaded).discharged).toBe(visit(w).discharged);
    expect(visit(loaded).loaded).toBe(visit(w).loaded);
    expect(total(loaded, 'stevedoring')).toBe(total(w, 'stevedoring'));
    expect(loaded.containers.size).toBe(w.containers.size);
    expect(loaded.containers.size).toBeLessThanOrEqual(boxes);
  });
});
