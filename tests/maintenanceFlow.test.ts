// Maintenance across the systems (Task 22): broken or serviced equipment
// stops working at the terminal until it is repaired or done, a service
// asked for a busy crane waits until its container is put down, and a game
// saved in the middle of a repair goes on the same after loading.
import { describe, expect, it } from 'vitest';
import { SECONDS_PER_HOUR } from '../src/shared/time';
import rulesJson from '../src/data/rules.json';
import { applyCommand } from '../src/sim/commands';
import { stepWorld } from '../src/sim/clock';
import { rebuildRoadGraph, updatePathWarnings } from '../src/sim/nav/roadGraph';
import { loadWorld, saveWorld } from '../src/sim/save/serialize';
import { workHeld } from '../src/sim/systems/jobs';
import { fail } from '../src/sim/systems/maintenance';
import { berthedShip, equippedTerminal, runUntil } from '../src/sim/testing/terminal';
import type { World } from '../src/sim/world';

const RULES = rulesJson.maintenance;

const offShip = (w: World) => [...w.containers.values()].filter((c) => c.loc.at !== 'ship').length;

describe('maintenance at the terminal', () => {
  it('a broken HMC works no more until it is repaired; the ship panel says why', () => {
    const { w, hmc } = equippedTerminal(1);
    fail(w, hmc, 'breakdown');
    const ship = berthedShip(w, 4);
    for (let i = 0; i < 2 * SECONDS_PER_HOUR; i++) stepWorld(w);
    expect(offShip(w)).toBe(0);
    expect(hmc.state).toBe('broken');
    expect(workHeld(w, ship)).toBe('Semua HMC di dermaga ini sedang rusak atau diservis.');

    expect(applyCommand(w, { type: 'scheduleService', unitId: hmc.id }).ok).toBe(true);
    expect(hmc.state).toBe('inService');
    for (let i = 0; i < 2 * SECONDS_PER_HOUR; i++) stepWorld(w);
    expect(offShip(w)).toBe(0); // still being repaired
    runUntil(w, () => hmc.state !== 'inService');
    runUntil(w, () => offShip(w) > 0); // back at work
    expect(workHeld(w, ship)).toBeNull();
  });

  it('a broken or serviced unit cannot be posted elsewhere', () => {
    const { w, stacker, yardId } = equippedTerminal(1);
    fail(w, stacker, 'accident');
    const posted = applyCommand(w, {
      type: 'assignUnit',
      unitId: stacker.id,
      post: { at: 'yard', blockId: yardId },
    });
    expect(posted).toEqual({
      ok: false,
      reason: 'Alat ini rusak. Perbaiki dulu di layar Perawatan.',
    });
    applyCommand(w, { type: 'scheduleService', unitId: stacker.id });
    const again = applyCommand(w, {
      type: 'assignUnit',
      unitId: stacker.id,
      post: { at: 'yard', blockId: yardId },
    });
    expect(again).toEqual({
      ok: false,
      reason: 'Alat ini sedang diservis. Tunggu sampai selesai.',
    });
  });

  it('a service asked for a working crane starts once its container is down, and none is lost', () => {
    const { w, hmc, trucks } = equippedTerminal(2);
    const ship = berthedShip(w, 6);
    const total = w.containers.size;
    runUntil(w, () => hmc.state === 'working');
    expect(applyCommand(w, { type: 'scheduleService', unitId: hmc.id }).ok).toBe(true);
    expect(hmc.serviceAsked).toBe(true);
    runUntil(w, () => hmc.state === 'inService');
    // It finished its container: none hangs in the air at the crane.
    expect(
      [...w.containers.values()].some((c) => c.loc.at === 'unit' && c.loc.unitId === hmc.id),
    ).toBe(false);
    const moved = offShip(w);
    expect(moved).toBeGreaterThan(0);
    expect(moved).toBeLessThan(total);
    expect(workHeld(w, ship)).toBe('Semua HMC di dermaga ini sedang rusak atau diservis.');
    // The trucks finish their trips and wait.
    runUntil(w, () => trucks.every((t) => t.state === 'idle'));
    runUntil(w, () => hmc.state === 'idle');
    expect(hmc.condition).toBe(1);
    runUntil(w, () => offShip(w) === total); // the rest comes off after the service
  });

  it('a game saved in the middle of a repair goes on the same after loading', () => {
    const { w, hmc } = equippedTerminal(1);
    berthedShip(w, 4);
    runUntil(w, () => offShip(w) > 0);
    runUntil(w, () => hmc.state === 'idle' && hmc.jobId === undefined);
    fail(w, hmc, 'accident');
    applyCommand(w, { type: 'scheduleService', unitId: hmc.id });
    for (let i = 0; i < SECONDS_PER_HOUR; i++) stepWorld(w);

    const first = saveWorld(w, 'x');
    const loaded = loadWorld(first);
    expect(saveWorld(loaded, 'x')).toBe(first);
    // The test map is not a preset loadWorld knows: put it back, with its city road.
    loaded.map = w.map;
    rebuildRoadGraph(loaded);
    updatePathWarnings(loaded, { events: false });
    const until = RULES.accidentRepairH * SECONDS_PER_HOUR + 2 * SECONDS_PER_HOUR;
    for (let i = 0; i < until; i++) {
      stepWorld(w);
      stepWorld(loaded);
    }
    expect(saveWorld(loaded, 'x')).toBe(saveWorld(w, 'x'));
    expect(loaded.units.find((u) => u.id === hmc.id)!.state).not.toBe('inService');
  }, 30_000); // about 4 s alone: more room when all the test files run at once
});
