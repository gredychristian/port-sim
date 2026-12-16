import { describe, expect, it } from 'vitest';
import { rectCorners } from '../shared/geometry';
import { angleOf, rectFromPoints, snapEnd, snapPoint } from './drawRect';

const p = (x: number, z: number) => ({ x, z });

describe('drawing a rectangle', () => {
  it('snaps points to whole meters only when snap is on', () => {
    expect(snapPoint(p(10.4, -3.6), true)).toEqual(p(10, -4));
    expect(snapPoint(p(10.4, -3.6), false)).toEqual(p(10.4, -3.6));
  });

  it('uses game angles: east 0, north 90 degrees', () => {
    expect(angleOf(p(0, 0), p(10, 0))).toBeCloseTo(0, 9);
    expect(angleOf(p(0, 0), p(0, -10))).toBeCloseTo(Math.PI / 2, 9);
  });

  it('snaps the end to whole meters and 15 degree steps', () => {
    const b = snapEnd(p(0, 0), p(100.3, -5), true); // about 2.9 degrees
    expect(b.x).toBeCloseTo(100, 9);
    expect(b.z).toBeCloseTo(0, 9);
    const c = snapEnd(p(0, 0), p(70, -72), true); // about 45.8 degrees
    expect(angleOf(p(0, 0), c)).toBeCloseTo(Math.PI / 4, 9);
    expect(Math.hypot(c.x, c.z)).toBeCloseTo(100, 9);
  });

  it('builds the rectangle on the side of the cursor', () => {
    // Side from west to east along z = 0; cursor 30 m north (left).
    const north = rectFromPoints(p(0, 0), p(200, 0), p(50, -30.2), true)!;
    expect(north).toEqual({ center: p(100, -15), rotation: 0, lengthM: 200, widthM: 30 });
    // Cursor 30 m south (right).
    const south = rectFromPoints(p(0, 0), p(200, 0), p(50, 30), true)!;
    expect(south.center).toEqual(p(100, 15));
  });

  it('keeps side A-B as one side of the rectangle, also when turned', () => {
    const a = p(1000, -1000);
    const b = snapEnd(a, p(1000 + 70, -1000 - 72), true);
    const r = rectFromPoints(a, b, p(1000, -900), true)!;
    const corners = rectCorners(r.center, r.rotation, r.lengthM, r.widthM);
    const has = (q: { x: number; z: number }) =>
      corners.some((c) => Math.hypot(c.x - q.x, c.z - q.z) < 1e-6);
    expect(has(a)).toBe(true);
    expect(has(b)).toBe(true);
  });

  it('draws nothing while a side is shorter than 1 m', () => {
    expect(rectFromPoints(p(0, 0), p(0.5, 0), p(0, -10), true)).toBeNull();
    expect(rectFromPoints(p(0, 0), p(100, 0), p(50, -0.3), true)).toBeNull();
  });
});
