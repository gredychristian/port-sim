// Import flow across the systems (Task 18): one ship unloaded, its
// containers stacked in the yard, then taken out by the cargo owners'
// trucks through the gate.
import { describe, expect, it } from 'vitest';
import { isYardPlacementValid } from '../src/shared/geometry';
import type { Container, ContainerLoc } from '../src/shared/types';
import { stepWorld } from '../src/sim/clock';
import { loadWorld, saveWorld } from '../src/sim/save/serialize';
import { liftS } from '../src/sim/rail';
import { berthedShip, equippedTerminal, runUntil } from '../src/sim/testing/terminal';
import type { World } from '../src/sim/world';

const locs = (w: World) => [...w.containers.values()].map((c) => c.loc.at);

/** Every container in the yard stands on the ground or on another one, in a lane of its size. */
function checkYard(w: World): void {
  const yardOnes = [...w.containers.values()].filter(
    (c): c is Container & { loc: Extract<ContainerLoc, { at: 'yard' }> } => c.loc.at === 'yard',
  );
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
    expect(below.length).toBe(c.loc.tier - 1); // nothing floats, no two in one place
  }
}

describe('import flow', () => {
  it('takes one container from the ship to the yard and out through the gate', () => {
    const { w, yardId, hmc, stacker, trucks } = equippedTerminal(1);
    const ship = berthedShip(w, 1); // one 20 ft container
    const [c] = [...w.containers.values()];
    expect(c!.size).toBe(20);
    expect(w.jobs).toMatchObject([{ kind: 'discharge', stage: 'quay', containerId: c!.id }]);

    // The crane lifts it off the ship and holds it until the truck is under it.
    runUntil(w, () => c!.loc.at === 'unit' && c!.loc.unitId === hmc.id);
    expect(hmc.state).toBe('working');
    runUntil(w, () => c!.loc.at === 'unit' && c!.loc.unitId === trucks[0]!.id);
    expect(w.jobs[0]!.stage).toBe('toYard');
    // It works on until its empty spreader is up again, then it is free.
    expect(hmc.state).toBe('working');
    runUntil(w, () => hmc.state === 'idle', liftS(hmc));

    // The ship is done: it asks for the tugboat and leaves.
    runUntil(w, () => ship.tugId !== undefined);

    // The truck brings it to the yard, the reach stacker stacks it on tier 1.
    runUntil(w, () => c!.loc.at === 'unit' && c!.loc.unitId === stacker.id);
    expect(trucks[0]!.state).toBe('idle');
    runUntil(w, () => c!.loc.at === 'yard');
    expect(c!.loc).toMatchObject({ at: 'yard', blockId: yardId, tier: 1 });
    expect(c!.arrivedAt).toBe(w.gameTime - 1); // set in the step that just ended
    expect(stacker.state).toBe('idle');
    const pickup = w.jobs[0]!;
    expect(pickup).toMatchObject({ kind: 'pickup', stage: 'waiting', containerId: c!.id });
    checkYard(w);

    // When the pickup is due, the cargo owner's truck comes through the gate.
    runUntil(w, () => pickup.stage === 'toBlock');
    expect(w.gameTime).toBeGreaterThanOrEqual(pickup.startAt!);
    runUntil(w, () => c!.loc.at === 'gateTruck');
    expect(pickup.stage).toBe('out');
    runUntil(w, () => !w.containers.has(c!.id));
    expect(w.jobs).toEqual([]);
    expect(w.vehicles.filter((v) => v.id === pickup.truckId)).toEqual([]);
  });

  it('unloads a whole ship, stacks the yard by the rules, and empties it again', () => {
    const { w } = equippedTerminal(3);
    const ship = berthedShip(w, 40);
    const n = w.containers.size;
    expect(n).toBeGreaterThan(20);
    runUntil(w, () => locs(w).every((at) => at !== 'ship'), 400_000);
    runUntil(w, () => locs(w).every((at) => at === 'yard'), 400_000);
    expect(w.containers.size).toBe(n);
    checkYard(w);
    // Stacked tier by tier: the block has room for all on the ground.
    const tiers = [...w.containers.values()].map((c) => (c.loc.at === 'yard' ? c.loc.tier : 0));
    expect(Math.max(...tiers)).toBe(1);
    runUntil(w, () => !w.ships.includes(ship), 400_000);

    // Every container goes out; the yard stays by the rules on the way.
    let steps = 0;
    runUntil(
      w,
      () => {
        if (++steps % 5000 === 0) checkYard(w);
        return w.containers.size === 0;
      },
      800_000,
    );
    expect(w.jobs).toEqual([]);
    expect(w.units.every((u) => u.state === 'idle' && u.jobId === undefined)).toBe(true);
  });

  it('saves and loads in the middle of the work and goes on the same way', () => {
    const { w } = equippedTerminal(2);
    berthedShip(w, 10);
    runUntil(w, () => w.jobs.some((j) => j.stage === 'toYard'));
    const json = saveWorld(w, 'now');
    const loaded = loadWorld(json);
    expect(saveWorld(loaded, 'now')).toBe(json);
    // Both finish the unloading (vehicles start again from where the trucks were).
    for (const world of [w, loaded]) {
      runUntil(world, () => locs(world).every((at) => at === 'yard'), 400_000);
      checkYard(world);
    }
    stepWorld(loaded);
  });
});
