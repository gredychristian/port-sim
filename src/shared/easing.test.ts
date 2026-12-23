import { describe, expect, it } from 'vitest';
import { poseAt } from './craneMotion';
import { EASE_SHARE, easeSegment } from './easing';
import type { CraneKey, YardKey } from './types';
import { yardPoseAt } from './yardMachines';

const CRANE_KEYS: CraneKey[] = [
  { t: 100, angle: 0, radius: 20, y: 30, yaw: 0 },
  { t: 124, angle: 1.2, radius: 35, y: 30, yaw: 1.2 },
  { t: 139, angle: 1.2, radius: 35, y: 8, yaw: 1.2 },
  { t: 145, angle: 1.2, radius: 35, y: 8, yaw: 1.2 }, // latch: standing still
  { t: 160, angle: 1.2, radius: 35, y: 30, yaw: 1.2 },
];

const YARD_KEYS: YardKey[] = [
  { t: 0, body: 0, heading: 0, x: 0, z: 2, y: 15, yaw: 0 },
  { t: 27, body: 12, heading: 0.4, x: 0, z: 9, y: 15, yaw: 0.4 },
  { t: 44, body: 12, heading: 0.4, x: 0, z: 9, y: 3, yaw: 0.4 },
];

describe('soft starts and stops (render only)', () => {
  it('starts at 0, ends at 1, and the middle is steady', () => {
    expect(easeSegment(0)).toBe(0);
    expect(easeSegment(1)).toBe(1);
    expect(easeSegment(-1)).toBe(0);
    expect(easeSegment(2)).toBe(1);
    expect(easeSegment(0.5)).toBeCloseTo(0.5, 12); // symmetric
    // Steady speed between the two ramps.
    const v = (easeSegment(0.6) - easeSegment(0.4)) / 0.2;
    expect((easeSegment(0.8) - easeSegment(0.7)) / 0.1).toBeCloseTo(v, 9);
    // Slower than that in the ramps.
    expect(easeSegment(EASE_SHARE / 2) / (EASE_SHARE / 2)).toBeLessThan(v);
  });

  it('never goes back, and has no jump', () => {
    let last = 0;
    for (let i = 1; i <= 1000; i++) {
      const e = easeSegment(i / 1000);
      expect(e).toBeGreaterThanOrEqual(last);
      expect(e - last).toBeLessThan(0.002); // at most 1.2x the straight-line step
      last = e;
    }
  });

  it('an HMC hook: the same pose at every key as the straight-line pose, never back', () => {
    for (const k of CRANE_KEYS) {
      expect(poseAt({ keys: CRANE_KEYS }, k.t, easeSegment)).toEqual(
        poseAt({ keys: CRANE_KEYS }, k.t),
      );
    }
    let last = poseAt({ keys: CRANE_KEYS }, 90, easeSegment);
    for (let t = 90; t <= 170; t += 0.25) {
      const p = poseAt({ keys: CRANE_KEYS }, t, easeSegment);
      // Every number goes one way inside this motion: angle and radius up, y down then up.
      expect(p.angle).toBeGreaterThanOrEqual(last.angle - 1e-12);
      expect(p.radius).toBeGreaterThanOrEqual(last.radius - 1e-12);
      if (t <= 145) expect(p.y).toBeLessThanOrEqual(last.y + 1e-12);
      else expect(p.y).toBeGreaterThanOrEqual(last.y - 1e-12);
      last = p;
    }
  });

  it('a yard spreader: the same pose at every key, never back', () => {
    for (const k of YARD_KEYS) {
      expect(yardPoseAt({ keys: YARD_KEYS }, k.t, easeSegment)).toEqual(
        yardPoseAt({ keys: YARD_KEYS }, k.t),
      );
    }
    let last = yardPoseAt({ keys: YARD_KEYS }, 0, easeSegment);
    for (let t = 0; t <= 50; t += 0.25) {
      const p = yardPoseAt({ keys: YARD_KEYS }, t, easeSegment);
      expect(p.body).toBeGreaterThanOrEqual(last.body - 1e-12);
      expect(p.z).toBeGreaterThanOrEqual(last.z - 1e-12);
      expect(p.heading).toBeGreaterThanOrEqual(last.heading - 1e-12);
      expect(p.y).toBeLessThanOrEqual(last.y + 1e-12);
      last = p;
    }
  });
});
