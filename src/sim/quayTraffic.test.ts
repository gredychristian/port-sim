import { describe, expect, it } from 'vitest';
import { bookExports } from './cargo';
import { stepWorld } from './clock';
import { equipmentItem } from './equipment';
import { QUAY_LANES, laneLayout, quayOf, straightHalfM, turnRadiusM } from './quays';
import { rebuildRoadGraph } from './nav/roadGraph';
import { quayLoop } from './quayTraffic';
import { updateSeaWarnings } from './sea';
import { chooseBerth } from './systems/tugs';
import {
  QUAY,
  berthedShip,
  road,
  equippedTerminal,
  exportTerminal,
  fetchShip,
  incomingShip,
  runUntil,
} from './testing/terminal';
import type { Unit, Vec2 } from '../shared/types';
import rules from '../data/rules.json';

/** A point of the test quay in its own frame: u along (north = +u), f in from its front (east edge). */
const local = (p: Vec2) => ({
  u: -(p.z - QUAY.center.z),
  f: QUAY.center.x + QUAY.widthM / 2 - p.x,
});
const onIt = (p: Vec2) => {
  const l = local(p);
  return Math.abs(l.u) < QUAY.lengthM / 2 && l.f > 0 && l.f < QUAY.widthM;
};

describe('quay lanes and the truck loop', () => {
  it('is a closed loop: the passing lane, a turn at each end, the return lane at the back', () => {
    const { w, quayId } = equippedTerminal(1);
    const quay = quayOf(w, quayId)!;
    const loop = quayLoop(quay);
    const lanes = laneLayout(quay);
    const c = straightHalfM(quay);
    const r = turnRadiusM(quay);
    expect(r).toBe(rules.quay.turnRadiusM);
    expect(loop.straightM).toBeCloseTo(2 * c, 9);
    expect(loop.passF).toBeCloseTo(QUAY_LANES.passM, 9);
    expect(loop.returnF).toBeCloseTo(QUAY.widthM - rules.quay.returnLaneM / 2, 9);
    const truckW = equipmentItem('terminal-truck')!.footprint.widthM;
    for (const p of loop.pts) {
      // On the quay, past its ends' margins, off the HMC lane.
      expect(Math.abs(p.u) + truckW / 2).toBeLessThanOrEqual(
        QUAY.lengthM / 2 - rules.quay.turnMarginM + 1e-6,
      );
      expect(p.f).toBeGreaterThanOrEqual(lanes.passM - 1e-6);
      expect(p.f).toBeLessThanOrEqual(lanes.returnM + 1e-6);
      // Across the cover row only in the turns, where no cover lies.
      const inCoverRow = Math.abs(p.f - lanes.coverM) < rules.quay.coverRowM / 2;
      if (inCoverRow) expect(Math.abs(p.u)).toBeGreaterThanOrEqual(c - 1e-6);
    }
    // Its length: the two straights, the four quarter turns, the two crossings.
    const across = lanes.returnM - lanes.passM - 2 * r;
    expect(loop.total).toBeCloseTo(4 * c + 2 * Math.PI * r + 2 * across, 0); // turns: short chords
  });

  it('a truck drives in, straight along to the crane, stops under it, then U-turns and goes back', () => {
    const { w, hmc, trucks } = equippedTerminal(1);
    const truck = trucks[0]!;
    berthedShip(w, 1);
    const [c] = [...w.containers.values()];
    const quay = quayOf(w, QUAY_ID(w))!;
    const lanes = laneLayout(quay);
    const half = straightHalfM(quay);
    const seen: { u: number; f: number; parked: boolean; loaded: boolean }[] = [];
    runUntil(
      w,
      () => {
        if (onIt(truck.pos)) {
          const job = w.jobs.find((j) => j.truckId === truck.id);
          seen.push({
            ...local(truck.pos),
            parked: job?.truckParked === true,
            loaded: c!.loc.at === 'unit' && c!.loc.unitId === truck.id,
          });
        }
        return c!.loc.at === 'unit' && c!.loc.unitId === truck.id && !onIt(truck.pos);
      },
      20_000,
    );
    // Never on the cover row's straight part, never in the HMC lane.
    for (const s of seen) {
      if (Math.abs(s.f - lanes.coverM) < rules.quay.coverRowM / 2) {
        expect(Math.abs(s.u)).toBeGreaterThanOrEqual(half - 1e-6);
      }
      expect(s.f).toBeGreaterThan(QUAY_LANES.craneM + 7 - 1e-6);
    }
    // It stood in the truck lane, level with the crane (in the truck lane's straight part).
    const parked = seen.filter((s) => s.parked);
    expect(parked.length).toBeGreaterThan(0);
    for (const s of parked) {
      expect(s.f).toBeCloseTo(lanes.truckM, 6);
      expect(s.u).toBeCloseTo(local(hmc.pos).u, 6);
    }
    // Before: in through the turn at the south end, then along the passing lane northward (+u).
    const firstParked = seen.findIndex((s) => s.parked);
    const before = seen.slice(0, firstParked);
    const southTurn = before.findIndex((s) => s.u < -half - 1);
    expect(southTurn).toBeGreaterThanOrEqual(0);
    const along = before.slice(southTurn).filter((s) => Math.abs(s.u) <= half);
    expect(along.length).toBeGreaterThan(0);
    for (let i = 1; i < along.length; i++) expect(along[i]!.u).toBeGreaterThan(along[i - 1]!.u);
    const after = seen.slice(firstParked).filter((s) => !s.parked);
    expect(after.every((s) => s.loaded)).toBe(true);
    const farTurn = after.findIndex((s) => s.u > half + 1);
    expect(farTurn).toBeGreaterThanOrEqual(0);
    const back = after.slice(farTurn).filter((s) => Math.abs(s.f - lanes.returnM) < 0.01);
    expect(back.length).toBeGreaterThan(2);
    for (let i = 1; i < back.length; i++) expect(back[i]!.u).toBeLessThanOrEqual(back[i - 1]!.u);
    // Off the quay at the road node, then by road to the yard.
    runUntil(w, () => c!.loc.at === 'yard', 20_000);
  });

  it('trucks on the quay never overlap, and the visit ends (loads: two trucks per crane)', () => {
    const { w } = exportTerminal(4);
    const ship = incomingShip(w, 40);
    bookExports(w, ship, 40, w.gameTime, w.gameTime + 1200);
    const exports = [...w.containers.values()].filter((c) => c.flow === 'export');
    runUntil(w, () => exports.every((c) => c.loc.at === 'yard'), 200_000);
    runUntil(w, () => !w.jobs.some((j) => j.kind === 'receive'));
    fetchShip(w, ship);
    const truckOf = (u: Unit) => equipmentItem(u.equipmentId)?.kind === 'terminalTruck';
    const half = straightHalfM(quayOf(w, QUAY_ID(w))!);
    const len = equipmentItem('terminal-truck')!.footprint.lengthM;
    const width = equipmentItem('terminal-truck')!.footprint.widthM;
    runUntil(
      w,
      () => {
        const on = w.units.filter((u) => truckOf(u) && onIt(u.pos) && w.quayTrips.has(u.id));
        for (let i = 0; i < on.length; i++) {
          for (let k = i + 1; k < on.length; k++) {
            const a = local(on[i]!.pos);
            const b = local(on[k]!.pos);
            if (Math.abs(a.u) > half || Math.abs(b.u) > half) continue; // in the turns: checked by gaps
            const sameLane = Math.abs(a.f - b.f) < width;
            if (sameLane) expect(Math.abs(a.u - b.u)).toBeGreaterThanOrEqual(len - 1e-6);
          }
        }
        return ship.tugId !== undefined;
      },
      600_000,
    );
    expect(exports.every((c) => c.loc.at === 'ship')).toBe(true);
    // Every free truck has driven off the quay.
    runUntil(w, () => w.quayTrips.size === 0, 20_000);
    for (const u of w.units.filter(truckOf)) expect(onIt(u.pos)).toBe(false);
  }, 60_000);
});

