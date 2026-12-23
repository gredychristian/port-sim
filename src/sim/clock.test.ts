import { describe, expect, it } from 'vitest';
import type { Speed } from '../shared/protocol';
import { TICK_MS } from '../shared/time';
import { Clock, MAX_STEPS_PER_TICK, SimLoop, stepWorld } from './clock';
import { createWorld } from './world';

/** Runs the loop for realMs with a fake clock (no worker, no timers). Returns steps run. */
function runFor(realMs: number, speed: Speed): number {
  let now = 0;
  let steps = 0;
  const loop = new SimLoop({
    now: () => now,
    getSpeed: () => speed,
    step: () => steps++,
    afterTick: () => {},
  });
  for (let t = 0; t < realMs; t += TICK_MS) {
    now += TICK_MS;
    loop.tick();
  }
  return steps;
}

describe('SimLoop', () => {
  it.each([
    [0, 0],
    [1, 1],
    [60, 60],
    [300, 300],
    [1200, 1200],
  ] as const)('at %ix, 1 real second runs %i steps', (speed, expected) => {
    expect(runFor(1000, speed)).toBe(expected);
  });

  it('runs 1 game hour per real minute at 60x, and real time at 1x', () => {
    expect(runFor(60_000, 60)).toBe(3600);
    expect(runFor(60_000, 1)).toBe(60);
  });

  it('stops the steps of a tick when the sim slows down in it', () => {
    let speed: Speed = 1200;
    let steps = 0;
    let now = 0;
    const loop = new SimLoop({
      now: () => now,
      getSpeed: () => speed,
      step: () => {
        steps++;
        if (steps === 3) speed = 60; // something needed the player
      },
      afterTick: () => {},
    });
    now += TICK_MS; // 60 steps owed at 1200x
    expect(loop.tick()).toBe(3);
    now += TICK_MS; // 3 steps owed at 60x
    expect(loop.tick()).toBe(3);
  });

  it('sends one snapshot per tick, even when paused', () => {
    let snapshots = 0;
    let now = 0;
    const loop = new SimLoop({
      now: () => now,
      getSpeed: () => 0,
      step: () => {},
      afterTick: () => snapshots++,
    });
    for (let i = 0; i < 20; i++) {
      now += TICK_MS;
      loop.tick();
    }
    expect(snapshots).toBe(20);
  });
});

describe('Clock', () => {
  it('never runs more than MAX_STEPS_PER_TICK in one tick', () => {
    const clock = new Clock();
    expect(clock.stepsFor(1000, 1200)).toBe(MAX_STEPS_PER_TICK);
  });

  it('drops the debt when far behind instead of piling it up', () => {
    const clock = new Clock();
    clock.stepsFor(1000, 1200); // 1200 owed, 200 run, 1000 left -> dropped
    expect(clock.stepsFor(0, 1200)).toBe(0);
  });

  it('keeps a small debt for the next tick', () => {
    const clock = new Clock();
    clock.stepsFor(1000, 300); // 300 owed, 200 run, 100 left -> kept
    expect(clock.stepsFor(0, 300)).toBe(100);
  });

  it('carries fractions over between ticks', () => {
    const clock = new Clock();
    // 10 ms at 60x = 0.6 steps each tick.
    const steps = Array.from({ length: 5 }, () => clock.stepsFor(10, 60));
    expect(steps.reduce((a, b) => a + b, 0)).toBe(3);
  });

  it('tells the part of a step owed (fraction, for Snapshot.clockTime)', () => {
    const clock = new Clock();
    expect(clock.fraction).toBe(0);
    clock.stepsFor(300, 1); // 0.3 of a step at 1x
    expect(clock.fraction).toBeCloseTo(0.3, 9);
    clock.stepsFor(800, 1); // 1.1 owed: 1 step run, 0.1 left
    expect(clock.fraction).toBeCloseTo(0.1, 9);
    clock.stepsFor(1000, 300); // 100 steps left over: still at most one step
    expect(clock.fraction).toBe(1);
  });
});

describe('stepWorld', () => {
  it('adds SIM_DT game seconds and counts the step', () => {
    const w = createWorld({ mapId: 'test', mode: 'sandbox', seed: 1 });
    stepWorld(w);
    stepWorld(w);
    expect(w.gameTime).toBe(2);
    expect(w.step).toBe(2);
  });
});
