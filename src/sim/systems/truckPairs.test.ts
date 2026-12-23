// Two 20 ft on one terminal truck (GDD 3.5, Task 39): paired only for the
// same destination (one yard block when unloading, one ship when loading),
// never waiting for a partner, a 40 ft always alone; the HMC still lifts
// one container per move.
import { describe, expect, it } from 'vitest';
import rules from '../../data/rules.json';
import type { Container, ContainerSize, Job, Ship, Unit, YardBlockShape } from '../../shared/types';
import { bookExports } from '../cargo';
import { loadWorld, saveWorld } from '../save/serialize';
import {
  addUnit,
  build,
  equippedTerminal,
  exportTerminal,
  fetchShip,
  incomingShip,
  runUntil,
  YARD,
} from '../testing/terminal';
import type { World } from '../world';
import { stackIn, stacksOf } from './yard';

/** Every container of a ship (on board, or still at its shippers) made this size. */
function allSize(w: World, ship: Ship, size: ContainerSize): void {
  for (const c of w.containers.values()) {
    const mine =
      (c.loc.at === 'ship' && c.loc.shipId === ship.id) ||
      w.jobs.some((j) => j.containerId === c.id && j.shipId === ship.id);
    if (mine) c.size = size;
  }
}

/** The jobs of a truck's load, in order. */
function loadOf(w: World, truck: Unit): Job[] {
  return (truck.truckJobs ?? []).map((id) => w.jobs.find((j) => j.id === id)!);
}

/** Containers standing on a unit (truck or crane). */
function onUnit(w: World, unit: Unit): Container[] {
  return [...w.containers.values()].filter((c) => c.loc.at === 'unit' && c.loc.unitId === unit.id);
}

