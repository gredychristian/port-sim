import { describe, expect, it } from 'vitest';
import { canClaim, railLimits, railTargets, type RailMachine } from './rail';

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
