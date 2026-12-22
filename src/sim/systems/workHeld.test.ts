// Why a berthed ship's work waits (systems/jobs.ts workHeld), the stalled
// flag the flow card reads (ShipView.stalled), and what each unit at its
// post is doing (sim/unitTask.ts).
import { describe, expect, it } from 'vitest';
import rules from '../../data/rules.json';
import type { Container, ContainerSize, Job, Ship, Unit } from '../../shared/types';
import { bookExports } from '../cargo';
import { bayCenter } from '../hatches';
import { alongOf, atAlong, halfLengthM } from '../rail';
import {
  EXPORT_YARD,
  QUAY,
  addUnit,
  berthedShip,
  build,
  equippedTerminal,
  exportTerminal,
  fetchShip,
  incomingShip,
  runTo,
  runUntil,
  setWeather,
  yardLoop,
  MAIN_ROAD_Z,
} from '../testing/terminal';
import { unitTask } from '../unitTask';
import type { World } from '../world';
import { shipWork, workHeld } from './jobs';
import { shipClassOf, shipViews } from './ships';
import { stackIn } from './yard';

/** Fills every stack of a block's lanes of one size to the top (containers put straight in). */
function fillBlock(w: World, blockId: number, size: ContainerSize): void {
  for (let s = stackIn(w, blockId, size); s; s = stackIn(w, blockId, size)) {
    const stack = s;
    const tier =
      [...w.containers.values()].filter(
        (c) =>
          c.loc.at === 'yard' &&
          c.loc.blockId === stack.blockId &&
          c.loc.bay === stack.bay &&
          c.loc.row === stack.row,
      ).length + 1;
    const c: Container = {
      id: w.nextId++,
      code: 'FULL',
      size,
      highCube: false,
      weightT: 10,
      flow: 'import',
      lineId: 'lembayung',
      contractId: 0,
      loc: { at: 'yard', ...stack, tier },
    };
    w.containers.set(c.id, c);
  }
}

const jobOfTruck = (w: World, truck: Unit): Job | undefined =>
  w.jobs.find((j) => j.id === truck.truckJobs?.[0]);

const viewOf = (w: World, ship: Ship) => shipViews(w, shipWork(w)).find((v) => v.id === ship.id)!;

describe('why the work of a berthed ship waits (workHeld)', () => {
  it('cranes waiting for a terminal truck', () => {
    const { w, trucks } = equippedTerminal(1);
    const ship = berthedShip(w, 40);
    runUntil(w, () => workHeld(w, ship) === 'Menunggu truk terminal: semua truk sedang bekerja.');
    expect(trucks[0]!.truckJobs).toBeDefined();
  });

  it('a truck waiting in a block whose yard machines are down', () => {
    const { w, stacker, yardId } = equippedTerminal(1);
    // A second import block, so the yard as a whole still works.
    const [otherId] = build(
      w,
      { ...EXPORT_YARD, use: 'import' },
      ...yardLoop(EXPORT_YARD, MAIN_ROAD_Z),
    );
    const other = addUnit(w, 'reach-stacker-45', EXPORT_YARD.center, {
      at: 'yard',
      blockId: otherId!,
    });
    const ship = berthedShip(w, 40);
    runUntil(
      w,
      () =>
        jobOfTruck(
          w,
          w.units.find((u) => u.kind === 'terminalTruck')!,
        )?.stage === 'toYard',
    );
    const truck = w.units.find((u) => u.kind === 'terminalTruck')!;
    const to = jobOfTruck(w, truck)!.to!.blockId;
    const machine = to === yardId ? stacker : other;
    machine.state = 'broken';
    machine.fault = 'breakdown';
    runUntil(w, () => jobOfTruck(w, truck)?.stage === 'yard');
    const name = w.structures.find((s) => s.id === to)!.name;
    expect(workHeld(w, ship)).toBe(
      `Menunggu alat CY: RTG atau reach stacker di ${name} sedang rusak atau diservis.`,
    );
  });

  it('the import yard full for one size: says which', () => {
    const { w, yardId } = equippedTerminal(1);
    fillBlock(w, yardId, 40);
    const ship = berthedShip(w, 40); // both sizes on board
    expect(workHeld(w, ship)).toBe('Container yard impor penuh untuk container 40 ft.');
    fillBlock(w, yardId, 20);
    expect(workHeld(w, ship)).toBe('Container yard impor penuh.');
  });

  it('exports still to come by road, and the export yard full for them', () => {
    const { w, exportYardId } = exportTerminal(1);
    const ship = incomingShip(w, 0);
    const later = w.gameTime + 10 * 24 * 3600; // their trucks come long after the ship berths
    const booked = bookExports(w, ship, 20, later, later);
    fetchShip(w, ship);
    expect(workHeld(w, ship)).toBe(
      `Menunggu ${booked.length} container ekspor dari truk pemilik barang.`,
    );
    expect(booked.some((c) => c.size === 20)).toBe(true);
    fillBlock(w, exportYardId, 20);
    expect(workHeld(w, ship)).toBe('Container yard ekspor penuh untuk container 20 ft.');
  });

  it('an HMC that cannot reach the ship past a broken one', () => {
    const { w, hmc, quayId } = equippedTerminal(1);
    const ship = berthedShip(w, 40);
    const cls = shipClassOf(ship.classId)!;
    const bays = Array.from({ length: cls.stowage.bays40 }, (_, p) =>
      alongOf(QUAY, bayCenter(ship, cls, p)),
    );
    const lo = Math.min(...bays);
    const hi = Math.max(...bays);
    // Both cranes on the side of the quay with more room, the broken one nearer the ship.
    const side = lo + QUAY.lengthM / 2 > QUAY.lengthM / 2 - hi ? -1 : 1;
    const end = side < 0 ? lo : hi;
    const broken = addUnit(w, 'hmc-lhm-420', QUAY.center, { at: 'quay', quayId });
    const gap = halfLengthM(hmc) + halfLengthM(broken) + 2;
    broken.pos = atAlong(QUAY, hmc.pos, end + side * gap);
    hmc.pos = atAlong(QUAY, hmc.pos, end + side * 2 * gap);
    broken.heading = hmc.heading;
    broken.state = 'broken';
    broken.fault = 'breakdown';
    expect(workHeld(w, ship)).toBe(`HMC terhalang ${broken.name} yang rusak atau diservis.`);
    // Once it is repaired, nothing is in the way.
    broken.state = 'idle';
    delete broken.fault;
    expect(workHeld(w, ship)).not.toMatch(/^HMC terhalang/);
  });

  it('the wind over the cranes limit', () => {
    const { w } = equippedTerminal(1);
    const ship = berthedShip(w, 4);
    setWeather(w, 'storm', 25, 6);
    expect(workHeld(w, ship)).toBe(
      'Angin 25 m/s di atas batas aman: HMC berhenti sampai angin reda.',
    );
  });
});

