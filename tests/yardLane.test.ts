// Trucks in the one-way truck lane of a new container yard (GDD 4.3.3,
// sim/yardTraffic.ts): several at once in one yard, in at one end, out at
// the other, never overlapping (safeGapM, no passing), never across the
// rows. Import (discharge), export (cargo owners bring them in, terminal
// trucks take them to the ship), two 20 ft on one truck, and a save in the
// middle of a queue that loads and runs on the same.
import { describe, expect, it } from 'vitest';
import rules from '../src/data/rules.json';
import type { Unit, Vec2, YardBlockShape } from '../src/shared/types';
import { YARD_ROW_WIDTH_M } from '../src/shared/geometry';
import { acrossOf, rowsAcross } from '../src/shared/yardMachines';
import { alongOf } from '../src/sim/rail';
import { bookExports } from '../src/sim/cargo';
import { stepWorld } from '../src/sim/clock';
import { loadWorld, saveWorld } from '../src/sim/save/serialize';
import { addTug } from '../src/sim/systems/tugs';
import {
  EXPORT_YARD,
  YARD,
  exportTerminal,
  incomingShip,
  setWeather,
} from '../src/sim/testing/terminal';
import type { World } from '../src/sim/world';

const HOUR = 3600;

/** The widest truck that comes to a yard (a cargo owner's tractor), half of it. */
const HALF_WIDTH_M = rules.gateTrucks.truckModel.tractor.widthM / 2;

/** One step with faults off (as tests/terminalFlow.test.ts). */
function step(w: World): void {
  for (const u of w.units) delete u.riskS;
  w.containerChanges = [];
  stepWorld(w);
}

/** Where the trucks are: terminal trucks (units) and cargo owners' trucks off the road. */
function trucksAt(w: World): { id: number; pos: Vec2 }[] {
  const units = w.units
    .filter((u: Unit) => u.equipmentId === 'terminal-truck')
    .map((u) => ({ id: u.id, pos: u.pos }));
  const owners = w.jobs.flatMap((j) =>
    j.truckPos && j.truckId !== undefined ? [{ id: j.truckId, pos: j.truckPos }] : [],
  );
  return [...units, ...owners];
}

/** Trucks seen in a yard's end buffers, over the rows' width (where they turn in and out). */
let inBuffer = 0;

/** Checks one step: no overlap in a lane, nobody over the rows. Returns the trips per block. */
function look(w: World, blocks: Map<number, YardBlockShape>): Map<number, number> {
  const per = new Map<number, number>();
  for (const [blockId, shape] of blocks) {
    const trips = [...w.yardTrips].filter(([, t]) => t.blockId === blockId && t.entered);
    per.set(blockId, trips.length);
    // Along the lane: at least half of each plus the safe gap apart.
    for (let i = 0; i < trips.length; i++) {
      for (let k = i + 1; k < trips.length; k++) {
        const [, a] = trips[i]!;
        const [, b] = trips[k]!;
        const need = (a.lengthM + b.lengthM) / 2 + rules.traffic.safeGapM;
        expect(Math.abs(a.s - b.s), `trucks in block ${blockId}`).toBeGreaterThanOrEqual(
          need - 1e-6,
        );
      }
    }
    // Never across the rows: a truck beside the rows stays on the lane side. In the empty
    // buffers at the ends (GDD 4.3.3) it may cross their width: it turns in and out there.
    const block = w.yardBlocks.find((b) => b.id === blockId)!;
    const r = rowsAcross(shape, block);
    const rowsHalf = shape.lengthM / 2 - rules.yard.endBufferM;
    for (const t of trucksAt(w)) {
      const a = Math.abs(alongOf(shape, t.pos) - alongOf(shape, shape.center));
      const c = acrossOf(shape, t.pos);
      const overRows = c + HALF_WIDTH_M > r.start + 1e-6 && c - HALF_WIDTH_M < r.end - 1e-6;
      if (a > shape.lengthM / 2) continue;
      if (a > rowsHalf) {
        if (overRows) inBuffer++;
        continue;
      }
      expect(overRows, `truck ${t.id} over the rows of block ${blockId}`).toBe(false);
    }
  }
  return per;
}

describe('the truck lane of a new container yard', () => {
  it('three trucks at once: no overlap, no crossing the rows, all served, a save mid-queue', () => {
    const t = exportTerminal(6);
    const w0 = t.w;
    setWeather(w0, 'calm', 2, 100_000);
    const tug = addTug(w0);
    if (typeof tug === 'string') throw new Error(tug);
    const ship = incomingShip(w0, 40);
    const exports = bookExports(w0, ship, 24, w0.gameTime, w0.gameTime + 2 * HOUR);
    const imports = [...w0.containers.values()].filter((c) => c.flow === 'import');
    // Both yards are 6 rows of the new kind.
    expect(w0.yardBlocks.find((b) => b.id === t.yardId)!.rows).toBe(6);
    expect(YARD.widthM).toBeCloseTo(6 * YARD_ROW_WIDTH_M + 8.4, 9);
    const blocks = new Map<number, YardBlockShape>([
      [t.yardId, YARD],
      [t.exportYardId, EXPORT_YARD],
    ]);
    let w = w0;
    let most = 0;
    let pairs = 0;
    let saved = false;
    const end = w.gameTime + 60 * HOUR;
    const gone = () => !w.ships.some((s) => s.id === ship.id && s.state !== 'departing');
    while (!gone()) {
      if (w.gameTime >= end) throw new Error('not done after 60 game hours');
      step(w);
      const per = look(w, blocks);
      const now = Math.max(...per.values());
      most = Math.max(most, now);
      if (w.units.some((u) => (u.truckJobs?.length ?? 0) === 2)) pairs++;
      // A save in the middle of a queue: loads, saves the same, and runs on from it.
      if (!saved && now >= 2) {
        const json = saveWorld(w, 'test');
        const loaded = loadWorld(json);
        expect(saveWorld(loaded, 'test')).toBe(json);
        w = loaded;
        saved = true;
      }
    }
    expect(saved).toBe(true);
    expect(most).toBeGreaterThanOrEqual(3);
    expect(pairs).toBeGreaterThan(0); // two 20 ft on one truck
    expect(inBuffer).toBeGreaterThan(0); // in from the roads across the ends, through the buffers
    // All imports went to the import yard (or on out); all exports went on board.
    for (const c of imports) {
      const now = w.containers.get(c.id);
      if (now) expect(now.loc.at).not.toBe('ship');
    }
    for (const c of exports) {
      const now = w.containers.get(c.id);
      expect(now?.loc.at === 'ship' || now === undefined).toBe(true);
    }
  }, 120_000);
});
