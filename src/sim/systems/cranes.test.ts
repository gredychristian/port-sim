import { describe, expect, it } from 'vitest';
import {
  halfPhases,
  hookPoint,
  maxHookRadiusM,
  minHookRadiusM,
  poseAt,
} from '../../shared/craneMotion';
import { HIGH_CUBE_HEIGHT_M } from '../../shared/geometry';
import { rowZ, shipTopM, tierY } from '../../shared/shipStowage';
import { GROUND_M } from '../../shared/terrain/heightmap';
import type { ContainerLoc, CraneMotion } from '../../shared/types';
import rules from '../../data/rules.json';
import { hmcSpecOf, shipPickTarget, shipToWorld, travelY } from '../craneWork';
import { equipmentItem } from '../equipment';
import { QUAY_LANES } from '../quays';
import { alongOf, liftS } from '../rail';
import { QUAY, addUnit, berthedShip, equippedTerminal, runUntil } from '../testing/terminal';
import { bayPoint, cranePoint, truckSpotAt } from './cranes';
import { shipClassOf } from './ships';
import { quayOf } from './tugs';

/** Distance from the quay front (x = QUAY's east edge) inward, for the test quay facing east. */
const fromFront = (x: number) => QUAY.center.x + QUAY.widthM / 2 - x;

