import { describe, expect, it } from 'vitest';
import { kmhToMs } from '../shared/units';
import type { Unit } from '../shared/types';
import rulesJson from '../data/rules.json';
import { equipmentItem } from './equipment';
import { canClaim, liftS, railLimits, railTargets, speedMs, type RailMachine } from './rail';

const GAP = 4;

/** A machine 10 m long on a rail 200 m long. */
function m(id: number, at: number, claim: { lo: number; hi: number } | null = null): RailMachine {
  return { id, at, half: 5, room: 95, claim };
}

describe('the rail: idle machines make way (GDD 3.6, 4.3)', () => {
  it('an idle machine in the way does not block: it can be pushed', () => {
    const me = m(1, 0, { lo: -5, hi: 5 });
    const idle = m(2, 20);
    expect(canClaim(me, { lo: -5, hi: 30 }, [idle], GAP)).toBe(true);
    // Without pushing it stands in the way.
    expect(canClaim(me, { lo: -5, hi: 30 }, [idle], GAP, false)).toBe(false);
  });

  it('a busy or broken machine still blocks, also behind an idle one', () => {
    const me = m(1, 0);
    const busy = m(2, 20, { lo: 15, hi: 25 });
    expect(canClaim(me, { lo: -5, hi: 15 }, [busy], GAP)).toBe(false);
    const idle = m(3, 20);
    const behind = m(4, 40, { lo: 35, hi: 45 });
    // The idle one would have to be pushed into the busy one behind it.
    expect(canClaim(me, { lo: -5, hi: 25 }, [idle, behind], GAP)).toBe(false);
  });

  it('no work where it stands when an idle machine beside it could not get out of a busy one', () => {
    // A busy one covers -5..7 (it goes from 0 to 2); an idle one (10 m) stands between.
    const busy = m(1, 0, { lo: -5, hi: 7 });
    const idle = m(2, 14);
    // Staying at 28 (body 23..33) leaves 7 + 4 .. 23 - 4 = 11..19 for it: 8 m, too little.
    expect(canClaim(m(3, 28), { lo: 23, hi: 33 }, [busy, idle], GAP)).toBe(false);
    // At 32 (body 27..37) it has 11..23: it fits.
    expect(canClaim(m(3, 32), { lo: 27, hi: 37 }, [busy, idle], GAP)).toBe(true);
  });

  it('no push past the end of the rail', () => {
    const me = m(1, 70);
    const idle = m(2, 90);
    expect(canClaim(me, { lo: 65, hi: 85 }, [idle], GAP)).toBe(true); // 94 still fits
    expect(canClaim(me, { lo: 65, hi: 88 }, [idle], GAP)).toBe(false); // 97 does not
  });

  it('two machines too close may still move apart, never nearer', () => {
    const me = m(1, 0);
    const other = m(2, 13, { lo: 8, hi: 18 }); // bodies 3 m apart
    expect(canClaim(me, { lo: -30, hi: 5 }, [other], GAP, false)).toBe(true);
    const lim = railLimits(me, [other], GAP);
    expect(lim.hi).toBe(0); // no nearer
    expect(lim.lo).toBe(-Infinity);
  });

  it('idle machines go clear of what the busy ones cover, keeping their order', () => {
    const busy = m(1, 0, { lo: -5, hi: 30 });
    const a = m(2, 20);
    const b = m(3, 32);
    const t = railTargets([busy, a, b], GAP);
    expect(t.has(1)).toBe(false);
    expect(t.get(2)).toBe(39); // 30 + 4 + 5
    expect(t.get(3)).toBe(53); // 39 + 5 + 4 + 5
  });
});

describe('lift time (GDD 3.5.2.1: lifting machines 1.2x their catalog rate)', () => {
  const unit = (equipmentId: string, speedLevel = 0) => ({ equipmentId, speedLevel }) as Unit;

  it('the factor is in the rules data', () => {
    expect(rulesJson.jobs.handlingSpeedFactor).toBe(1.2);
  });

  it('a half cycle: HMC 60 s, RTG 68 s, reach stacker 75 s', () => {
    expect(liftS(unit('hmc-lhm-420'))).toBe(60); // 25 -> 30 moves per hour
    expect(liftS(unit('rtg-6-1'))).toBe(68); // 22 -> 26
    expect(liftS(unit('reach-stacker-45'))).toBe(75); // 20 -> 24
  });

  it('an upgrade makes it faster still', () => {
    // 3600 / 25 / 2 / 1.2 / 1.1 = 54.5
    expect(liftS(unit('hmc-lhm-420', 1))).toBe(55);
  });

  it('the driving speeds stay the real ones', () => {
    for (const id of ['hmc-lhm-420', 'rtg-6-1', 'reach-stacker-45']) {
      const kmh = equipmentItem(id)!.specs.maxSpeedKmh!;
      expect(speedMs(unit(id))).toBeCloseTo(kmhToMs(kmh), 9);
    }
  });
});