describe('two 20 ft on one terminal truck', () => {
  it('unloading: pairs two 20 ft for the same yard block, the HMC lifting one at a time', () => {
    const { w, hmc, trucks, yardId } = equippedTerminal(1);
    const truck = trucks[0]!;
    const ship = incomingShip(w, 40);
    allSize(w, ship, 20);
    fetchShip(w, ship);
    runUntil(w, () => (truck.truckJobs?.length ?? 0) === 2);
    const [a, b] = loadOf(w, truck);
    // Same ship, same block, fore and aft on the chassis; the second kept for the crane.
    expect(a!.shipId).toBe(ship.id);
    expect(b!.shipId).toBe(ship.id);
    expect(a!.to!.blockId).toBe(yardId);
    expect(b!.to!.blockId).toBe(yardId);
    expect([a!.truckSlot, b!.truckSlot]).toEqual(['fore', 'aft']);
    expect(hmc.jobId).toBe(a!.id);
    expect(b!.craneId).toBe(hmc.id);

    // Both go on, one move each, before the truck leaves the quay.
    const pair = [a!.containerId, b!.containerId];
    let both = false;
    let saved = false;
    let parkedAt: { x: number; z: number } | null = null;
    runUntil(
      w,
      () => {
        expect(onUnit(w, hmc).length).toBeLessThanOrEqual(1); // no twin lift
        const on = onUnit(w, truck);
        if (on.length === 2) {
          both = true;
          expect(on.map((c) => (c.loc.at === 'unit' ? c.loc.slot : null)).sort()).toEqual([
            'aft',
            'fore',
          ]);
          if (!saved) {
            // A save with the pair on the truck loads back the same.
            saved = true;
            const json = saveWorld(w, '2027-01-01T00:00:00.000Z');
            expect(saveWorld(loadWorld(json), '2027-01-01T00:00:00.000Z')).toBe(json);
          }
        }
        // While one is on and the other is not, the truck stands still under the crane.
        if (on.length === 1 && loadOf(w, truck).some((j) => j.stage === 'quay')) {
          parkedAt ??= { ...truck.pos };
          expect(truck.pos).toEqual(parkedAt);
        }
        return pair.every((id) => w.containers.get(id)!.loc.at === 'yard');
      },
      100_000,
    );
    expect(both).toBe(true);
    for (const id of pair) {
      const c = w.containers.get(id)!;
      expect(c.loc.at === 'yard' && c.loc.blockId).toBe(yardId);
    }
    // Empty again: free for its next load.
    runUntil(w, () => truck.truckJobs === undefined || !truck.truckJobs.includes(a!.id));
    expect(truck.truckJobs?.includes(b!.id) ?? false).toBe(false);
  });

  it('unloading: a 40 ft always goes alone', () => {
    const { w, trucks } = equippedTerminal(2);
    const ship = incomingShip(w, 40);
    allSize(w, ship, 40);
    fetchShip(w, ship);
    let delivered = 0;
    runUntil(
      w,
      () => {
        for (const t of trucks) {
          expect(t.truckJobs?.length ?? 0).toBeLessThanOrEqual(1);
          for (const c of onUnit(w, t)) expect(c.loc.at === 'unit' && c.loc.slot).toBeUndefined();
        }
        delivered = [...w.containers.values()].filter((c) => c.loc.at === 'yard').length;
        return delivered >= 6;
      },
      200_000,
    );
  });

  it('unloading: does not pair when the second would go to another block, and does not wait', () => {
    const { w, trucks, yardId } = equippedTerminal(1);
    const truck = trucks[0]!;
    // A second import block, farther from the quay, with its own reach stacker.
    const far: YardBlockShape = { ...YARD, center: { x: 600, z: YARD.center.z } };
    const [farId] = build(w, far);
    addUnit(w, 'reach-stacker-45', far.center, { at: 'yard', blockId: farId! });
    // The near block full for 20 ft but for one stack.
    let last: number | null = null;
    for (let s = stackIn(w, yardId, 20); s; s = stackIn(w, yardId, 20)) {
      const tier = (stacksOf(w, yardId).get(s.bay * 100_000 + s.row)?.length ?? 0) + 1;
      const c: Container = {
        id: w.nextId++,
        code: `FULL ${w.nextId}`,
        size: 20,
        highCube: false,
        weightT: 10,
        flow: 'import',
        lineId: 'lembayung',
        contractId: 0,
        loc: { at: 'yard', blockId: yardId, bay: s.bay, row: s.row, tier },
      };
      w.containers.set(c.id, c);
      last = c.id;
    }
    w.containers.delete(last!);
    expect(stackIn(w, yardId, 20)).not.toBeNull();

    const ship = incomingShip(w, 40);
    allSize(w, ship, 20);
    fetchShip(w, ship);
    runUntil(w, () => truck.truckJobs !== undefined);
    // The first gets the last stack of the near block; its partner would need the far one.
    const [a] = loadOf(w, truck);
    expect(truck.truckJobs).toHaveLength(1);
    expect(a!.to!.blockId).toBe(yardId);
    expect(a!.truckSlot).toBeUndefined();
    // It drives off with one, in the middle of the chassis.
    runUntil(w, () => a!.stage === 'toYard');
    const [c] = onUnit(w, truck);
    expect(c!.loc.at === 'unit' && c!.loc.slot).toBeUndefined();
    expect(truck.truckJobs).toHaveLength(1);
  });

  it('loading: pairs two 20 ft for the same ship from the same block', () => {
    const { w, hmc, exportYardId } = exportTerminal(2);
    const ship = incomingShip(w, 0);
    bookExports(w, ship, 12, w.gameTime, w.gameTime + 300);
    allSize(w, ship, 20);
    runUntil(w, () => !w.jobs.some((j) => j.kind === 'receive'), 100_000);
    fetchShip(w, ship);
    let truck: Unit | undefined;
    runUntil(
      w,
      () => {
        truck = w.units.find((u) => (u.truckJobs?.length ?? 0) === 2);
        return truck !== undefined;
      },
      100_000,
    );
    const [a, b] = loadOf(w, truck!);
    for (const j of [a!, b!]) {
      expect(j.kind).toBe('load');
      expect(j.shipId).toBe(ship.id);
      expect(j.craneId).toBe(hmc.id);
      const c = w.containers.get(j.containerId)!;
      expect(c.loc.at === 'yard' && c.loc.blockId).toBe(exportYardId);
    }
    expect([a!.truckSlot, b!.truckSlot]).toEqual(['fore', 'aft']);
    // Both on the truck before it leaves the block, then both on board.
    const pair = [a!.containerId, b!.containerId];
    let both = false;
    runUntil(
      w,
      () => {
        expect(onUnit(w, hmc).length).toBeLessThanOrEqual(1);
        if (onUnit(w, truck!).length === 2) both = true;
        return pair.every((id) => w.containers.get(id)!.loc.at === 'ship');
      },
      200_000,
    );
    expect(both).toBe(true);
    for (const id of pair) {
      const c = w.containers.get(id)!;
      expect(c.loc.at === 'ship' && c.loc.shipId).toBe(ship.id);
    }
  });

  it('loading: keeps pairing 20 ft while two fit, not only at the start, and saves mid-pair', () => {
    const { w, hmc } = exportTerminal(3);
    const ship = incomingShip(w, 0);
    // Exactly 12 export containers, all 20 ft: book more, keep 12.
    const booked = bookExports(w, ship, 24, w.gameTime, w.gameTime + 300);
    for (const c of booked.slice(12)) {
      w.containers.delete(c.id);
      w.jobs = w.jobs.filter((j) => j.containerId !== c.id);
    }
    allSize(w, ship, 20);
    runUntil(w, () => !w.jobs.some((j) => j.kind === 'receive'), 100_000);
    const exports = w.jobs.filter((j) => j.kind === 'load').map((j) => j.containerId);
    expect(exports).toHaveLength(12);
    fetchShip(w, ship);
    // Each pair once (its two container ids), and how many were on board when it was made.
    const pairs = new Map<string, number>();
    let saved = false;
    const onBoard = () => exports.filter((id) => w.containers.get(id)!.loc.at === 'ship').length;
    runUntil(
      w,
      () => {
        // One truck per load in loadsPerCrane: a pair is one load.
        const trucks = new Set(
          w.jobs.filter((j) => j.kind === 'load' && j.truckId !== undefined).map((j) => j.truckId),
        );
        expect(trucks.size).toBeLessThanOrEqual(rules.jobs.loadsPerCrane);
        for (const t of w.units) {
          const load = loadOf(w, t);
          if (load.length !== 2 || load.some((j) => j.kind !== 'load')) continue;
          expect(load.map((j) => j.craneId)).toEqual([hmc.id, hmc.id]);
          expect(load.map((j) => j.truckSlot)).toEqual(['fore', 'aft']);
          const key = load.map((j) => j.containerId).join(',');
          if (!pairs.has(key)) pairs.set(key, onBoard());
          if (!saved && onUnit(w, t).length === 2) {
            // A save with a loading pair on the truck loads back the same.
            saved = true;
            const json = saveWorld(w, '2027-01-01T00:00:00.000Z');
            expect(saveWorld(loadWorld(json), '2027-01-01T00:00:00.000Z')).toBe(json);
          }
        }
        return onBoard() === exports.length;
      },
      400_000,
    );
    expect(saved).toBe(true);
    // Pairs all through the loading (the 20 ft left alone stand too far apart in the yard),
    // also once the crane has loads under way: not only the first truck.
    expect(pairs.size).toBeGreaterThanOrEqual(4);
    expect(Math.max(...pairs.values())).toBeGreaterThanOrEqual(exports.length / 2);
  });
});