describe('HMC at work', () => {
  it('stands in the HMC lane level with the bay, the truck under it in the truck lane', () => {
    const { w, quayId, hmc, trucks } = equippedTerminal(1);
    berthedShip(w, 1);
    const [c] = [...w.containers.values()];
    const quay = quayOf(w, quayId)!;
    const goal = cranePoint(w, quay, hmc, bayPoint(w, c!)!);
    expect(fromFront(goal.x)).toBeCloseTo(QUAY_LANES.craneM, 6);
    expect(alongOf(quay, goal)).toBeCloseTo(alongOf(quay, bayPoint(w, c!)!), 6);
    runUntil(w, () => hmc.motion !== undefined);
    expect(hmc.pos.x).toBeCloseTo(goal.x, 6);
    expect(hmc.pos.z).toBeCloseTo(goal.z, 6);
    expect(w.events.some((e) => e.type === 'craneMove' && e.unitId === hmc.id)).toBe(true);
    const spot = truckSpotAt(w, quay, hmc, trucks[0]!);
    expect(fromFront(spot.x)).toBeCloseTo(QUAY_LANES.truckM, 6);
    expect(spot.z).toBeCloseTo(hmc.pos.z, 6);
  });

  it('plays slew, lower, latch, hoist in order; a whole move takes 2 x liftS', () => {
    const { w, hmc, trucks } = equippedTerminal(1);
    berthedShip(w, 1);
    const [c] = [...w.containers.values()];
    const job = w.jobs[0]!;
    const item = equipmentItem(hmc.equipmentId)!;
    // hmc-lhm-420: 25 moves per hour x 1.2 (jobs.handlingSpeedFactor) = 30: 120 s a move, 60 s a half.
    expect(liftS(hmc)).toBe(60);
    const ph = halfPhases(liftS(hmc), item.cycle!);
    expect(ph.slew + ph.lower + ph.latch + ph.hoist).toBe(60);

    // Every step the container is somewhere: in its slot, on the spreader, or on the truck.
    const where: { t: number; loc: ContainerLoc }[] = [];
    const halves: CraneMotion[] = [];
    let parkedAt: number | null = null;
    runUntil(w, () => {
      where.push({ t: w.gameTime, loc: { ...c!.loc } });
      const m = hmc.motion;
      if (m && halves.at(-1) !== m) halves.push(m);
      if (job.truckParked && parkedAt === null) parkedAt = w.gameTime;
      return hmc.state === 'idle' && c!.loc.at === 'unit' && c!.loc.unitId === trucks[0]!.id;
    });
    const at = where.map((s) => s.loc.at);
    expect(at.every((a) => a === 'ship' || a === 'unit')).toBe(true);
    const holders = where.map((s) => (s.loc.at === 'unit' ? s.loc.unitId : 'ship'));
    // Off the ship onto the spreader, then onto the truck: never back, never lost.
    expect([...new Set(holders)]).toEqual(['ship', hmc.id, trucks[0]!.id]);

    const pick = halves.find((m) => m.half === 'pick')!;
    const place = halves.find((m) => m.half === 'place')!;
    // Pick: start, over the slot (travel height), down on the container, latched, up again.
    const [k0, k1, k2, k3, k4] = pick.keys;
    expect([k1!.t - k0!.t, k2!.t - k1!.t, k3!.t - k2!.t, k4!.t - k3!.t]).toEqual([
      ph.slew,
      ph.lower,
      ph.latch,
      ph.hoist,
    ]);
    const ship = w.ships[0]!;
    const high = travelY(w, ship.berthId);
    expect(k1!.y).toBe(high);
    expect(k4!.y).toBe(high);
    expect(k2!.y).toBeLessThan(high);
    expect(k3!.y).toBe(k2!.y);
    // The container came off its slot exactly when the twistlocks locked.
    const lifted = where.find((s) => s.loc.at === 'unit')!;
    expect(lifted.t).toBe(k3!.t + 1); // the step at k3.t moved it; seen after it
    // Place: the same phases, plus a hold over the truck lane while the truck comes.
    const pk = place.keys;
    const wait = pk.length === 6 ? pk[2]!.t - pk[1]!.t : 0;
    expect(pk.length === 5 || pk.length === 6).toBe(true);
    expect(pk[1]!.t - pk[0]!.t).toBe(ph.slew);
    const n = pk.length;
    expect([
      pk[n - 3]!.t - pk[n - 4]!.t,
      pk[n - 2]!.t - pk[n - 3]!.t,
      pk[n - 1]!.t - pk[n - 2]!.t,
    ]).toEqual([ph.lower, ph.latch, ph.hoist]);
    expect(pk[0]!.t).toBe(k4!.t);
    expect(place.endAt - k0!.t).toBe(2 * liftS(hmc) + wait);
    expect(parkedAt).not.toBeNull();
  });

  it('lowers the spreader down to the right tier in the hold', () => {
    const { w } = equippedTerminal(1);
    const ship = berthedShip(w, 0);
    const cls = shipClassOf(ship.classId)!;
    const c = {
      id: 999,
      code: 'TEST 000000 0',
      size: 40 as const,
      highCube: false,
      weightT: 10,
      flow: 'import' as const,
      lineId: 'lembayung',
      contractId: 0,
      loc: { at: 'ship' as const, shipId: ship.id, bay: 4, row: 3, tier: 1 },
    };
    w.containers.set(c.id, c);
    // Tier 1 in the hold: on the hold floor, its top one container up.
    const t = shipPickTarget(w, ship, c)!;
    expect(t.y).toBeCloseTo(-cls.draftM + tierY(cls, 1)! + 2.59, 6);
    const p = shipToWorld(ship, 0, rowZ(cls.stowage, cls.stowage.hold.rows, 3));
    expect(Math.hypot(t.at.x - p.x, t.at.z - p.z)).toBeLessThan(cls.lengthM); // on board
    // A second container on it: the spreader stops one container higher.
    w.containers.set(1000, { ...c, id: 1000, highCube: true, loc: { ...c.loc, tier: 2 } });
    expect(shipPickTarget(w, ship, w.containers.get(1000)!)!.y).toBeCloseTo(
      t.y + HIGH_CUBE_HEIGHT_M,
      6,
    );
  });

  it('swings its load clear over the ship, and the boom reaches the far row and the truck', () => {
    const { w, hmc } = equippedTerminal(1);
    const ship = berthedShip(w, 0);
    const cls = shipClassOf(ship.classId)!;
    const high = travelY(w, ship.berthId);
    // A high cube on the spreader clears the ship's highest point.
    expect(high - HIGH_CUBE_HEIGHT_M).toBeGreaterThanOrEqual(
      -cls.draftM + shipTopM(cls) + rules.jobs.hookClearanceM - 1e-9,
    );
    const { spec, outreachM } = hmcSpecOf(hmc)!;
    // From its lane: the far deck row of the feeder, and the truck lane behind it.
    const farRow =
      QUAY_LANES.craneM +
      rules.ships.berthGapM +
      cls.beamM / 2 +
      rowZ(cls.stowage, cls.stowage.deck.rows, cls.stowage.deck.rows - 1);
    expect(maxHookRadiusM(spec, outreachM, high - GROUND_M)).toBeGreaterThan(farRow);
    expect(minHookRadiusM(spec, outreachM)).toBeLessThan(QUAY_LANES.truckM - QUAY_LANES.craneM);
  });

  it('keeps the hook at travel height whenever it swings (no corner cut at any game speed)', () => {
    const { w, hmc } = equippedTerminal(1);
    const ship = berthedShip(w, 6);
    const high = travelY(w, ship.berthId);
    const motions = new Set<CraneMotion>();
    runUntil(
      w,
      () => {
        if (hmc.motion) motions.add(hmc.motion);
        return !w.jobs.some((j) => j.stage === 'quay');
      },
      100_000,
    );
    expect(motions.size).toBeGreaterThan(4);
    for (const m of motions) {
      const first = m.keys[0]!;
      const last = m.keys.at(-1)!;
      const from = hookPoint(m.center, first.angle, first.radius);
      const to = hookPoint(m.center, last.angle, last.radius);
      // Sampled finer than a frame at 10x: anywhere but straight over its two spots, it is up high.
      for (let t = first.t; t <= last.t; t += 0.25) {
        const p = poseAt(m, t);
        const here = hookPoint(m.center, p.angle, p.radius);
        const over = (q: { x: number; z: number }) => Math.hypot(here.x - q.x, here.z - q.z) < 1e-6;
        if (!over(from) && !over(to)) expect(p.y).toBeGreaterThanOrEqual(high - 1e-6);
      }
    }
  });

  it('two cranes on one quay keep their distance and never pass each other', () => {
    const { w, quayId, hmc } = equippedTerminal(4);
    const second = addUnit(
      w,
      'hmc-lhm-420',
      { x: QUAY.center.x, z: QUAY.center.z + 60 },
      {
        at: 'quay',
        quayId,
      },
    );
    second.heading = QUAY.rotation;
    const ship = berthedShip(w, 40);
    const quay = quayOf(w, quayId)!;
    const order = Math.sign(alongOf(quay, second.pos) - alongOf(quay, hmc.pos));
    let both = false;
    runUntil(
      w,
      () => {
        const a = alongOf(quay, hmc.pos);
        const b = alongOf(quay, second.pos);
        // 18 m long each: 18 m between their middles plus the gap.
        expect(Math.abs(b - a)).toBeGreaterThanOrEqual(18 + 4 - 1e-6);
        expect(Math.sign(b - a)).toBe(order);
        both ||= hmc.state === 'working' && second.state === 'working';
        return !w.jobs.some((j) => j.shipId === ship.id && j.stage === 'quay');
      },
      400_000,
    );
    expect(both).toBe(true);
  });
});
