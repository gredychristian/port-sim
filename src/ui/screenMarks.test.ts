import { describe, expect, it } from 'vitest';
import { edgeSpot, nearestOnRect } from './screenMarks';

describe('marks over the view (GDD 7.3.11, 7.5.13)', () => {
  const panel = { left: 800, top: 100, right: 1000, bottom: 500 };

  it('the line starts at the panel edge nearest the point; none from inside it', () => {
    expect(nearestOnRect(panel, 400, 300)).toEqual({ x: 800, y: 300 }); // left of it
    expect(nearestOnRect(panel, 400, 50)).toEqual({ x: 800, y: 100 }); // above left: the corner
    expect(nearestOnRect(panel, 900, 700)).toEqual({ x: 900, y: 500 }); // below it
    expect(nearestOnRect(panel, 900, 300)).toBeNull(); // under the panel: no line
  });

  it('an object off screen: the arrow at the edge, toward it, inset from the edge', () => {
    const w = 1200;
    const h = 800;
    const right = edgeSpot({ x: 5000, y: 400 }, w, h, 28);
    expect(right.x).toBeCloseTo(w - 28, 9);
    expect(right.y).toBeCloseTo(400, 9);
    expect(right.angle).toBeCloseTo(0, 9);
    const up = edgeSpot({ x: 600, y: -3000 }, w, h, 28);
    expect(up.x).toBeCloseTo(600, 9);
    expect(up.y).toBeCloseTo(28, 9);
    expect(up.angle).toBeCloseTo(-Math.PI / 2, 9);
    // Toward a corner: on the edge it meets first, on the line from the middle.
    const corner = edgeSpot({ x: -10_000, y: 10_000 }, w, h, 28);
    expect(corner.y).toBeCloseTo(h - 28, 9);
    expect((corner.x - w / 2) / (corner.y - h / 2)).toBeCloseTo(
      (-10_000 - w / 2) / (10_000 - h / 2),
      9,
    );
  });
});
