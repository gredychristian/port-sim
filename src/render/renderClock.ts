// The drawing clock (docs/architecture.md section 6, "Kehalusan gerak di
// layar"): one game time for the whole picture, smooth from frame to
// frame. Made once in renderer.ts and shared by the movers, ships, and
// yard machine layers.
//
// The sim steps in whole game seconds and sends a snapshot every TICK_MS.
// At 1x about 19 of 20 snapshots carry the same gameTime; at 60x the
// steps per snapshot change between 3 and 4. Drawing by the arrival time
// of the snapshots stutters, so the render draws by this clock instead:
// - every frame it runs on by dt x speed, then is pulled softly toward
//   the goal: the last snapshot's clockTime + the real time since it came
//   x speed (guessing ahead at most MAX_AHEAD_S real seconds);
// - it never goes back, and stops at pause. Ahead of the sim (the speed
//   just went down, after a guess at the old speed) it runs on at half
//   speed until the sim catches up, instead of freezing;
// - it starts over at a new world (reset, from FullState: the only way
//   back in time) and when it is far behind (a tab long in the background).
// The hooks and spreaders (their key poses are sent whole) are drawn at
// craneTime = clock - SIM_DT. The moving objects are drawn at moverTime,
// which follows clock - SIM_DT - the tick lag (one tick's steps) the same
// soft way, so the next frame is already there when needed: when the
// speed changes it moves to its new lag without going back or past the
// newest frame. At 1x the picture is about 1 s behind the sim; that is fine.
//
// Pure: no Three.js, no DOM, so it is tested in Node.
import { SIM_DT, TICK_MS } from '../shared/time';

/** The clock guesses ahead of the last snapshot at most this many real seconds. */
export const MAX_AHEAD_S = 0.25;
/** Part of the gap to the goal closed per real second (x dt, at most all of it). */
export const CORRECT_PER_S = 5;
/** Real tick gaps are often a little over TICK_MS: the tick lag allows this much more. */
export const TICK_SLACK = 1.25;
/**
 * Ahead of its goal, a time still runs at least this part of the speed: it
 * waits for the sim softly instead of freezing. At pause the speed is 0.
 */
const MIN_RATE = 0.5;

/** The game times the layers draw at this frame. */
export interface DrawTimes {
  /** Hooks and spreaders (HMC, RTG, reach stacker): the clock - SIM_DT. */
  readonly craneTime: number;
  /** Vehicles, bodies of the machines, tugboats, ships: about the clock - SIM_DT - the tick lag. */
  readonly moverTime: number;
}

export interface RenderClock extends DrawTimes {
  /** The drawing clock (game seconds). */
  readonly time: number;
  /** False until the first snapshot after a start or reset. */
  readonly started: boolean;
  /** A snapshot came: its clockTime and speed, at real time nowMs. */
  push(clockTime: number, speed: number, nowMs: number): void;
  /** A new world (new game, load): start over at the next snapshot, even back in time. */
  reset(): void;
  /** Once per frame, before the layers draw. */
  update(nowMs: number): void;
}

/** Game seconds of the tick lag at a speed: one tick's steps, with some slack. */
export function tickLagS(speed: number): number {
  return (TICK_MS / 1000) * TICK_SLACK * speed;
}

/** One frame of a soft time: on by dt x speed, pulled toward goal, never back. */
function follow(cur: number, goal: number, dt: number, speed: number): number {
  let next = cur + dt * speed;
  next += (goal - next) * Math.min(1, dt * CORRECT_PER_S);
  return Math.max(cur + dt * speed * MIN_RATE, next);
}

export function createRenderClock(): RenderClock {
  let started = false;
  let time = 0;
  let lastMs = 0;
  // The last snapshot: its clockTime, when it came, and its speed.
  let base = 0;
  let baseMs = 0;
  let speed = 0;
  let craneTime = 0;
  let moverTime = 0;

  /** Where the sim's clock is now, by the last snapshot. */
  const goalAt = (nowMs: number) =>
    base + Math.min(Math.max(0, (nowMs - baseMs) / 1000), MAX_AHEAD_S) * speed;

  /** Jumps to the goal: a new world (may go back), or far behind. */
  const restart = (nowMs: number) => {
    time = goalAt(nowMs);
    lastMs = nowMs;
    craneTime = time - SIM_DT;
    moverTime = time - SIM_DT - tickLagS(speed);
  };

  return {
    get time() {
      return time;
    },
    get started() {
      return started;
    },
    get craneTime() {
      return craneTime;
    },
    get moverTime() {
      return moverTime;
    },

    push(clockTime, s, nowMs) {
      base = clockTime;
      baseMs = nowMs;
      speed = s;
      if (!started) {
        started = true;
        restart(nowMs);
      }
    },

    reset() {
      started = false;
    },

    update(nowMs) {
      if (!started) return;
      const dt = Math.max(0, (nowMs - lastMs) / 1000);
      lastMs = nowMs;
      const goal = goalAt(nowMs);
      // Far behind: more than 1 real second of the speed (e.g. a tab long in
      // the background). Ahead is never far: it only waits.
      if (goal - time > Math.max(2 * SIM_DT, speed)) {
        restart(nowMs);
        return;
      }
      time = follow(time, goal, dt, speed);
      craneTime = Math.max(craneTime, time - SIM_DT);
      // Its goal from the sim's goal (not from the clock), so it never runs
      // past the newest frame while the clock waits for the sim.
      const moverGoal = Math.min(goal, time) - SIM_DT - tickLagS(speed);
      moverTime = follow(moverTime, moverGoal, dt, speed);
    },
  };
}
