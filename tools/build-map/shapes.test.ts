import { describe, expect, it } from 'vitest';
import { createProjection } from './projection.ts';
import {
  buildLand,
  clipLine,
  clipRing,
  CoastlineGapError,
  edgePos,
  mergeChains,
  signedArea,
  simplify,
  type Pt,
} from './shapes.ts';

const S = 100; // map size for these tests
const area = (rings: Pt[][]) => rings.reduce((sum, r) => sum + signedArea(r), 0);

describe('mergeChains', () => {
  it('joins lines that share an end point', () => {
    const merged = mergeChains([
      [
        [5, 5],
        [6, 6],
      ],
      [
        [0, 0],
        [5, 5],
      ],
    ]);
    expect(merged).toEqual([
      [
        [0, 0],
        [5, 5],
        [6, 6],
      ],
    ]);
  });
});

describe('clipLine', () => {
  it('keeps only the part inside the map and marks where it crosses the edge', () => {
    const pieces = clipLine(
      [
        [-10, 50],
        [50, 50],
        [110, 50],
      ],
      S,
    );
    expect(pieces).toHaveLength(1);
    expect(pieces[0]!.pts).toEqual([
      [0, 50],
      [50, 50],
      [100, 50],
    ]);
    expect(pieces[0]!.startOnEdge).toBe(true);
    expect(pieces[0]!.endOnEdge).toBe(true);
  });
});

describe('edgePos', () => {
  it('goes counter-clockwise from the south-west corner', () => {
    expect(edgePos([30, 0], S)).toBe(30);
    expect(edgePos([100, 30], S)).toBe(130);
    expect(edgePos([70, 100], S)).toBe(230);
    expect(edgePos([0, 70], S)).toBe(330);
  });
});

describe('buildLand', () => {
  it('makes the south half land when the coast runs west to east across the middle', () => {
    // Going west to east, the land is on the left = north. So this coast
    // runs EAST to WEST to keep the land in the south.
    const coast: Pt[] = [
      [120, 50],
      [-20, 50],
    ];
    const { rings } = buildLand([coast], S);
    expect(rings).toHaveLength(1);
    expect(area(rings)).toBeCloseTo(50 * 100);
    // Every point of the land is in the south half.
    expect(rings[0]!.every(([, y]) => y <= 50)).toBe(true);
  });

  it('turns the other way round into the north half', () => {
    const { rings } = buildLand(
      [
        [
          [-20, 50],
          [120, 50],
        ],
      ],
      S,
    );
    expect(area(rings)).toBeCloseTo(50 * 100);
    expect(rings[0]!.every(([, y]) => y >= 50)).toBe(true);
  });

  it('adds the corners passed on the way round', () => {
    // A cape: comes in on the south edge, leaves on the east edge. Land is
    // on the left, so the land is the south-east corner.
    const { rings } = buildLand(
      [
        [
          [100 + 10, 60],
          [60, 60],
          [60, -10],
        ],
      ],
      S,
    );
    expect(rings).toHaveLength(1);
    expect(area(rings)).toBeCloseTo(40 * 60);
    expect(rings[0]).toContainEqual([100, 0]);
  });

  it('keeps islands that run counter-clockwise and skips lagoons', () => {
    const island: Pt[] = [
      [10, 10],
      [20, 10],
      [20, 20],
      [10, 20],
      [10, 10],
    ];
    const lagoon = [...island].reverse();
    const { rings, warnings } = buildLand([island, lagoon.map(([x, y]) => [x + 50, y] as Pt)], S);
    expect(rings).toHaveLength(1);
    expect(area(rings)).toBeCloseTo(100);
    expect(warnings).toHaveLength(1);
  });

  it('joins split coastline ways before cutting them', () => {
    const { rings } = buildLand(
      [
        [
          [50, 50],
          [-20, 50],
        ],
        [
          [120, 50],
          [50, 50],
        ],
      ],
      S,
    );
    expect(area(rings)).toBeCloseTo(50 * 100);
  });

  it('reports a coastline that stops inside the map', () => {
    expect(() =>
      buildLand(
        [
          [
            [120, 50],
            [50, 50],
          ],
        ],
        S,
      ),
    ).toThrow(CoastlineGapError);
  });

  it('treats a map without coastline as sea', () => {
    const { rings, warnings } = buildLand([], S);
    expect(rings).toHaveLength(0);
    expect(warnings).toHaveLength(1);
  });
});

describe('clipRing', () => {
  it('cuts a polygon to the map', () => {
    const ring = clipRing(
      [
        [-10, -10],
        [50, -10],
        [50, 50],
        [-10, 50],
      ],
      S,
    );
    expect(Math.abs(signedArea(ring))).toBeCloseTo(50 * 50);
  });
});

describe('simplify', () => {
  it('drops points that are almost on a straight line', () => {
    const out = simplify(
      [
        [0, 0],
        [5, 0.1],
        [10, 0],
        [10, 10],
      ],
      0.5,
    );
    expect(out).toEqual([
      [0, 0],
      [10, 0],
      [10, 10],
    ]);
  });
});

describe('createProjection', () => {
  it('makes a 10 km square starting at the south-west corner', () => {
    const p = createProjection({ lat: -7.24, lon: 112.655 }, 10000);
    expect(p.toXY(112.655, -7.24)).toEqual([0, 0]);
    const [x, y] = p.toXY(p.bbox.east, p.bbox.north);
    expect(x).toBeCloseTo(10000, 6);
    expect(y).toBeCloseTo(10000, 6);
    // About 110.4 km per degree of longitude and 110.6 km per degree of latitude here.
    expect(p.bbox.east - p.bbox.west).toBeCloseTo(10000 / 110_450, 3);
    expect(p.bbox.north - p.bbox.south).toBeCloseTo(10000 / 110_600, 3);
    const back = p.toLonLat(x, y);
    expect(back.lon).toBeCloseTo(p.bbox.east, 9);
    expect(back.lat).toBeCloseTo(p.bbox.north, 9);
  });
});
