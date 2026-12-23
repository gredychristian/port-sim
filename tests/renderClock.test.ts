// The drawing clock (render/renderClock.ts) with the sim's real Clock
// (sim/clock.ts): the worker ticks every 50 to 56 ms (random, fixed
// seed), the screen draws at 60 FPS, and an object moves at a steady
// speed in game time. The picture must move every frame, by the right
// amount (docs/architecture.md section 6, "Kehalusan gerak di layar").
import { describe, expect, it } from 'vitest';
import { FrameHistory } from '../src/render/frameHistory';
import { createRenderClock } from '../src/render/renderClock';
import type { Speed } from '../src/shared/protocol';
import { SIM_DT } from '../src/shared/time';
import { Clock } from '../src/sim/clock';

/** mulberry32: the same numbers for the same seed. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FRAME_MS = 1000 / 60;
const V = 8; // m per game second

interface DrawnFrame {
  nowMs: number;
  x: number; // the object, drawn at moverTime
  time: number;
  moverTime: number;
  craneTime: number;
  speed: Speed;
  clockTime: number; // the last snapshot's
}

/**
 * Runs the worker and the screen side by side for realMs. The worker's
 * speed follows `speedAt` (real ms -> speed). The object is at V x
 * gameTime. Returns every drawn frame.
 */
function run(realMs: number, speedAt: (ms: number) => Speed, seed = 7): DrawnFrame[] {
  const random = rng(seed);
  const simClock = new Clock();
  const clock = createRenderClock();
  const history = new FrameHistory<number>();
  let gameTime = 0;
  let lastTickMs = 0;
  let nextTick = 0;
  let nextFrame = 0;
  let speed = speedAt(0);
  let clockTime = 0;
  const out: DrawnFrame[] = [];
  while (nextFrame <= realMs) {
    if (nextTick <= nextFrame) {
      // A worker tick: the owed steps, then the snapshot (it arrives at once).
      const now = nextTick;
      gameTime += simClock.stepsFor(now - lastTickMs, speed) * SIM_DT;
      lastTickMs = now;
      clockTime = gameTime + simClock.fraction * SIM_DT;
      history.push(gameTime, V * gameTime);
      clock.push(clockTime, speed, now);
      speed = speedAt(now); // a speed change counts from the next tick
      nextTick = now + 50 + random() * 6;
      continue;
    }
    const now = nextFrame;
    clock.update(now);
    const p = history.around(clock.moverTime, (x) => x);
    const x = p ? p.a + (p.b - p.a) * p.f : 0;
    out.push({
      nowMs: now,
      x,
      time: clock.time,
      moverTime: clock.moverTime,
      craneTime: clock.craneTime,
      speed,
      clockTime,
    });
    nextFrame += FRAME_MS;
  }
  return out;
}

/** Checks every frame from 1 real second after the object starts moving on screen. */
function expectSmooth(frames: DrawnFrame[], speed: number): void {
  const start = frames.findIndex((f) => f.x > 0);
  expect(start).toBeGreaterThan(0);
  const from = frames[start]!.nowMs + 1000;
  let checked = 0;
  for (let i = start + 1; i < frames.length; i++) {
    if (frames[i]!.nowMs < from) continue;
    const moved = frames[i]!.x - frames[i - 1]!.x;
    const ideal = V * speed * (FRAME_MS / 1000);
    expect(moved).toBeGreaterThan(0); // moves every frame
    expect(Math.abs(moved - ideal)).toBeLessThanOrEqual(ideal * 0.05);
    checked++;
  }
  expect(checked).toBeGreaterThan(100);
}

