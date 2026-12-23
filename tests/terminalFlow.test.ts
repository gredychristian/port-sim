// A busy terminal across the systems: several HMCs on one quay, several
// yard machines per container yard, and ships one after another. Checks
// that the machines never lock each other (sim/rail.ts): idle machines
// make way, the cranes split a ship into zones, the yard machines keep
// their distance, and the export yard keeps room for the ship at the quay
// first (GDD 3.6, 4.3). Weather and faults are off here, so what is
// measured is the flow alone.
import { describe, expect, it } from 'vitest';
import type { Contract, QuayShape, Ship, Unit, YardBlockShape } from '../src/shared/types';
import { stepWorld } from '../src/sim/clock';
import { bookExports } from '../src/sim/cargo';
import { craneLaneM } from '../src/sim/hatches';
import { quayOf, quayPoint } from '../src/sim/quays';
import { acceptContract, makeOffer } from '../src/sim/systems/contracts';
import { addTug } from '../src/sim/systems/tugs';
import {
  EXPORT_YARD,
  GATE,
  YARD,
  addUnit,
  build,
  incomingShip,
  road,
  seaWorld,
  setWeather,
  yardLoop,
  MAIN_ROAD_Z,
} from '../src/sim/testing/terminal';
import { roomIn } from '../src/sim/systems/yard';
import { yardLengthM } from '../src/shared/yard';
import rules from '../src/data/rules.json';
import { workSpot } from '../src/sim/yardWork';
import type { World } from '../src/sim/world';

const HOUR = 3600;

/** A 350 m quay on the east coast, its land side where the main road ends. */
const LONG_QUAY: QuayShape = {
  type: 'quay',
  center: { x: 2015, z: -1000 },
  rotation: Math.PI / 2,
  lengthM: 350,
  widthM: 60,
};

interface Busy {
  w: World;
  quayId: number;
  importId: number;
  exportId: number;
  cranes: Unit[];
}

/**
 * The terminal with `cranes` HMCs 30 m apart in the middle of the quay,
 * `perYard` reach stackers in each container yard (spread along it), and
 * `trucks` terminal trucks in the pool. Calm weather for good.
 */
function busyTerminal(
  cranes: number,
  perYard: number,
  trucks: number,
  exportYard: YardBlockShape = EXPORT_YARD,
): Busy {
  const w = seaWorld();
  const [, , , quayId, importId, exportId] = build(
    w,
    GATE,
    road(40, -1000, 185, -1000),
    road(215, -1000, 1985, -1000),
    LONG_QUAY,
    YARD,
    exportYard,
    // Loops with room to queue on (oneWayLoop reachM): the trucks waiting to come in
    // do not stand on the main road where those coming out join it.
    ...yardLoop(YARD, MAIN_ROAD_Z, YARD.lengthM / 2 + 40),
    ...yardLoop(exportYard, MAIN_ROAD_Z, exportYard.lengthM / 2 + 40),
  );
  expect(w.pathWarnings).toEqual([]);
  const quay = quayOf(w, quayId)!;
  const list: Unit[] = [];
  for (let i = 0; i < cranes; i++) {
    const along = (i - (cranes - 1) / 2) * 30;
    const u = addUnit(w, 'hmc-lhm-420', quayPoint(w, quay, along, craneLaneM(quay)), {
      at: 'quay',
      quayId: quayId!,
    });
    u.heading = quay.rotation;
    list.push(u);
  }
  for (const [blockId, shape] of [
    [importId!, YARD],
    [exportId!, exportYard],
  ] as const) {
    for (let i = 0; i < perYard; i++) {
      const along = (i - (perYard - 1) / 2) * 60;
      const u = addUnit(w, 'reach-stacker-45', shape.center, { at: 'yard', blockId });
      u.pos = workSpot(w, u, blockId, along)!;
      u.heading = shape.rotation;
    }
  }
  for (let i = 0; i < trucks; i++) addUnit(w, 'terminal-truck', GATE.center, { at: 'pool' });
  setWeather(w, 'calm', 2, 100_000);
  return { w, quayId: quayId!, importId: importId!, exportId: exportId!, cranes: list };
}

/**
 * One step with faults off: the risk a unit ran is dropped before the
 * maintenance system draws from it. Free tugboats fetch anchored ships by
 * themselves (systems/tugs.ts).
 */
