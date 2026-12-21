import { describe, expect, it } from 'vitest';
import equipment from '../src/data/equipment.json';
import rules from '../src/data/rules.json';
import {
  boomFor,
  boomLengthM,
  halfPhases,
  hookPoint,
  maxHookRadiusM,
  minHookRadiusM,
  polarOf,
  poseAt,
} from '../src/shared/craneMotion';
import { quayLaneLayout, quayLanes } from '../src/shared/quayLanes';
import type { CraneCycle, HmcModelSpec } from '../src/shared/types';

const hmc = equipment.items.find((e) => e.id === 'hmc-lhm-420')!;
const spec = hmc.modelSpec as HmcModelSpec;
const cycle = hmc.cycle as CraneCycle;
const outreach = hmc.specs.outreachM!;

describe('crane motion', () => {
  it('splits a half cycle into whole seconds that add up to it', () => {
    for (const halfS of [1, 7, 41, 72, 73, 144, 1000]) {
      const p = halfPhases(halfS, cycle);
      expect(p.slew + p.lower + p.latch + p.hoist).toBe(halfS);
      for (const v of Object.values(p)) expect(Number.isInteger(v) && v >= 0).toBe(true);
    }
    expect(halfPhases(72, cycle)).toEqual({ slew: 29, lower: 18, latch: 7, hoist: 18 });
  });

  it('swings round the crane: a point, its angle and distance, and back', () => {
    const c = { x: 100, z: -50 };
    const p = { x: 103, z: -54 };
    const { angle, radius } = polarOf(c, p);
    expect(radius).toBeCloseTo(5, 9);
    const q = hookPoint(c, angle, radius);
    expect(q.x).toBeCloseTo(p.x, 9);
    expect(q.z).toBeCloseTo(p.z, 9);
    expect(Object.is(polarOf(c, { x: 110, z: -50 }).angle, -0)).toBe(false);
  });

  it('holds the first key before, the last after, and blends between (the short way round)', () => {
    const keys = [
      { t: 10, angle: 3, radius: 10, y: 20, yaw: 0 },
      { t: 20, angle: -3, radius: 30, y: 20, yaw: 0 },
    ];
    expect(poseAt({ keys }, 0).angle).toBe(3);
    expect(poseAt({ keys }, 99).radius).toBe(30);
    const mid = poseAt({ keys }, 15);
    expect(mid.radius).toBe(20);
    // From 3 to -3 rad: through pi (0.28 rad), not through 0 (6 rad).
    expect(Math.abs(Math.abs(mid.angle) - Math.PI)).toBeLessThan(1e-9);
  });

  it('luffs the boom to hold the hook out, within its limits', () => {
    const len = boomLengthM(spec, outreach);
    expect(len).toBeCloseTo(outreach - spec.boom.pivotForwardM, 9);
    const r = 30;
    const b = boomFor(spec, outreach, r);
    expect(b.tipX).toBeCloseTo(r, 9);
    expect(b.tipY).toBeCloseTo(spec.boom.pivotHeightM + Math.sqrt(len * len - (r - 2.5) ** 2), 9);
    // Out of reach: at its limits.
    expect(boomFor(spec, outreach, 999).luff).toBeCloseTo(
      (spec.boom.minLuffDeg * Math.PI) / 180,
      9,
    );
    expect(boomFor(spec, outreach, 0).luff).toBeCloseTo((spec.boom.maxLuffDeg * Math.PI) / 180, 9);
    expect(minHookRadiusM(spec, outreach)).toBeCloseTo(boomFor(spec, outreach, 0).tipX, 9);
    // The higher the hook, the less far out it reaches; the rope never gets shorter than minRopeM.
    const low = maxHookRadiusM(spec, outreach, 5);
    const high = maxHookRadiusM(spec, outreach, 30);
    expect(high).toBeLessThan(low);
    expect(boomFor(spec, outreach, high).tipY - 30).toBeGreaterThanOrEqual(
      spec.boom.minRopeM - 1e-9,
    );
  });
});

describe('quay lanes', () => {
  it('lies HMC, truck lane, passing lane, covers from the front, the return lane at the back', () => {
    const l = quayLanes(rules.quay, { craneWidthM: 14, truckWidthM: 2.6 });
    expect(l.craneM).toBeCloseTo(8, 9);
    expect(l.truckM).toBeCloseTo(17.3, 9);
    expect(l.passM).toBeCloseTo(20.9, 9);
    expect(l.coverM).toBeCloseTo(30.2, 9);
    expect(l.returnFromBackM).toBe(3);
    expect(l.lanesM).toBeCloseTo(43.2, 9);
    // The rule (60 m) is wider than the lanes: the rest is a buffer behind the covers.
    expect(l.minWidthM).toBe(60);
    const wide = quayLaneLayout(l, 75);
    expect(wide.returnM).toBe(72);
    expect(wide.coverM).toBeCloseTo(30.2, 9);
    expect(wide.squeeze).toBe(1);
  });

  it('squeezes the lanes onto an old quay narrower than them, all on it', () => {
    const l = quayLanes(rules.quay, { craneWidthM: 14, truckWidthM: 2.6 });
    const old = quayLaneLayout(l, 30);
    expect(old.squeeze).toBeCloseTo(30 / 43.2, 9);
    const order = [old.craneM, old.truckM, old.passM, old.coverM, old.returnM];
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(old.returnM).toBeLessThan(30);
    expect(old.craneM).toBeGreaterThan(0);
  });

  it('never lets the minimum be narrower than the lanes', () => {
    const l = quayLanes({ ...rules.quay, minWidthM: 10 }, { craneWidthM: 14, truckWidthM: 2.6 });
    expect(l.minWidthM).toBe(44);
  });
});
