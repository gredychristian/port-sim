import { describe, expect, it } from 'vitest';
import { alongOf, liftS } from '../rail';
import { QUAY, addUnit, berthedShip, equippedTerminal, runUntil } from '../testing/terminal';
import { bayPoint, cranePoint } from './cranes';
import { quayOf } from './tugs';

describe('HMC at work', () => {
  it('moves level with the bay, lifts in half a cycle, and waits for the truck', () => {
    const { w, quayId, hmc, trucks } = equippedTerminal(1);
    berthedShip(w, 1);
    const [c] = [...w.containers.values()];
    const quay = quayOf(w, quayId)!;
    const goal = cranePoint(quay, hmc, bayPoint(w, c!)!);

    runUntil(w, () => w.jobs[0]!.liftUntil !== undefined);
    // It stands level with the bay, on the quay, where it was across.
    expect(hmc.pos.x).toBeCloseTo(goal.x, 6);
    expect(hmc.pos.z).toBeCloseTo(goal.z, 6);
    expect(w.events.some((e) => e.type === 'craneMove' && e.unitId === hmc.id)).toBe(true);
    const start = w.gameTime;
    runUntil(w, () => c!.loc.at === 'unit');
    // hmc-lhm-420: 25 moves per hour = 144 s a cycle, 72 s to lift it off.
    expect(liftS(hmc)).toBe(72);
    expect(w.gameTime - start).toBe(72);
    expect(c!.loc).toEqual({ at: 'unit', unitId: hmc.id });

    // It holds the container until the truck stands under it.
    runUntil(w, () => w.jobs[0]!.truckParked === true);
    expect(c!.loc).toEqual({ at: 'unit', unitId: hmc.id });
    runUntil(w, () => c!.loc.at === 'unit' && c!.loc.unitId === trucks[0]!.id);
    expect(hmc.state).toBe('idle');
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
