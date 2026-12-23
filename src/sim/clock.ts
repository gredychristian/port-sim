// Game clock, speed, and the fixed-step loop (docs/architecture.md section 6).
//
// Two kinds of "tick":
// - A sim step always covers SIM_DT = 1 game second, so the result is the
//   same on a fast or a slow computer.
// - The loop wakes up every TICK_MS = 50 real milliseconds, runs the steps
//   that are owed for the real time that passed, then sends a snapshot.
//
// The parts here take the time and the work as parameters (no worker,
// no timers inside Clock), so they can be tested in Node.
import type { Speed } from '../shared/protocol';
import { SIM_DT, TICK_MS } from '../shared/time';
import { slowDownForEvents } from './attention';
import { debugTrucksStep } from './debugTrucks';
import { perfStep } from './perf';
import { contracts } from './systems/contracts';
import { cranes } from './systems/cranes';
import { deliveries } from './systems/deliveries';
import { economy } from './systems/economy';
import { gate } from './systems/gate';
import { jobs } from './systems/jobs';
import { maintenance } from './systems/maintenance';
import { reputation } from './systems/reputation';
import { ships } from './systems/ships';
import { tugs } from './systems/tugs';
import { units } from './systems/units';
import { vehicles } from './systems/vehicles';
import { weather } from './systems/weather';
import { yard } from './systems/yard';
import type { World } from './world';

/** Emergency brake: never run more steps than this in one tick. */
export const MAX_STEPS_PER_TICK = 200;

/** Counts how many sim steps are owed for the real time that passed. */
export class Clock {
  private debt = 0; // steps owed but not yet run (may be a fraction)

  /** Steps to run now, after realMs real milliseconds at this speed. */
  stepsFor(realMs: number, speed: Speed): number {
    // speed = game seconds per real second. Multiply before dividing so
    // 50 ms at 300x is exactly 15 steps.
    this.debt += (realMs * speed) / (1000 * SIM_DT);
    // The tiny epsilon stops float rounding (0.6 + 0.6 + ... = 2.9999...)
    // from losing a step.
    const steps = Math.min(Math.floor(this.debt + 1e-9), MAX_STEPS_PER_TICK);
    this.debt -= steps;
    // The computer is far behind: drop the debt instead of letting it pile up.
    if (this.debt > MAX_STEPS_PER_TICK) this.debt = 0;
    return steps;
  }

  /**
   * The part of a step owed but not run yet (0 up to 1): the game time
   * now is gameTime + fraction x SIM_DT. For the render's drawing clock
   * only (Snapshot.clockTime), never for the game's result.
   */
  get fraction(): number {
    return Math.min(Math.max(this.debt, 0), 1);
  }
}

export interface LoopHooks {
  now(): number; // real time in ms (performance.now() in the worker)
  getSpeed(): Speed;
  step(): void; // one sim step
  afterTick(): void; // send the snapshot
}

/** The loop: every TICK_MS, run the owed steps, then send a snapshot. */
export class SimLoop {
  private clock = new Clock();
  private last: number;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private hooks: LoopHooks) {
    this.last = hooks.now();
  }

  /** The part of a step owed but not run yet (Clock.fraction). */
  fraction(): number {
    return this.clock.fraction;
  }

  /** One loop pass. Returns the number of steps run. Called by start(), or directly in tests. */
  tick(): number {
    const now = this.hooks.now();
    const speed = this.hooks.getSpeed();
    const steps = this.clock.stepsFor(now - this.last, speed);
    this.last = now;
    let run = 0;
    while (run < steps) {
      this.hooks.step();
      run++;
      // The sim slowed down (something needs the player, attention.ts):
      // the rest of this tick's steps were owed at the old speed.
      if (this.hooks.getSpeed() !== speed) break;
    }
    this.hooks.afterTick();
    return run;
  }

  start(): void {
    this.stop();
    this.last = this.hooks.now();
    const loop = () => {
      this.tick();
      this.timer = setTimeout(loop, TICK_MS);
    };
    this.timer = setTimeout(loop, TICK_MS);
  }

  stop(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }
}

/** One sim step of SIM_DT game seconds. */
export function stepWorld(w: World): void {
  const eventsBefore = w.events.length;
  // Fixed system order (docs/architecture.md section 6). Do not reorder:
  // the order changes the result: weather, ships, tugs, units, jobs,
  // cranes, vehicles, yard, gate, deliveries, contracts, maintenance,
  // economy, reputation. (Commands apply between steps, commands.ts.)
  weather(w, SIM_DT); // first: the wind of this step stops or slows cranes and tugboats
  ships(w, SIM_DT);
  tugs(w, SIM_DT);
  units(w); // before jobs: gives land units their goals, parks the ones that arrived
  jobs(w);
  cranes(w, SIM_DT);
  if (w.perf) perfStep(w, SIM_DT); // dev perf test only, not a game system
  debugTrucksStep(w); // dev tool only, not a game system
  vehicles(w, SIM_DT);
  yard(w, SIM_DT);
  gate(w);
  deliveries(w, SIM_DT);
  contracts(w); // offers, contract ships coming in, SLA check of the ships done or gone
  maintenance(w, SIM_DT); // after every system that moves units: wear, services, faults
  economy(w, SIM_DT); // after every system that pays or earns
  reputation(w); // last: what closed or happened this step, then the Career lose rules
  slowDownForEvents(w, eventsBefore); // not a game system: back to the default speed when something needs the player
  w.gameTime += SIM_DT;
  w.step++;
}