describe('the drawing clock (render/renderClock.ts)', () => {
  it('1x: the object moves every frame, within 5% of its real speed', () => {
    const frames = run(8000, () => 1);
    expectSmooth(frames, 1);
    // About one second behind the sim: fine at 1x.
    const last = frames[frames.length - 1]!;
    expect(last.clockTime - last.moverTime).toBeGreaterThan(0.5);
    expect(last.clockTime - last.moverTime).toBeLessThan(1.5);
  });

  it('60x: the object moves every frame, within 5% of its real speed', () => {
    expectSmooth(
      run(8000, () => 60),
      60,
    );
  });

  it('works for other seeds too', () => {
    for (const seed of [1, 2, 3]) {
      expectSmooth(
        run(5000, () => 1, seed),
        1,
      );
      expectSmooth(
        run(5000, () => 60, seed),
        60,
      );
    }
  });

  it('never goes back, and the crane time is SIM_DT behind the clock', () => {
    const frames = run(6000, () => 60);
    for (let i = 1; i < frames.length; i++) {
      expect(frames[i]!.time).toBeGreaterThanOrEqual(frames[i - 1]!.time);
      expect(frames[i]!.moverTime).toBeGreaterThanOrEqual(frames[i - 1]!.moverTime);
      expect(frames[i]!.craneTime).toBeGreaterThanOrEqual(frames[i - 1]!.craneTime);
    }
    const last = frames[frames.length - 1]!;
    expect(last.craneTime).toBeCloseTo(last.time - SIM_DT, 9);
    expect(last.moverTime).toBeLessThan(last.craneTime);
  });

  it('stops at pause', () => {
    const frames = run(6000, (ms) => (ms < 3000 ? 60 : 0));
    const paused = frames.filter((f) => f.nowMs > 3600);
    const first = paused[0]!;
    for (const f of paused) {
      expect(f.time).toBe(first.time); // the clock stands still
      // At most one tick's guess at 60x past the sim (it paused after that guess).
      expect(f.time).toBeLessThanOrEqual(f.clockTime + 0.056 * 60);
      expect(f.craneTime).toBe(f.time - SIM_DT);
    }
    // The object stops too (after gliding to its last pose).
    const late = frames.filter((f) => f.nowMs > 5000);
    expect(late[late.length - 1]!.x).toBeCloseTo(late[0]!.x, 2);
  });

  it('60x to 1x and back: never goes back, keeps moving', () => {
    for (const speedAt of [
      (ms: number): Speed => (ms < 3000 ? 60 : 1),
      (ms: number): Speed => (ms < 3000 ? 1 : 60),
    ]) {
      const frames = run(11000, speedAt);
      for (let i = 1; i < frames.length; i++) {
        expect(frames[i]!.time).toBeGreaterThan(frames[i - 1]!.time);
        expect(frames[i]!.moverTime).toBeGreaterThan(frames[i - 1]!.moverTime);
        if (frames[i]!.nowMs > 2000) expect(frames[i]!.x).toBeGreaterThan(frames[i - 1]!.x);
      }
      // Smooth again at the new speed, once the picture caught up.
      const end = frames.filter((f) => f.nowMs > 9000);
      const newSpeed = speedAt(6000);
      for (let i = 1; i < end.length; i++) {
        const moved = end[i]!.x - end[i - 1]!.x;
        const ideal = V * newSpeed * (FRAME_MS / 1000);
        expect(Math.abs(moved - ideal)).toBeLessThanOrEqual(ideal * 0.05);
      }
    }
  });

  it('a load to an earlier time starts over there (reset at the new full state)', () => {
    const clock = createRenderClock();
    clock.push(5000, 60, 0);
    clock.update(16);
    clock.update(500);
    expect(clock.time).toBeGreaterThan(5000);
    clock.reset();
    clock.push(1200, 60, 520);
    clock.update(536);
    expect(clock.time).toBeCloseTo(1200 + 0.016 * 60, 6);
    expect(clock.craneTime).toBeLessThan(1200);
    expect(clock.moverTime).toBeLessThan(1200);
  });

  it('jumps ahead when far behind, without a reset (a tab long in the background)', () => {
    const clock = createRenderClock();
    clock.push(100, 1, 0);
    clock.update(16);
    // No frames for a minute, the snapshots went on.
    clock.push(160, 1, 60000);
    clock.update(60016);
    expect(clock.time).toBeCloseTo(160.016, 6);
    // Back in time only with a reset (a new full state): without one it waits.
    clock.push(10, 1, 60050);
    clock.update(60066);
    expect(clock.time).toBeGreaterThan(160.016);
  });
});
