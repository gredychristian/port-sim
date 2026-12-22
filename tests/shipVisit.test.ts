// One whole ship visit across the systems (Task 19): export containers
// come in through the gate before the ship, the ship is unloaded, then
// loaded, then leaves with a tugboat, and its KPI is recorded.
import { describe, expect, it } from 'vitest';
import { isYardPlacementValid } from '../src/shared/geometry';
import { isDeckTier, isShipSlot, tierRange } from '../src/shared/shipStowage';
import type { Container, ContainerLoc, Ship } from '../src/shared/types';
import { bookExports } from '../src/sim/cargo';
import { loadWorld, saveWorld } from '../src/sim/save/serialize';
import { berthFee, stevedoringFee } from '../src/sim/systems/economy';
import { shipClassOf } from '../src/sim/systems/ships';
import { workHeld } from '../src/sim/systems/jobs';
import {
  exportTerminal,
  fetchShip,
  incomingShip,
  runTo,
  runUntil,
} from '../src/sim/testing/terminal';
import type { World } from '../src/sim/world';

type At<K extends ContainerLoc['at']> = Container & { loc: Extract<ContainerLoc, { at: K }> };

const all = (w: World) => [...w.containers.values()];
const exportsOf = (w: World) => all(w).filter((c) => c.flow === 'export');

/** Every container in the yard stands on the ground or on another one, in a lane of its size. */
function checkYard(w: World): void {
  const yardOnes = all(w).filter((c): c is At<'yard'> => c.loc.at === 'yard');
  for (const c of yardOnes) {
    const block = w.yardBlocks.find((b) => b.id === c.loc.blockId)!;
    expect(isYardPlacementValid(block, c.loc.bay, c.loc.row, c.size)).toBe(true);
    const below = yardOnes.filter(
      (o) =>
        o.loc.blockId === c.loc.blockId &&
        o.loc.bay === c.loc.bay &&
        o.loc.row === c.loc.row &&
        o.loc.tier < c.loc.tier,
    );
    expect(below.length).toBe(c.loc.tier - 1);
  }
}

/**
 * Every container on board is in a slot of its ship and stands on the
 * bottom of its zone (hold floor or hatch cover) or on another one, one
 * size per stack.
 */
function checkShip(w: World, ship: Ship): void {
  const st = shipClassOf(ship.classId)!.stowage;
  const onBoard = all(w).filter(
    (c): c is At<'ship'> => c.loc.at === 'ship' && c.loc.shipId === ship.id,
  );
  for (const c of onBoard) {
    expect(isShipSlot(st, c.loc.bay, c.loc.row, c.loc.tier, c.size)).toBe(true);
    const deck = isDeckTier(st, c.loc.tier);
    const sameZone = (o: At<'ship'>) => isDeckTier(st, o.loc.tier) === deck;
    const column = onBoard.filter(
      (o) => sameZone(o) && o.loc.bay === c.loc.bay && o.loc.row === c.loc.row,
    );
    const first = tierRange(st, deck).first;
    expect(column.filter((o) => o.loc.tier < c.loc.tier)).toHaveLength(c.loc.tier - first);
    const stack = onBoard.filter(
      (o) =>
        sameZone(o) &&
        Math.floor(o.loc.bay / 2) === Math.floor(c.loc.bay / 2) &&
        o.loc.row === c.loc.row,
    );
    expect(stack.every((o) => o.size === c.size)).toBe(true);
  }
}

