import { describe, expect, it } from 'vitest';
import type { MapRoad, RoadShape } from '../shared/types';
import {
  MIN_SNAP_M,
  fitRoadEnds,
  gateAt,
  rayToSnap,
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
  it('makes a four-lane road only when two-way', () => {
    expect(roadFromPoints({ x: 0, z: 0 }, { x: 100, z: 0 }, 16, false, undefined, 2)?.lanes).toBe(
      2,
    );
    expect(roadFromPoints({ x: 0, z: 0 }, { x: 100, z: 0 }, 16, true, undefined, 2)?.lanes).toBe(
      undefined,
    );
    expect(roadFromPoints({ x: 0, z: 0 }, { x: 100, z: 0 }, 16, false)?.lanes).toBe(undefined);
  });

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

  it('snaps while the cursor is over where the snapped gate stands', () => {
    // 15 m past the road end, a little to the side: the middle of the snapped gate.
    const g = gateAt({ x: 116, z: -8 }, 1.2, GATE, roadEndsOf([eastRoad]), 5);
    expect(g.center.x).toBeCloseTo(115);
    expect(g.center.z).toBeCloseTo(0);
    expect(g.rotation).toBeCloseTo(0);
  });

  it('does not snap when the cursor is farther than half the gate + the reach', () => {
    const g = gateAt({ x: 136, z: 0 }, 1.2, GATE, roadEndsOf([eastRoad]), 5);
    expect(g.center).toEqual({ x: 136, z: 0 });
    expect(g.rotation).toBeCloseTo(1.2);
  });

  it('a road snapped to a gate end continues through the gate', () => {
    const g = gateAt({ x: 102, z: 0 }, 0, GATE, roadEndsOf([eastRoad]), 5);
    const far = roadEndsOf([g])[1]!;
    expect(far.at.x).toBeCloseTo(130);
    const next: RoadShape | null = roadFromPoints(far.at, { x: 300, z: 0 }, 10, false);
    expect(next?.lengthM).toBeCloseTo(170);
  });
});

describe('road snap to yards, quays, and trestles', () => {
  // A 100 x 40 m yard centered at (500, -500), axis-aligned.
  const yard = [
    { x: 450, z: -480 },
    { x: 550, z: -480 },
    { x: 550, z: -520 },
    { x: 450, z: -520 },
  ];

  it('snaps onto the nearest point of an outline', () => {
    expect(snapRoadPoint({ x: 500, z: -477 }, [], [], 5, { outlines: [yard] })).toMatchObject({
      at: { x: 500, z: -480 },
      kind: 'outline',
    });
    expect(snapRoadPoint({ x: 500, z: -470 }, [], [], 5, { outlines: [yard] })).toBeNull();
  });

  it('a road or gate end wins over an outline', () => {
    const ends = roadEndsOf([eastRoad]); // ends at (0, 0) and (100, 0)
    const box = [
      { x: 95, z: 2 },
      { x: 120, z: 2 },
      { x: 120, z: 20 },
      { x: 95, z: 20 },
    ];
    expect(snapRoadPoint({ x: 99, z: 1 }, ends, [], 5, { outlines: [box] })?.kind).toBe('end');
  });

  it('snaps onto a trestle anywhere along it', () => {
    const trestles = [{ a: { x: 0, z: -100 }, b: { x: 300, z: -100 }, widthM: 10 }];
    expect(snapRoadPoint({ x: 150, z: -108 }, [], [], 5, { trestles })).toMatchObject({
      at: { x: 150, z: -100 },
      kind: 'trestle',
    });
  });

  it('pulls a road end on an outline back so its corners stay outside', () => {
    // Straight at the edge: only the small gap.
    const [, b1] = fitRoadEnds({ x: 500, z: -400 }, { x: 500, z: -480 }, 10, [yard]);
    expect(b1.z).toBeCloseTo(-479.9);
    // 45 degrees: back by half the width (5 m along the road) plus the gap.
    const [, b2] = fitRoadEnds({ x: 420, z: -400 }, { x: 500, z: -480 }, 10, [yard]);
    expect(Math.hypot(500 - b2.x, -480 - b2.z)).toBeCloseTo(5.1);
    // End A on the outline moves toward B.
    const [a3] = fitRoadEnds({ x: 500, z: -480 }, { x: 500, z: -400 }, 10, [yard]);
    expect(a3.z).toBeCloseTo(-479.9);
    // Not on an outline: unchanged.
    const [a4, b4] = fitRoadEnds({ x: 0, z: 0 }, { x: 50, z: 0 }, 10, [yard]);
    expect([a4, b4]).toEqual([
      { x: 0, z: 0 },
      { x: 50, z: 0 },
    ]);
  });
});

describe('rayToSnap', () => {
  const yard = [
    { x: 450, z: -480 },
    { x: 550, z: -480 },
    { x: 550, z: -520 },
    { x: 450, z: -520 },
  ];

  it('keeps the road direction up to the yard outline', () => {
    // From (400, -400) heading north-east (45 degrees), the cursor near the yard's south edge.
    const snap = snapRoadPoint({ x: 470, z: -478 }, [], [], 5, { outlines: [yard] })!;
    const hit = rayToSnap({ x: 400, z: -400 }, Math.PI / 4, snap)!;
    expect(hit.x).toBeCloseTo(480); // 80 m east, 80 m north: where the line meets z = -480
    expect(hit.z).toBeCloseTo(-480);
  });

  it('meets a city road on its center line', () => {
    const snap = snapRoadPoint({ x: 3, z: 50 }, [], CITY, 5)!;
    const hit = rayToSnap({ x: 100, z: 0 }, Math.PI, snap)!; // due west
    expect(hit.x).toBeCloseTo(0);
    expect(hit.z).toBeCloseTo(0);
  });

  it('is null when the line misses', () => {
    const snap = snapRoadPoint({ x: 470, z: -478 }, [], [], 5, { outlines: [yard] })!;
    expect(rayToSnap({ x: 400, z: -400 }, Math.PI / 2, snap)).toBeNull(); // due north, away
  });
});
