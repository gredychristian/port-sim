// Land polygons from the OSM coastline (tools/geo/osm.ts).
import { describe, expect, it } from 'vitest';
import { buildLand, coastlineLines, mergeChains, signedArea, type Pt } from './osm';

const SIZE = 100;
const areaOf = (rings: Pt[][]) => rings.reduce((sum, r) => sum + Math.abs(signedArea(r)), 0);

describe('buildLand', () => {
  it('closes a mainland coast along the edge, on the land side (left of the line)', () => {
    // A straight coast going west across the square at y = 40: land on its left, the south.
    const rings = buildLand(
      [
        [
          [150, 40],
          [-50, 40],
        ],
      ],
      SIZE,
    );
    expect(rings).toHaveLength(1);
    expect(areaOf(rings)).toBeCloseTo(40 * 100);
    // The same line the other way round: land in the north.
    expect(
      areaOf(
        buildLand(
          [
            [
              [-50, 40],
              [150, 40],
            ],
          ],
          SIZE,
        ),
      ),
    ).toBeCloseTo(60 * 100);
  });

  it('joins a coast given in pieces', () => {
    const rings = buildLand(
      [
        [
          [50, 40],
          [-50, 40],
        ],
        [
          [150, 40],
          [50, 40],
        ],
      ],
      SIZE,
    );
    expect(areaOf(rings)).toBeCloseTo(40 * 100);
  });

  it('keeps an island inside the square', () => {
    const island: Pt[] = [
      [20, 20],
      [30, 20],
      [30, 30],
      [20, 30],
      [20, 20],
    ];
    const rings = buildLand([island], SIZE);
    expect(rings).toHaveLength(1);
    expect(areaOf(rings)).toBeCloseTo(100);
  });

  it('fills the square when it lies inside a big island', () => {
    const big: Pt[] = [
      [-10, -10],
      [110, -10],
      [110, 110],
      [-10, 110],
      [-10, -10],
    ];
    expect(areaOf(buildLand([big], SIZE))).toBeCloseTo(100 * 100);
  });

  it('refuses a coast that stops inside the square', () => {
    expect(() =>
      buildLand(
        [
          [
            [150, 40],
            [50, 40],
          ],
        ],
        SIZE,
      ),
    ).toThrow('terputus');
  });
});

describe('mergeChains', () => {
  it('joins lines end to start', () => {
    const out = mergeChains([
      [
        [1, 0],
        [2, 0],
      ],
      [
        [0, 0],
        [1, 0],
      ],
    ]);
    expect(out).toEqual([
      [
        [0, 0],
        [1, 0],
        [2, 0],
      ],
    ]);
  });
});

describe('coastlineLines', () => {
  it('reads the ways of an Overpass answer as [lon, lat] lines', () => {
    const answer = {
      elements: [
        { type: 'way', geometry: [{ lat: 1, lon: 2 }, null, { lat: 3, lon: 4 }] },
        { type: 'node' },
      ],
    };
    expect(coastlineLines(answer)).toEqual([
      [
        [2, 1],
        [4, 3],
      ],
    ]);
  });
});
