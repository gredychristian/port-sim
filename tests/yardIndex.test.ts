// The yard stack index (sim/containerStore.ts): it always holds what a
// pass over every container finds, through a day of yard work and a save
// and load. And a look at the time per step with 200 and 2,000 containers
// (printed, not a limit: the speed of the machine running the tests varies).
import { describe, expect, it } from 'vitest';
import type { Container, YardBlockShape } from '../src/shared/types';
import { stepWorld } from '../src/sim/clock';
import { loadWorld, saveWorld } from '../src/sim/save/serialize';
import { stackIn } from '../src/sim/systems/yard';
import { berthedShip, build, equippedTerminal, runTo } from '../src/sim/testing/terminal';
import type { World } from '../src/sim/world';

type Stacks = Record<string, number[]>;

/** Every yard stack, worked out again from all the containers: "block:bay:row" -> ids, bottom first. */
function recount(w: World): Stacks {
  const lists = new Map<string, Container[]>();
  for (const c of w.containers.values()) {
    if (c.loc.at !== 'yard') continue;
    const k = `${c.loc.blockId}:${c.loc.bay}:${c.loc.row}`;
    lists.set(k, [...(lists.get(k) ?? []), c]);
  }
  const tier = (c: Container) => (c.loc.at === 'yard' ? c.loc.tier : 0);
  const out: Stacks = {};
  for (const [k, list] of lists) out[k] = list.sort((a, b) => tier(a) - tier(b)).map((c) => c.id);
  return out;
}

/** The same from the index. */
function indexed(w: World): Stacks {
  const out: Stacks = {};
  for (const b of w.yardBlocks) {
    for (const [key, list] of w.containers.stacksIn(b.id)) {
      const bay = Math.floor(key / 100_000);
      out[`${b.id}:${bay}:${key - bay * 100_000}`] = list.map((c) => c.id);
    }
  }
  return out;
}

/** Extra import blocks south of the terminal, with no machine (no work goes there). */
const fillerBlock = (k: number): YardBlockShape => ({
  type: 'yardBlock',
  center: { x: 1000, z: -1300 - k * 60 },
  rotation: 0,
  lengthM: 200,
  widthM: 40,
  use: 'import',
});

/** Puts 20 ft containers in the filler blocks until the world holds `total` containers. */
function fillTo(w: World, total: number): void {
  let k = 0;
  let [blockId] = build(w, fillerBlock(k));
  while (w.containers.size < total) {
    const s = stackIn(w, blockId!, 20);
    if (!s) {
      [blockId] = build(w, fillerBlock(++k));
      continue;
    }
    const tier = (w.containers.stacksIn(s.blockId).get(s.bay * 100_000 + s.row)?.length ?? 0) + 1;
    const c: Container = {
      id: w.nextId++,
      code: 'TSTU0000000',
      size: 20,
      highCube: false,
      weightT: 12,
      flow: 'import',
      lineId: 'lembayung',
      contractId: 0,
      loc: { at: 'yard', blockId: s.blockId, bay: s.bay, row: s.row, tier },
    };
    w.containers.set(c.id, c);
  }
}

describe('the yard stack index', () => {
  it('equals the stacks worked out again, through a day of yard work and a save and load', () => {
    const { w } = equippedTerminal(3);
    berthedShip(w, 60);
    const end = w.gameTime + 24 * 3600;
    let checks = 0;
    let moved = 0;
    while (w.gameTime < end) {
      runTo(w, w.gameTime + 900);
      moved += w.containerChanges.filter((c) => c.type === 'move').length;
      w.containerChanges = [];
      expect(indexed(w)).toEqual(recount(w));
      checks++;
    }
    expect(checks).toBe(96);
    expect(moved).toBeGreaterThan(100); // the yard really worked
    expect(Object.keys(recount(w)).length).toBeGreaterThan(5);

    const loaded = loadWorld(saveWorld(w, 'now'));
    expect(indexed(loaded)).toEqual(recount(loaded));
    expect(indexed(loaded)).toEqual(indexed(w));
  }, 120_000);

  it('time per step with 200 and 2,000 containers (printed)', () => {
    const msPerStep: Record<number, number> = {};
    let yardJobs = 0;
    for (const total of [200, 2000]) {
      const { w } = equippedTerminal(4);
      berthedShip(w, 150);
      fillTo(w, total);
      expect(w.containers.size).toBe(total);
      // The ship is unloaded; then every owner comes for its container at once, a busy hour:
      // their trucks queue at the block, and the reach stacker digs containers out.
      runTo(w, w.gameTime + 8 * 3600);
      for (const j of w.jobs)
        if (j.kind === 'pickup' && j.stage === 'waiting') j.startAt = w.gameTime;
      runTo(w, w.gameTime + 1800);
      const steps = 3600;
      let jobs = 0;
      const t0 = performance.now();
      for (let i = 0; i < steps; i++) {
        stepWorld(w);
        if (i % 60 === 0) jobs += w.jobs.filter((j) => j.stage === 'yard').length;
      }
      msPerStep[total] = (performance.now() - t0) / steps;
      yardJobs = Math.max(yardJobs, jobs / (steps / 60));
    }
    console.log(
      `time per step: 200 containers ${msPerStep[200]!.toFixed(3)} ms, ` +
        `2000 containers ${msPerStep[2000]!.toFixed(3)} ms ` +
        `(about ${yardJobs.toFixed(1)} jobs at the yard block)`,
    );
    expect(yardJobs).toBeGreaterThan(1); // the yard was at work while timed
  }, 120_000);
});
