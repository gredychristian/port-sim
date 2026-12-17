import { describe, expect, it } from 'vitest';
import { pointInPolygon } from './geometry';
import {
  closestOnPath,
  cumulative,
  endDirections,
  minCurveRadiusM,
  pathLength,
  pathOutline,
  pointAlong,
  roadLengthM,
  roadPath,
} from './road';
import type { RoadShape, Vec2 } from './types';

/** A road from a to b, curved toward bend when given. */
function road(a: Vec2, b: Vec2, bend?: Vec2, widthM = 10): RoadShape {
  return {
    type: 'road',
    center: { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 },
    rotation: Math.atan2(a.z - b.z, b.x - a.x),
    lengthM: Math.hypot(b.x - a.x, b.z - a.z),
    widthM,
    oneWay: false,
    ...(bend ? { bend } : {}),
  };
}

// A quarter turn: east from (0, 0) to the bend at (100, 0), then south to (100, 100).
const A = { x: 0, z: 0 };
const C = { x: 100, z: 0 };
const B = { x: 100, z: 100 };

describe('road paths', () => {
  it('a straight road is its two ends', () => {
    const path = roadPath(road(A, B));
    expect(path).toHaveLength(2);
    expect(path[0]!.x).toBeCloseTo(0);
    expect(path[1]!.z).toBeCloseTo(100);
    expect(roadLengthM(road(A, B))).toBeCloseTo(Math.hypot(100, 100));
  });

  it('a curved road runs from A to B, bulging toward the bend', () => {
    const r = road(A, B, C);
    const path = roadPath(r);
    expect(path.length).toBeGreaterThan(4);
    expect(path[0]!.x).toBeCloseTo(0);
    expect(path[0]!.z).toBeCloseTo(0);
    expect(path[path.length - 1]!.x).toBeCloseTo(100);
    expect(path[path.length - 1]!.z).toBeCloseTo(100);
    // The middle of a quadratic curve is halfway between the chord's middle and the bend.
    const mid = pointAlong(path, cumulative(path), pathLength(path) / 2).point;
    expect(mid.x).toBeCloseTo(75, 0);
    expect(mid.z).toBeCloseTo(25, 0);
    // Longer than the chord, shorter than the two straight legs.
    const len = roadLengthM(r);
    expect(len).toBeGreaterThan(Math.hypot(100, 100));
    expect(len).toBeLessThan(200);
  });

  it('the ends leave along the curve: A away from the bend, B away from the bend', () => {
    const [outA, outB] = endDirections(road(A, B, C));
    // From A the road heads east (toward the bend), so out past A is west (180 degrees).
    expect(Math.cos(outA)).toBeCloseTo(-1);
    // At B the road heads south, so out past B is south (-90 degrees: z grows).
    expect(Math.sin(outB)).toBeCloseTo(-1);
  });

  it('finds the sharpest radius of a curve', () => {
    // Quarter turn with legs of 100 m: sharpest in the middle, 100 / sqrt(2) = 70.7 m.
    expect(minCurveRadiusM(road(A, B, C))).toBeCloseTo(100 / Math.SQRT2, 1);
    expect(minCurveRadiusM(road(A, B))).toBe(Infinity);
    // A bend far out makes a sharp hairpin.
    expect(minCurveRadiusM(road(A, { x: 0, z: 20 }, { x: 200, z: 10 }))).toBeLessThan(5);
  });

  it('the outline is the road width around the curve', () => {
    const r = road(A, B, C, 10);
    const ring = pathOutline(roadPath(r), r.widthM);
    const path = roadPath(r);
    // A point on the center line is inside, one 6 m off it outside.
    const mid = pointAlong(path, cumulative(path), pathLength(path) / 2);
    expect(pointInPolygon(mid.point, ring)).toBe(true);
    const off = { x: mid.point.x - mid.dir.z * 6, z: mid.point.z + mid.dir.x * 6 };
    expect(pointInPolygon(off, ring)).toBe(false);
    // Every outline corner is about half the width from the center line.
    for (const p of ring) expect(closestOnPath(p, path).dist).toBeCloseTo(5, 0);
  });

  it('closestOnPath gives the fraction and meters along the polyline', () => {
    const path = [A, C, B]; // 200 m: east 100, then south 100
    const c = closestOnPath({ x: 110, z: 50 }, path);
    expect(c.s).toBeCloseTo(150);
    expect(c.t).toBeCloseTo(0.75);
    expect(c.dist).toBeCloseTo(10);
    expect(c.dir.z).toBeCloseTo(1); // going south there
  });
});
