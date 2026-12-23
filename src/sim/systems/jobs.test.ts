import { describe, expect, it } from 'vitest';
import rules from '../../data/rules.json';
import { bookExports } from '../cargo';
import { applyCommand } from '../commands';
import {
  GATE,
  QUAY,
  addUnit,
  berthedShip,
  equippedTerminal,
  exportTerminal,
  fetchShip,
  incomingShip,
  runTo,
  runUntil,
  terminal,
} from '../testing/terminal';
import { shipWork, workHeld } from './jobs';
import { NO_HMC, addTug } from './tugs';

describe('job queue', () => {
  it('gives the job to the free truck nearest to the quay', () => {
    const { w, trucks } = equippedTerminal(1);
    const far = trucks[0]!;
    const near = addUnit(
      w,
      'terminal-truck',
      { x: QUAY.center.x - 20, z: QUAY.center.z },
      {
        at: 'pool',
      },
    );
    berthedShip(w, 1);
    runUntil(w, () => w.jobs[0]!.truckId !== undefined);
    expect(w.jobs[0]!.truckId).toBe(near.id);
    expect(near.state).toBe('working');
    expect(far.state).toBe('idle');
  });

  it('takes containers off the top of each stack first', () => {
    const { w } = equippedTerminal(2);
    berthedShip(w, 200); // high enough to stack on board
    const lifted: number[] = [];
    runUntil(
      w,
      () => {
        for (const j of w.jobs) {
          const c = w.containers.get(j.containerId)!;
          if (j.craneId === undefined || lifted.includes(c.id) || c.loc.at !== 'ship') continue;
          lifted.push(c.id);
          // Nothing above it on board.
          const above = [...w.containers.values()].filter(
            (o) =>
              o.loc.at === 'ship' &&
              c.loc.at === 'ship' &&
              o.loc.bay === c.loc.bay &&
              o.loc.row === c.loc.row &&
              o.loc.tier > c.loc.tier,
          );
          expect(above).toEqual([]);
        }
        return lifted.length >= 10;
      },
      400_000,
    );
  });

  it('holds the unloading, with the reason, until there is equipment', () => {
    const { w, quayId, yardId } = terminal();
    const ship = incomingShip(w, 4);
    addTug(w);
    // Not fetched to a quay with no HMC (GDD 3.4.5.1): it waits at the anchorage.
    runUntil(w, () => ship.state === 'anchored');
    runTo(w, w.gameTime + 60);
    expect(ship.tugId).toBeUndefined();
    expect(shipWork(w).held(ship)).toBe(NO_HMC); // the ship panel says why
    addUnit(w, 'hmc-lhm-420', QUAY.center, { at: 'quay', quayId });
    runUntil(w, () => ship.state === 'berthed');
    expect(workHeld(w, ship)).toBe('Belum ada truk terminal yang ditugaskan ke pool.');
    const truck = addUnit(w, 'terminal-truck', GATE.center, { at: 'pool' });
    expect(workHeld(w, ship)).toContain('Belum ada container yard impor');
    runTo(w, w.gameTime + 600);
    expect(w.jobs.every((j) => j.craneId === undefined)).toBe(true);
    expect(truck.state).toBe('idle');
    expect(ship.state).toBe('berthed'); // it does not leave with containers on board

    addUnit(w, 'reach-stacker-45', { x: 1000, z: -1025 }, { at: 'yard', blockId: yardId });
    expect(workHeld(w, ship)).toBeNull();
    runUntil(w, () => truck.state === 'working');
  });

  it('a unit at work cannot be posted elsewhere', () => {
    const { w, trucks } = equippedTerminal(1);
    berthedShip(w, 1);
    runUntil(w, () => trucks[0]!.state === 'working');
    const r = applyCommand(w, { type: 'assignUnit', unitId: trucks[0]!.id, post: { at: 'pool' } });
    expect(r).toEqual({
      ok: false,
      reason: 'Alat ini sedang bekerja. Tunggu sampai tugasnya selesai.',
    });
  });

  it('gives each crane at most loadsPerCrane trucks, each load with a place on board, two only for one truck of two 20 ft', () => {
    const { w, hmc } = exportTerminal(6);
    const ship = incomingShip(w, 0);
    bookExports(w, ship, 12, w.gameTime, w.gameTime + 300);
    // All in the yard first, so the cranes have plenty to choose from.
    runUntil(w, () => !w.jobs.some((j) => j.kind === 'receive'), 100_000);
    fetchShip(w, ship);
    runUntil(w, () => w.jobs.some((j) => j.kind === 'load' && j.craneId !== undefined));
    let most = 0;
    runUntil(
      w,
      () => {
        const started = w.jobs.filter((j) => j.kind === 'load' && j.craneId !== undefined);
        // Per truck: two 20 ft on one truck are one load.
        const trucks = new Set(
          started.flatMap((j) => (j.truckId === undefined ? [] : [j.truckId])),
        );
        most = Math.max(most, trucks.size);
        expect(started.every((j) => j.craneId === hmc.id)).toBe(true);
        // A truck carries one load, or two 20 ft (fore and aft on its chassis).
        const byTruck = new Map<number, typeof started>();
        for (const j of started) {
          if (j.truckId !== undefined)
            byTruck.set(j.truckId, [...(byTruck.get(j.truckId) ?? []), j]);
        }
        for (const load of byTruck.values()) {
          expect(load.length).toBeLessThanOrEqual(2);
          if (load.length < 2) continue;
          expect(load.map((j) => w.containers.get(j.containerId)!.size)).toEqual([20, 20]);
          expect(load.map((j) => j.truckSlot).sort()).toEqual(['aft', 'fore']);
        }
        const places = started.map((j) => `${j.toShip!.bay}:${j.toShip!.row}`);
        expect(new Set(places).size).toBe(places.length);
        return ship.tugId !== undefined;
      },
      400_000,
    );
    expect(most).toBe(rules.jobs.loadsPerCrane);
  });
});