describe('ship visit', () => {
  it('receives the exports, unloads, loads, leaves, and records the KPI', () => {
    const { w, yardId, exportYardId, hmc } = exportTerminal(3);
    const ship = incomingShip(w, 10);
    const imports = w.containers.size;
    const importBoxes = all(w);
    bookExports(w, ship, 10, w.gameTime, w.gameTime + 1200);
    const exports = exportsOf(w);
    expect(exports.length).toBeGreaterThan(4);
    expect(exports.every((c) => c.loc.at === 'outside')).toBe(true);
    expect(w.jobs.filter((j) => j.kind === 'receive')).toHaveLength(exports.length);

    // The shippers' trucks bring them through the gate to the export yard, before the ship berths.
    runUntil(w, () => exports.every((c) => c.loc.at === 'yard'), 100_000);
    expect(ship.state === 'approaching' || ship.state === 'anchored').toBe(true);
    expect(exports.every((c) => c.loc.at === 'yard' && c.loc.blockId === exportYardId)).toBe(true);
    expect(exports.every((c) => c.arrivedAt !== undefined)).toBe(true);
    checkYard(w);
    // The empty trucks drive out; the containers wait for their ship.
    runUntil(w, () => !w.jobs.some((j) => j.kind === 'receive'));
    expect(w.jobs.filter((j) => j.kind === 'load' && j.stage === 'waiting')).toHaveLength(
      exports.length,
    );

    fetchShip(w, ship);
    // Berthed: no move yet (a crane may already be on its way to the first one).
    expect(ship.tally).toMatchObject({ discharged: 0, loaded: 0 });
    expect(ship.tally!.cranes.every((c) => c.moves === 0)).toBe(true);
    // Loading starts only once the ship is unloaded; then the tugboat takes it out.
    runUntil(
      w,
      () => {
        const unloading = w.jobs.some((j) => j.kind === 'discharge' && j.stage === 'quay');
        const loading = w.jobs.some((j) => j.kind === 'load' && j.craneId !== undefined);
        expect(unloading && loading).toBe(false);
        return ship.tugId !== undefined;
      },
      400_000,
    );
    expect(exports.every((c) => c.loc.at === 'ship' && c.loc.shipId === ship.id)).toBe(true);
    checkShip(w, ship);
    const imported = all(w).filter((c) => c.flow === 'import');
    expect(imported).toHaveLength(imports);
    expect(imported.every((c) => c.loc.at !== 'ship' && c.loc.at !== 'outside')).toBe(true);
    expect(imported.every((c) => c.loc.at !== 'yard' || c.loc.blockId === yardId)).toBe(true);
    expect(w.jobs.some((j) => j.kind === 'load')).toBe(false);

    // The visit is recorded as the tugboat pulls the ship off.
    runUntil(w, () => ship.state === 'departing');
    expect(w.visits).toHaveLength(1);
    const visit = w.visits[0]!;
    expect(visit).toMatchObject({
      shipId: ship.id,
      waitedS: ship.waitedS,
      discharged: imports,
      loaded: exports.length,
      leftBerthAt: w.gameTime - 1,
    });
    expect(visit.berthS).toBeGreaterThan(0);
    // Income (Task 20): every crane move, and the time at the quay.
    const ledger = (kind: string) =>
      w.ledger.filter((e) => e.kind === kind).reduce((n, e) => n + e.amount, 0);
    const boxes = [...importBoxes, ...exports];
    expect(ledger('stevedoring')).toBe(boxes.reduce((n, c) => n + stevedoringFee(c), 0));
    expect(ledger('berth')).toBe(berthFee(shipClassOf(ship.classId)!.lengthM, visit.berthS));
    expect(visit.cranes).toHaveLength(1);
    const crane = visit.cranes[0]!;
    expect(crane).toMatchObject({ unitId: hmc.id, moves: imports + exports.length });
    // hmc-lhm-420 makes at most 25 moves an hour; waiting for trucks makes it fewer.
    const rate = (crane.moves * 3600) / crane.workS;
    expect(rate).toBeGreaterThan(2);
    expect(rate).toBeLessThanOrEqual(25);
    runUntil(w, () => !w.ships.includes(ship), 400_000);
    expect(w.units.every((u) => u.state === 'idle' || u.state === 'traveling')).toBe(true);
  });

  it('holds a berthed ship, with the reason, until its exports are in and on board', () => {
    const { w, exportYardId } = exportTerminal(2);
    const ship = incomingShip(w, 0);
    const later = w.gameTime + 4 * 3600;
    bookExports(w, ship, 4, later, later + 600);
    const n = exportsOf(w).length;
    fetchShip(w, ship);
    expect(workHeld(w, ship)).toBe(`Menunggu ${n} container ekspor dari truk pemilik barang.`);
    runTo(w, later - 60);
    expect(ship.state).toBe('berthed'); // it does not leave without them
    expect(ship.tugId).toBeUndefined();

    // Without an export yard that works, the reason says so.
    const stacker = w.units.find((u) => u.post?.at === 'yard' && u.post.blockId === exportYardId)!;
    w.units = w.units.filter((u) => u !== stacker);
    expect(workHeld(w, ship)).toContain('Belum ada container yard ekspor');
    w.units.push(stacker);

    runUntil(w, () => ship.tugId !== undefined, 200_000);
    expect(exportsOf(w).every((c) => c.loc.at === 'ship')).toBe(true);
  });

  it('a ship that left angry takes nothing: its exports are dropped or go back out', () => {
    const { w } = exportTerminal(1);
    const ship = incomingShip(w, 0);
    // Half of them come in early; the others would come after the ship gave up.
    bookExports(w, ship, 4, w.gameTime, w.gameTime + 1800);
    bookExports(w, ship, 4, w.gameTime + 40 * 3600, w.gameTime + 41 * 3600);
    const early = exportsOf(w).filter((c) =>
      w.jobs.some((j) => j.containerId === c.id && j.startAt! < 3600),
    );
    runUntil(w, () => early.every((c) => c.loc.at === 'yard'), 100_000);
    runUntil(w, () => ship.leftAngry === true, 200_000);
    runUntil(w, () => w.containers.size === 0, 400_000);
    expect(w.jobs).toEqual([]);
  });

  it('saves and loads in the middle of the loading and goes on the same way', () => {
    const { w } = exportTerminal(2);
    const ship = incomingShip(w, 4);
    bookExports(w, ship, 10, w.gameTime, w.gameTime + 600);
    fetchShip(w, ship);
    runUntil(w, () => w.jobs.some((j) => j.kind === 'load' && j.stage === 'quay'), 400_000);
    const json = saveWorld(w, 'now');
    const loaded = loadWorld(json);
    expect(saveWorld(loaded, 'now')).toBe(json);
    for (const world of [w, loaded]) {
      const s = world.ships.find((x) => x.id === ship.id)!;
      runUntil(world, () => s.state === 'departing', 400_000);
      checkShip(world, s);
      expect(world.visits).toHaveLength(1);
    }
    expect(loaded.visits[0]!.loaded).toBe(w.visits[0]!.loaded);
  });
});
