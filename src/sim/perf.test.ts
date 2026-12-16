import { describe, expect, it } from 'vitest';
import {
  BAYS_PER_SLOT,
  YARD_GAP_M,
  YARD_SLOT_LENGTH_M,
  isYardBayValid,
  isYardPlacementValid,
  yardAcrossSpan,
  yardAlongSpan,
  yardSlotOf,
} from '../shared/geometry';
import { MOVER_STRIDE } from '../shared/protocol';
import type { ContainerLoc } from '../shared/types';
import rules from '../data/rules.json';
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
function checkStacks(w: World): void {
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

type YardLoc = Extract<ContainerLoc, { at: 'yard' }>;

/**
 * Checks the yard rules of GDD 4.3 from the containers alone: one size per
 * slot lane (the same slot in every row and tier, the lane size of the
 * block), 40 ft only on an even bay,
 * no container past a slot edge, and at least 40 cm between neighbours.
 */
function checkSlotRules(w: World): void {
  const blocks = new Map(w.yardBlocks.map((b) => [b.id, b]));
  const laneSize = new Map<string, number>(); // block:slot -> size seen
  const byRow = new Map<string, { start: number; end: number }[]>(); // tier-1 spans
  const rows = new Map<number, Set<number>>(); // block -> used rows

  for (const c of w.containers.values()) {
    expect(c.loc.at).toBe('yard');
    const loc = c.loc as YardLoc;
    const block = blocks.get(loc.blockId)!;
    expect(block.bays % BAYS_PER_SLOT).toBe(0);
    expect(block.slotSizes).toHaveLength(block.bays / BAYS_PER_SLOT);
    expect(isYardBayValid(loc.bay, c.size, block.bays)).toBe(true);
    expect(isYardPlacementValid(block, loc.bay, loc.row, c.size)).toBe(true);

    // One size per slot lane, in every row and tier: the size the lane says.
    const slot = yardSlotOf(loc.bay);
    expect(c.size).toBe(block.slotSizes[slot]);
    const key = `${loc.blockId}:${slot}`;
    const size = laneSize.get(key);
    if (size === undefined) laneSize.set(key, c.size);
    else expect(c.size).toBe(size);

    // The container stays inside its slot.
    const span = yardAlongSpan(loc.bay, c.size);
    expect(span.start).toBeGreaterThanOrEqual(slot * YARD_SLOT_LENGTH_M);
    expect(span.end).toBeLessThanOrEqual((slot + 1) * YARD_SLOT_LENGTH_M);

    if (loc.tier === 1) {
      const rowKey = `${loc.blockId}:${loc.row}`;
      const list = byRow.get(rowKey) ?? [];
      list.push(span);
      byRow.set(rowKey, list);
      const used = rows.get(loc.blockId) ?? new Set<number>();
      used.add(loc.row);
      rows.set(loc.blockId, used);
    }
  }

  // 40 cm between containers along a row (inside a slot and between slots).
  for (const list of byRow.values()) {
    list.sort((p, q) => p.start - q.start);
    for (let i = 1; i < list.length; i++) {
      expect(list[i]!.start - list[i - 1]!.end).toBeGreaterThanOrEqual(YARD_GAP_M - 1e-9);
    }
  }
  // 40 cm between neighbouring rows.
  for (const used of rows.values()) {
    for (const row of used) {
      if (!used.has(row + 1)) continue;
      const gap = yardAcrossSpan(row + 1).start - yardAcrossSpan(row).end;
      expect(gap).toBeGreaterThanOrEqual(YARD_GAP_M - 1e-9);
    }
  }
}

function checkYard(w: World): void {
  checkStacks(w);
  checkSlotRules(w);
}

describe('perf test world', () => {
  it('creates exactly 20,000 containers in valid stacks', () => {
    const w = perfWorld();
    expect(w.containers.size).toBe(PERF_CONTAINERS);
    const sizes = new Set([...w.containers.values()].map((c) => c.size));
    expect(sizes).toEqual(new Set([20, 40]));
    checkYard(w);
  });

  it('never mixes sizes in a slot lane across the rows', () => {
    const w = perfWorld();
    const sizes = new Map<string, Set<number>>(); // block:slot -> sizes in it
    for (const c of w.containers.values()) {
      if (c.loc.at !== 'yard') continue;
      const key = `${c.loc.blockId}:${yardSlotOf(c.loc.bay)}`;
      sizes.set(key, (sizes.get(key) ?? new Set()).add(c.size));
    }
    for (const s of sizes.values()) expect(s.size).toBe(1);
    const laneSizes = w.yardBlocks.flatMap((b) => b.slotSizes);
    expect(new Set(laneSizes)).toEqual(new Set([20, 40]));
  });

  it('keeps the lane sizes after the shuffle', () => {
    const w = perfWorld();
    w.perf!.shuffle = true;
    for (let i = 0; i < 100; i++) perfShuffle(w, 100); // about 500 moves
    checkSlotRules(w);
  });

  it('puts about 2/3 of the TEU in 40 ft containers (rules.json)', () => {
    const w = perfWorld();
    let teu = 0;
    let teu40 = 0;
    for (const c of w.containers.values()) {
      const t = c.size === 40 ? 2 : 1;
      teu += t;
      if (c.size === 40) teu40 += t;
    }
    expect(rules.containerMix.teuShare40ft).toBeCloseTo(2 / 3, 2);
    expect(Math.abs(teu40 / teu - rules.containerMix.teuShare40ft)).toBeLessThan(0.02);
  });

  it('fills 40 ft slots with one stack and 20 ft slots with two', () => {
    const w = perfWorld();
    const slots = new Map<string, number[]>(); // block:row:slot -> bays used
    for (const s of w.perf!.stacks) {
      const key = `${s.blockId}:${s.row}:${yardSlotOf(s.bay)}`;
      slots.set(key, [...(slots.get(key) ?? []), s.bay]);
      if (s.size === 40) expect(s.bay % BAYS_PER_SLOT).toBe(0);
    }
    const shapes = new Set([...slots.values()].map((bays) => bays.length));
    expect(shapes).toEqual(new Set([1, 2])); // one 40 ft stack or two 20 ft stacks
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