describe('stalled work (the flow card, ShipView.stalled)', () => {
  it('is flagged after stalledAfterS without a move, and cleared once a container moves', () => {
    const { w, hmc } = equippedTerminal(1);
    hmc.state = 'broken'; // no crane works at first
    hmc.fault = 'breakdown';
    const ship = berthedShip(w, 4);
    runTo(w, w.gameTime + rules.jobs.stalledAfterS - 60);
    expect(viewOf(w, ship).stalled).toBe(false);
    runTo(w, w.gameTime + 60);
    expect(viewOf(w, ship)).toMatchObject({
      stalled: true,
      workHeld: 'Semua HMC di dermaga ini sedang rusak atau diservis.',
    });
    hmc.state = 'idle';
    delete hmc.fault;
    runUntil(w, () => (ship.tally?.discharged ?? 0) > 0);
    expect(viewOf(w, ship).stalled).toBe(false);
  });
});

describe('what a unit at its post is doing (unitTask)', () => {
  it('waits for work, then for the crane, then to be lifted in the yard', () => {
    const { w, hmc, stacker, trucks } = equippedTerminal(1);
    const truck = trucks[0]!;
    for (const u of [hmc, stacker, truck]) expect(unitTask(w, u)).toBe('Menunggu tugas');
    berthedShip(w, 40);
    runUntil(
      w,
      () => jobOfTruck(w, truck)?.truckParked === true && jobOfTruck(w, truck)?.stage === 'quay',
    );
    expect(unitTask(w, truck)).toBe(`Menunggu ${hmc.name}`);
    const yardName = w.structures.find((s) => s.type === 'yardBlock')!.name;
    runUntil(w, () => jobOfTruck(w, truck)?.stage === 'toYard');
    expect(unitTask(w, truck)).toBe(`Membawa container impor ke ${yardName}`);
    runUntil(w, () => jobOfTruck(w, truck)?.stage === 'yard');
    expect(unitTask(w, truck)).toBe(`Menunggu diangkat di ${yardName}`);
    runUntil(w, () => stacker.jobId !== undefined);
    expect(unitTask(w, stacker)).toMatch(/^(Menurunkan|Memindahkan)/);
    expect(unitTask(w, { ...truck, state: 'broken' })).toBeNull();
  });
});
