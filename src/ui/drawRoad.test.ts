import { describe, expect, it } from 'vitest';
import type { MapRoad, RoadShape } from '../shared/types';
import {
  MIN_SNAP_M,
  gateAt,
  nearestEnd,
  roadEndsOf,
  roadFromPoints,
  snapRadiusM,
  snapRoadPoint,
} from './drawRoad';

const GATE = { lengthM: 30, widthM: 36 };
const CITY: MapRoad[] = [
  {
    points: [
      [0, -500],
      [0, 500],
    ],
    width: 8,
  },
];

/** A two-way road from (0, 0) east to (100, 0). */
const eastRoad = roadFromPoints({ x: 0, z: 0 }, { x: 100, z: 0 }, 10, false)!;

describe('roadFromPoints', () => {
  it('runs from A to B: rotation points from A to B, the center is in the middle', () => {
    const r = roadFromPoints({ x: 10, z: 0 }, { x: 10, z: -50 }, 8, true);
    expect(r).toMatchObject({
      type: 'road',
      center: { x: 10, z: -25 },
      lengthM: 50,
      widthM: 8,
      oneWay: true,
    });
    expect(r!.rotation).toBeCloseTo(Math.PI / 2); // north
  });

  it('is null while shorter than 1 m', () => {
    expect(roadFromPoints({ x: 0, z: 0 }, { x: 0.5, z: 0 }, 8, false)).toBeNull();
  });
});

describe('road ends', () => {
  it('lists both ends of roads and gates, pointing away from them', () => {
    const ends = roadEndsOf([eastRoad]);
    expect(ends.map((e) => e.at.x)).toEqual([0, 100]);
    expect(ends[0]!.outward).toBeCloseTo(Math.PI); // west, out past A
    expect(ends[1]!.outward).toBeCloseTo(0); // east, out past B
  });

  it('finds the nearest end within reach', () => {
    const ends = roadEndsOf([eastRoad]);
    expect(nearestEnd({ x: 97, z: 2 }, ends, 5)?.at).toEqual(ends[1]!.at);
    expect(nearestEnd({ x: 90, z: 0 }, ends, 5)).toBeNull();
  });
});

describe('snapRoadPoint', () => {
  it('snap reach follows the zoom, with a minimum', () => {
    expect(snapRadiusM(2)).toBe(28);
    expect(snapRadiusM(0.01)).toBe(MIN_SNAP_M);
  });

  it('snaps to a road end first', () => {
    const ends = roadEndsOf([eastRoad]);
    expect(snapRoadPoint({ x: 3, z: -2 }, ends, CITY, 5)).toEqual({
      at: { x: 0, z: 0 },
      kind: 'end',
    });
  });

  it('else onto the center line of a city road near the cursor', () => {
    // 4 m road edge + 5 m reach: up to 9 m from the center line.
    const snap = snapRoadPoint({ x: 8, z: 123.4 }, [], CITY, 5);
    expect(snap?.kind).toBe('city');
    expect(snap?.at.x).toBeCloseTo(0);
    expect(snap?.at.z).toBeCloseTo(123.4);
    expect(snapRoadPoint({ x: 10, z: 123.4 }, [], CITY, 5)).toBeNull();
  });
});

describe('gateAt', () => {
  it('on its own: centered on the cursor in whole meters, turned by the angle', () => {
    expect(gateAt({ x: 500.4, z: -99.6 }, 0.5, GATE, [], 5)).toEqual({
      type: 'gate',
      center: { x: 500, z: -100 },
      rotation: 0.5,
      lengthM: 30,
      widthM: 36,
    });
  });

  it('near a road end: continues the road, its near end on the road end', () => {
    const g = gateAt({ x: 102, z: 1 }, 1.2, GATE, roadEndsOf([eastRoad]), 5);
    expect(g.center.x).toBeCloseTo(115);
    expect(g.center.z).toBeCloseTo(0);
    expect(g.rotation).toBeCloseTo(0);
    const west = gateAt({ x: -2, z: 0 }, 1.2, GATE, roadEndsOf([eastRoad]), 5);
    expect(west.center.x).toBeCloseTo(-15);
    expect(west.rotation).toBeCloseTo(Math.PI);
  });

  it('a road snapped to a gate end continues through the gate', () => {
    const g = gateAt({ x: 102, z: 0 }, 0, GATE, roadEndsOf([eastRoad]), 5);
    const far = roadEndsOf([g])[1]!;
    expect(far.at.x).toBeCloseTo(130);
    const next: RoadShape | null = roadFromPoints(far.at, { x: 300, z: 0 }, 10, false);
    expect(next?.lengthM).toBeCloseTo(170);
  });
});