function step(w: World): void {
  for (const u of w.units) delete u.riskS;
  w.containerChanges = [];
  stepWorld(w);
}

/** Two tugboats in the basin. */
function addTugs(w: World, n = 2): void {
  for (let i = 0; i < n; i++) {
    const tug = addTug(w);
    if (typeof tug === 'string') throw new Error(tug);
  }
}

/** A contract of a feeder that enters the map after arriveAfterS, with these containers. */
function contract(w: World, arriveAfterS: number, importTeu: number, exportTeu: number): Contract {
  const offer = makeOffer(w, arriveAfterS);
  offer.importTeu = importTeu;
  offer.exportTeu = exportTeu;
  const r = acceptContract(w, offer.id);
  if (!r.ok) throw new Error(r.reason);
  return w.contracts.active.find((c) => c.id === r.id)!;
}

/** The contract is closed and its ship was served (not sent away). */
const served = (w: World, c: Contract) =>
  w.contracts.history.some((h) => h.id === c.id && h.outcome !== 'missed');

function run(w: World, done: () => boolean, limitS: number, each?: () => void): void {
  const end = w.gameTime + limitS;
  while (!done()) {
    if (w.gameTime >= end) throw new Error(`not done after ${limitS / HOUR} game hours`);
    step(w);
    each?.();
  }
}

const discharging = (w: World, ship: Ship) =>
  w.jobs.some((j) => j.kind === 'discharge' && j.stage === 'quay' && j.shipId === ship.id);

describe('a busy terminal', () => {
  it('4 HMCs share one ship: at least 2 work on average while it is unloaded, and it leaves', () => {
    const { w, cranes } = busyTerminal(4, 3, 16);
    addTugs(w, 1);
    const ship = incomingShip(w, 160);
    bookExports(w, ship, 100, w.gameTime, w.gameTime + 4 * HOUR);
    run(w, () => ship.state === 'berthed', 12 * HOUR);
    let steps = 0;
    let working = 0;
    run(
      w,
      () => !discharging(w, ship),
      24 * HOUR,
      () => {
        steps++;
        working += cranes.filter((c) => c.state === 'working').length;
      },
    );
    expect(working / steps).toBeGreaterThanOrEqual(2);
    run(w, () => ship.state === 'departing' || !w.ships.includes(ship), 48 * HOUR);
  }, 120_000);

  it('4 ships one after another: all are served, and no berthed hour passes without a move', () => {
    const { w } = busyTerminal(2, 2, 12);
    addTugs(w);
    const list = [0, 1, 2, 3].map((i) => contract(w, (1 + 14 * i) * HOUR, 120, 90));
    let quietSince = w.gameTime;
    let longest = 0;
    run(
      w,
      () => list.every((c) => served(w, c)),
      110 * HOUR,
      () => {
        const berthed = w.ships.some((s) => s.state === 'berthed');
        if (!berthed || w.containerChanges.length > 0) quietSince = w.gameTime;
        longest = Math.max(longest, w.gameTime - quietSince);
      },
    );
    expect(longest).toBeLessThan(HOUR);
  }, 240_000);

  it('a small export yard keeps its room for the first ship: that ship is still served', () => {
    const small: YardBlockShape = { ...EXPORT_YARD, lengthM: yardLengthM(5, rules.yard) };
    const { w, exportId } = busyTerminal(2, 2, 12, small);
    addTugs(w);
    const room = roomIn(w, exportId, 20) + 2 * roomIn(w, exportId, 40);
    // Each ship books 40% of the yard (TEU): together they are more than it holds.
    const teu = Math.floor(room * 0.4);
    const first = contract(w, 6 * HOUR, 60, teu);
    const later = [contract(w, 30 * HOUR, 60, teu), contract(w, 40 * HOUR, 60, teu)];
    // The shippers of the later ships come first, those of the first ship last.
    for (const job of w.jobs) {
      if (job.kind !== 'receive') continue;
      const early = later.some((c) => c.shipId === job.shipId);
      job.startAt = early ? w.gameTime + (job.id % 60) * 60 : 3 * HOUR + (job.id % 60) * 60;
    }
    // Served long before the next ship comes to load (and frees the yard).
    run(w, () => served(w, first), 28 * HOUR);
  }, 240_000);
});
