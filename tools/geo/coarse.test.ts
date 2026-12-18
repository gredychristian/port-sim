// The coarse geo helpers of npm run geo:build (tools/geo/coarse.ts).
import { describe, expect, it } from 'vitest';
import { clipRing, landRings, ringArea, shrinkGrid, simplifyRing, type LonLat } from './coarse';

const square = (w: number, s: number, e: number, n: number): LonLat[] => [
  [w, s],
  [e, s],
  [e, n],
  [w, n],
];

describe('clipRing', () => {
  it('cuts a ring to the box', () => {
    const out = clipRing(square(0, 0, 10, 10), { west: 5, south: -5, east: 20, north: 5 });
    expect(ringArea(out)).toBeCloseTo(25);
    for (const [lon, lat] of out) {
      expect(lon).toBeGreaterThanOrEqual(5);
      expect(lat).toBeLessThanOrEqual(5);
    }
  });

  it('gives nothing for a ring outside the box', () => {
    expect(clipRing(square(0, 0, 1, 1), { west: 5, south: 5, east: 6, north: 6 })).toHaveLength(0);
  });
});

describe('simplifyRing', () => {
  it('drops points that lie on a straight line, keeps the corners', () => {
    const ring: LonLat[] = [
      [0, 0],
      [5, 0.0001],
      [10, 0],
      [10, 10],
      [0, 10],
    ];
    const out = simplifyRing(ring, 0.01);
    expect(out).not.toContainEqual([5, 0.0001]);
    expect(ringArea(out)).toBeCloseTo(100, 1);
  });
});

describe('landRings', () => {
  it('keeps polygons in the box, rounded, and drops tiny islands', () => {
    const geojson = {
      features: [
        { geometry: { type: 'Polygon', coordinates: [square(0, 0, 1.123456, 1)] } },
        {
          geometry: {
            type: 'MultiPolygon',
            coordinates: [[square(3, 3, 3.0001, 3.0001)], [square(50, 50, 51, 51)]],
          },
        },
      ],
    };
    const rings = landRings(
      geojson,
      { west: -1, south: -1, east: 4, north: 4 },
      {
        tol: 0.0001,
        decimals: 4,
        minArea: 1e-6,
      },
    );
    expect(rings).toHaveLength(1);
    expect(rings[0]!.some(([lon]) => lon === 1.1235)).toBe(true);
  });
});

describe('shrinkGrid', () => {
  it('averages blocks of cells, leaving out no-data cells', () => {
    const nd = -99999;
    // 4 x 2 cells into 2 x 1.
    const out = shrinkGrid([1, 3, 10, nd, 5, 7, nd, nd], 4, 2, 2, nd);
    expect(out.cols).toBe(2);
    expect(out.rows).toBe(1);
    expect([...out.values]).toEqual([4, 10]);
  });
});
