import { describe, expect, it } from 'vitest';
import { rectCorners } from '../shared/geometry';
import {
  angleOf,
  normalizeAngle,
  rectFromPoints,
  snapDirection,
  snapEnd,
  snapPoint,
  snapYardLength,
  snapYardWidth,
  yardRowsFor,
  yardSlotsFor,
  type AngleSnap,
} from './drawRect';
import { YARD_ROW_WIDTH_M, YARD_SLOT_LENGTH_M } from '../shared/geometry';
import { yardSize } from '../shared/yard';

const p = (x: number, z: number) => ({ x, z });
const STEP: AngleSnap = { kind: 'step' };
const deg = (d: number) => (d * Math.PI) / 180;

describe('drawing a rectangle', () => {
  it('snaps points to whole meters', () => {
    expect(snapPoint(p(10.4, -3.6))).toEqual(p(10, -4));
  });

  it('uses game angles: east 0, north 90 degrees', () => {
    expect(angleOf(p(0, 0), p(10, 0))).toBeCloseTo(0, 9);
    expect(angleOf(p(0, 0), p(0, -10))).toBeCloseTo(Math.PI / 2, 9);
    expect(normalizeAngle(-Math.PI / 2)).toBeCloseTo((3 * Math.PI) / 2, 9);
    expect(Object.is(normalizeAngle(-0), 0)).toBe(true);
  });

  it('snaps the end to whole meters and 15 degree steps', () => {
    const b = snapEnd(p(0, 0), p(100.3, -5), STEP); // about 2.9 degrees
    expect(b.x).toBeCloseTo(100, 9);
    expect(b.z).toBeCloseTo(0, 9);
    const c = snapEnd(p(0, 0), p(70, -72), STEP); // about 45.8 degrees
    expect(angleOf(p(0, 0), c)).toBeCloseTo(Math.PI / 4, 9);
    expect(Math.hypot(c.x, c.z)).toBeCloseTo(100, 9);
  });

  it('locks the end to a typed angle, either way along it', () => {
    const fixed: AngleSnap = { kind: 'fixed', angle: deg(37) };
    const b = snapEnd(p(0, 0), p(80, -55), fixed);
    expect(angleOf(p(0, 0), b)).toBeCloseTo(deg(37), 9);
    expect(Math.hypot(b.x, b.z)).toBeCloseTo(97, 9); // 80 cos 37 + 55 sin 37 = 96.99
    // Cursor behind A: the side goes the other way (217 degrees).
    const back = snapEnd(p(0, 0), p(-80, 55), fixed);
    expect(normalizeAngle(angleOf(p(0, 0), back))).toBeCloseTo(deg(217), 9);
  });

  it('free: the end is the cursor in whole meters, any direction', () => {
    expect(snapEnd({ x: 0, z: 0 }, { x: 37.4, z: -11.6 }, { kind: 'free' })).toEqual({
      x: 37,
      z: -12,
    });
  });

  it('15 degree steps also snap to a preferred direction near the cursor', () => {
    const prefer = (37 * Math.PI) / 180; // a road end pointing 37 degrees
    const cursor = {
      x: 100 * Math.cos((40 * Math.PI) / 180),
      z: -100 * Math.sin((40 * Math.PI) / 180),
    };
    expect(snapDirection({ x: 0, z: 0 }, cursor, { kind: 'step', prefer })).toBeCloseTo(prefer);
    // Far from it: back to 15 degree steps (75 degrees here).
    const far = {
      x: 100 * Math.cos((76 * Math.PI) / 180),
      z: -100 * Math.sin((76 * Math.PI) / 180),
    };
    expect(snapDirection({ x: 0, z: 0 }, far, { kind: 'step', prefer })).toBeCloseTo(
      (75 * Math.PI) / 180,
    );
  });

  it('builds the rectangle on the side of the cursor, whole meters', () => {
    // Side from west to east along z = 0; cursor 30 m north (left).
    const north = rectFromPoints(p(0, 0), p(200, 0), p(50, -30.2))!;
    expect(north).toEqual({ center: p(100, -15), rotation: 0, lengthM: 200, widthM: 30 });
    // Cursor 30 m south (right): same side length, turned half a circle.
    const south = rectFromPoints(p(0, 0), p(200, 0), p(50, 29.7))!;
    expect(south.center.x).toBeCloseTo(100, 9);
    expect(south.center.z).toBeCloseTo(15, 9);
    expect(south.rotation).toBeCloseTo(Math.PI, 9);
    expect(south.widthM).toBe(30);
  });

  it('makes side A-B the right side of the rectangle, on both sides and when turned', () => {
    const a = p(1000, -1000);
    const b = snapEnd(a, p(1000 + 70, -1000 - 72), STEP);
    for (const cursor of [p(1000, -900), p(1000, -1100)]) {
      const r = rectFromPoints(a, b, cursor)!;
      // rectCorners: corners 0 and 1 are the right side.
      const [c0, c1] = rectCorners(r.center, r.rotation, r.lengthM, r.widthM);
      const near = (q: { x: number; z: number }, c: { x: number; z: number }) =>
        Math.hypot(c.x - q.x, c.z - q.z) < 1e-6;
      expect((near(a, c0!) && near(b, c1!)) || (near(a, c1!) && near(b, c0!))).toBe(true);
    }
  });

  it('draws nothing while a side is shorter than 1 m', () => {
    expect(rectFromPoints(p(0, 0), p(0.4, 0), p(0, -10))).toBeNull();
    expect(rectFromPoints(p(0, 0), p(100, 0), p(50, -0.3))).toBeNull();
  });
});

