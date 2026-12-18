import { describe, expect, it } from 'vitest';
import { segmentsOf, snapPointToEdges } from './edgeSnap';

// A container yard 200 x 40 m, axis-aligned: x 0..200, z -40..0.
const YARD = segmentsOf([
  [
    { x: 0, z: 0 },
    { x: 200, z: 0 },
    { x: 200, z: -40 },
    { x: 0, z: -40 },
  ],
]);

describe('first corner lines up with the sides nearby', () => {
  it('moves onto the line of the nearest side, with a guide from its far end', () => {
    const snap = snapPointToEdges({ x: 260, z: -3 }, YARD, 5);
    expect(snap.at).toEqual({ x: 260, z: 0 });
    expect(snap.guides).toEqual([
      [
        { x: 0, z: 0 },
        { x: 260, z: 0 },
      ],
    ]);
  });

  it('goes to the corner where two lines cross, lined up both ways', () => {
    const snap = snapPointToEdges({ x: 203, z: 4 }, YARD, 5);
    expect(snap.at.x).toBeCloseTo(200);
    expect(snap.at.z).toBeCloseTo(0);
    expect(snap.guides).toHaveLength(2);
  });

  it('lines up with a side across a gap, but not with one too far along', () => {
    expect(snapPointToEdges({ x: 202, z: -150 }, YARD, 5).at).toEqual({ x: 200, z: -150 });
    expect(snapPointToEdges({ x: 202, z: -1000 }, YARD, 5).guides).toEqual([]);
  });

  it('stays where it is when nothing is near', () => {
    const p = { x: 100, z: -20 };
    expect(snapPointToEdges(p, YARD, 5)).toEqual({ at: p, guides: [] });
  });
});