/** The id of the test terminal's quay. */
function QUAY_ID(w: ReturnType<typeof equippedTerminal>['w']): number {
  return w.structures.find((s) => s.type === 'quay')!.id;
}

describe('an old quay narrower than the minimum', () => {
  /**
   * Makes the terminal's quay as narrow as an old save could have it: its
   * front kept, the main road made longer to its new land side.
   */
  function narrow(w: ReturnType<typeof equippedTerminal>['w'], widthM: number) {
    const quay = quayOf(w, QUAY_ID(w))!;
    const land = quay.center.x - quay.widthM / 2;
    quay.center = { x: quay.center.x + (quay.widthM - widthM) / 2, z: quay.center.z };
    quay.widthM = widthM;
    // The main road (x 215 .. land) now ends at the new land side.
    const main = w.structures.find(
      (s) => s.type === 'road' && s.center.x + s.lengthM / 2 > land - 1,
    )!;
    Object.assign(main, road(215, -1000, quay.center.x - widthM / 2, -1000));
    rebuildRoadGraph(w);
    return quay;
  }

  it('is marked, and no new ship berths there; the ship at it is still worked, covers on it', () => {
    const { w } = equippedTerminal(2);
    const ship = berthedShip(w, 80);
    const quay = narrow(w, 30);
    updateSeaWarnings(w, { events: true });
    expect(w.seaWarnings).toEqual([{ quayId: quay.id, at: quay.center, narrow: true }]);
    expect(w.events.some((e) => e.type === 'berthUnreachable')).toBe(false);
    const next = incomingShip(w, 10);
    expect(chooseBerth(w, next)).toBe(
      `Dermaga terlalu sempit untuk kapal baru: lebarkan sampai paling sedikit ${QUAY_LANES.minWidthM} m di mode desain.`,
    );
    // The ship already there: its covers lie on the quay, its visit ends.
    let covers = 0;
    runUntil(
      w,
      () => {
        for (const h of ship.hatches!) {
          if (h.state !== 'onQuay') continue;
          covers++;
          const l = {
            u: -(h.pos!.z - quay.center.z),
            f: quay.center.x + quay.widthM / 2 - h.pos!.x,
          };
          expect(Math.abs(l.u)).toBeLessThan(quay.lengthM / 2);
          expect(l.f).toBeGreaterThan(0);
          expect(l.f).toBeLessThan(quay.widthM);
        }
        return ship.tugId !== undefined;
      },
      600_000,
    );
    expect(covers).toBeGreaterThan(0);
    for (let i = 0; i < 10; i++) stepWorld(w);
  }, 30_000);
});
