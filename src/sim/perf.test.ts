import { describe, expect, it } from 'vitest';
import { MOVER_STRIDE } from '../shared/protocol';
import { stepWorld } from './clock';
import {
  PERF_CONTAINERS,
  PERF_MAX_TIER,
  PERF_TRUCKS,
  perfMovers,
  perfShuffle,
  setupPerf,
} from './perf';
import { buildSnapshot } from './snapshot';
import { createWorld, type World } from './world';

function perfWorld(seed = 1): World {
  const w = createWorld({ mapId: 'test', mode: 'sandbox', seed });
  setupPerf(w);
  return w;
}

/** Checks that every container sits on a real stack: no gaps, no shared slot. */
function checkYard(w: World): void {
  const taken = new Set<string>();
  for (const s of w.perf!.stacks) {
    expect(s.ids.length).toBeLessThanOrEqual(PERF_MAX_TIER);
    s.ids.forEach((id, i) => {
      const c = w.containers.get(id)!;
      expect(c.size).toBe(s.size); // a stack holds one size only
      expect(c.loc).toEqual({
        at: 'yard',
        blockId: s.blockId,
        bay: s.bay,
        row: s.row,
        tier: i + 1,
      });
      const bays = s.size === 40 ? [s.bay, s.bay + 1] : [s.bay];
      for (const bay of bays) {
        const key = `${s.blockId}:${bay}:${s.row}:${i + 1}`;
        expect(taken.has(key)).toBe(false);
        taken.add(key);
      }
    });
  }
}

describe('perf test world', () => {
  it('creates exactly 20,000 containers in valid stacks', () => {
    const w = perfWorld();
    expect(w.containers.size).toBe(PERF_CONTAINERS);
    const sizes = new Set([...w.containers.values()].map((c) => c.size));
    expect(sizes).toEqual(new Set([20, 40]));
    checkYard(w);
  });

  it('is the same for the same seed', () => {
    const a = perfWorld(9);
    const b = perfWorld(9);
    expect([...a.containers.values()]).toEqual([...b.containers.values()]);
    expect(a.yardBlocks).toEqual(b.yardBlocks);
  });

  it('packs 200 trucks into the snapshot and moves them each step', () => {
    const w = perfWorld();
    const before = perfMovers(w);
    expect(before.length).toBe(PERF_TRUCKS * MOVER_STRIDE);
    stepWorld(w);
    const after = perfMovers(w);
    expect(after[0]).toBe(before[0]); // same id
    const moved = Math.hypot(after[2]! - before[2]!, after[3]! - before[3]!);
    expect(moved).toBeCloseTo(8, 1); // 8 m per game second
  });

  it('moves 50 containers per real second when the shuffle is on', () => {
    const w = perfWorld();
    perfShuffle(w, 1000);
    expect(w.containerChanges).toHaveLength(0); // off by default
    w.perf!.shuffle = true;
    for (let i = 0; i < 20; i++) perfShuffle(w, 50);
    const snap = buildSnapshot(w);
    expect(snap.containerChanges.length).toBeGreaterThan(45); // a move may rarely find no target
    expect(snap.containerChanges.length).toBeLessThanOrEqual(50);
    expect(w.containerChanges).toHaveLength(0); // drained by the snapshot
    expect(w.containers.size).toBe(PERF_CONTAINERS);
    checkYard(w);
  });
});