describe('drawing a container yard in boxes (GDD 4.3.3, 4.5.5)', () => {
  // As rules.json yard (ui/ does not read data/).
  const RULES = { minRows: 6, maxRows: 10, nearEdgeM: 6, farEdgeM: 2.4, endBufferM: 12.192 };
  const BUFFERS = 2 * RULES.endBufferM;

  it('the length snaps to whole slots, at least 1, with the end buffers', () => {
    expect(yardSlotsFor(0)).toBe(1);
    expect(yardSlotsFor(3)).toBe(1);
    expect(yardSlotsFor(15.5 * YARD_SLOT_LENGTH_M - 0.1)).toBe(15);
    expect(snapYardLength(15 * YARD_SLOT_LENGTH_M + BUFFERS + 4, RULES)).toBeCloseTo(
      15 * YARD_SLOT_LENGTH_M + BUFFERS,
      9,
    );
    expect(snapYardLength(0, RULES)).toBeCloseTo(YARD_SLOT_LENGTH_M + BUFFERS, 9);
  });

  it('the width snaps to whole rows + the truck lane, held to 6..10 rows', () => {
    expect(yardRowsFor(0, RULES)).toBe(6);
    expect(yardRowsFor(500, RULES)).toBe(10);
    expect(yardRowsFor(8 * YARD_ROW_WIDTH_M + 8.4 + 1, RULES)).toBe(8);
    // 40 m would be 11 rows: held to 10.
    expect(snapYardWidth(40, RULES)).toBeCloseTo(10 * YARD_ROW_WIDTH_M + 8.4, 9);
  });

  it('any drag gives a size of whole boxes: slots and 6 to 10 rows', () => {
    for (let raw = 0; raw <= 400; raw += 7.3) {
      const shape = { lengthM: snapYardLength(raw, RULES), widthM: snapYardWidth(raw / 4, RULES) };
      const { slots, rows } = yardSize(shape, RULES);
      expect(shape.lengthM).toBeCloseTo(slots * YARD_SLOT_LENGTH_M + BUFFERS, 9);
      expect(shape.widthM).toBeCloseTo(rows * YARD_ROW_WIDTH_M + 8.4, 9);
      expect(slots).toBeGreaterThanOrEqual(1);
      expect(rows).toBeGreaterThanOrEqual(6);
      expect(rows).toBeLessThanOrEqual(10);
    }
  });
});
