import { describe, expect, it } from 'vitest';
import type { Speed } from '../shared/protocol';
import { Clock, MAX_STEPS_PER_TICK, SimLoop, TICK_MS, stepWorld } from './clock';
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
    [1, 60],
    [5, 300],
    [10, 600],
  ] as const)('at %ix, 1 real second runs %i steps', (speed, expected) => {
    expect(runFor(1000, speed)).toBe(expected);
  });

  it('runs 1 game hour per real minute at 1x', () => {
    expect(runFor(60_000, 1)).toBe(3600);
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
    expect(clock.stepsFor(1000, 10)).toBe(MAX_STEPS_PER_TICK);
  });

  it('drops the debt when far behind instead of piling it up', () => {
    const clock = new Clock();
    clock.stepsFor(1000, 10); // 600 owed, 200 run, 400 left -> dropped
    expect(clock.stepsFor(0, 10)).toBe(0);
  });

  it('keeps a small debt for the next tick', () => {
    const clock = new Clock();
    clock.stepsFor(1000, 5); // 300 owed, 200 run, 100 left -> kept
    expect(clock.stepsFor(0, 5)).toBe(100);
  });

  it('carries fractions over between ticks', () => {
    const clock = new Clock();
    // 10 ms at 1x = 0.6 steps each tick.
    const steps = Array.from({ length: 5 }, () => clock.stepsFor(10, 1));
    expect(steps.reduce((a, b) => a + b, 0)).toBe(3);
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
