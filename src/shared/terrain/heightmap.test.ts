// The terrain heightmap (docs/architecture.md "Terrain"): sampling, the
// land test, flattening, and the save encoding.
import { describe, expect, it } from 'vitest';
import { heightmapFromLand } from './coast';
import {
  GROUND_M,
  cellSizeM,
  colX,
  decodeHeights,
  encodeHeights,
  flatHeightmap,
  flattenPolygon,
  flattenRect,
  isLand,
  rowZ,
  sampleHeight,
  type Heightmap,
} from './heightmap';

// Land: x 0..2000 (and past the west and south map edges), 5 m high, the
// coast on the grid line x = 2000 (column 34).
const coast = (): Heightmap =>
  heightmapFromLand(
    [
      [
        { x: -1000, z: 1000 },
        { x: 2000, z: 1000 },
        { x: 2000, z: -15000 },
        { x: -1000, z: -15000 },
      ],
    ],
    { landM: 5 },
  );

describe('heightmap layout', () => {
  it('puts column 0 on the west edge and row 0 on the north edge, 15 km across', () => {
    const hm = flatHeightmap(0);
    expect(colX(hm, 0)).toBe(0);
    expect(colX(hm, hm.size - 1)).toBeCloseTo(15000);
    expect(rowZ(hm, 0)).toBe(-15000);
    expect(rowZ(hm, hm.size - 1)).toBeCloseTo(0);
    expect(cellSizeM(hm)).toBeCloseTo(15000 / 255);
  });
});

describe('sampleHeight and isLand', () => {
  const hm = coast();

  it('is land well inland, at the land height', () => {
    expect(sampleHeight(hm, 1000, -7000)).toBeCloseTo(5);
    expect(isLand(hm, 1000, -7000)).toBe(true);
  });

  it('is sea out at sea, down to the sea floor', () => {
    expect(sampleHeight(hm, 8000, -7000)).toBeCloseTo(-15);
    expect(isLand(hm, 8000, -7000)).toBe(false);
  });

  it('crosses 0 m exactly on the coastline, with a beach on both sides', () => {
    expect(sampleHeight(hm, 2000, -7000)).toBeCloseTo(0);
    expect(isLand(hm, 1990, -7000)).toBe(true);
    expect(isLand(hm, 2010, -7000)).toBe(false);
    // Between the vertices the height is bilinear: half way, half the height.
    const h0 = sampleHeight(hm, colX(hm, 20), -7000);
    const h1 = sampleHeight(hm, colX(hm, 21), -7000);
    expect(sampleHeight(hm, (colX(hm, 20) + colX(hm, 21)) / 2, -7000)).toBeCloseTo((h0 + h1) / 2);
  });

  it('takes the edge height outside the map', () => {
    expect(sampleHeight(hm, -500, -7000)).toBeCloseTo(5);
    expect(sampleHeight(hm, 20000, -7000)).toBeCloseTo(-15);
  });
});

describe('flattenRect', () => {
  it('sets the vertices inside the rectangle and changes nothing outside', () => {
    const hm = coast();
    const before = hm.heights.slice();
    const rect = { minX: 500, minZ: -1500, maxX: 900, maxZ: -1100 };
    const area = flattenRect(hm, rect, GROUND_M);
    expect(area).not.toBeNull();
    let inside = 0;
    for (let r = 0; r < hm.size; r++) {
      for (let c = 0; c < hm.size; c++) {
        const i = r * hm.size + c;
        const x = colX(hm, c);
        const z = rowZ(hm, r);
        const isIn = x >= rect.minX && x <= rect.maxX && z >= rect.minZ && z <= rect.maxZ;
        if (isIn) {
          expect(hm.heights[i]).toBe(GROUND_M);
          inside++;
        } else {
          expect(hm.heights[i]).toBe(before[i]);
        }
      }
    }
    expect(inside).toBeGreaterThan(0);
    // The changed area holds every changed vertex.
    expect(area!.minX).toBeGreaterThanOrEqual(rect.minX);
    expect(area!.maxX).toBeLessThanOrEqual(rect.maxX);
  });

  it('changes nothing for a rectangle between vertices', () => {
    const hm = coast();
    const c = cellSizeM(hm);
    expect(
      flattenRect(
        hm,
        { minX: 0.2 * c, minZ: -100 * c + 0.2 * c, maxX: 0.4 * c, maxZ: -100 * c + 0.4 * c },
        9,
      ),
    ).toBeNull();
  });
});

describe('flattenPolygon', () => {
  it('lowers land under and around a footprint, raises only when asked, and never makes sea', () => {
    const hm = coast();
    const poly = [
      { x: 1000, z: -3000 },
      { x: 1400, z: -3000 },
      { x: 1400, z: -2600 },
      { x: 1000, z: -2600 },
    ];
    expect(flattenPolygon(hm, poly, GROUND_M, { raise: false, marginM: 60 })).not.toBeNull();
    expect(sampleHeight(hm, 1200, -2800)).toBeCloseTo(GROUND_M);
    // Within the margin the 5 m land is lowered too, farther away it is not.
    // (Column 24 is 12 m east of the footprint, column 27 is 188 m east.)
    expect(sampleHeight(hm, colX(hm, 24), -2800)).toBeCloseTo(GROUND_M);
    expect(sampleHeight(hm, colX(hm, 27), -2800)).toBeCloseTo(5);

    // Across the coast: the sea part stays sea without raise.
    const quay = [
      { x: 1950, z: -5000 },
      { x: 2100, z: -5000 },
      { x: 2100, z: -4800 },
      { x: 1950, z: -4800 },
    ];
    flattenPolygon(hm, quay, GROUND_M, { raise: false, marginM: 60 });
    // Column 35 (x 2059) is the first vertex at sea, inside the footprint.
    const x = colX(hm, 35);
    expect(isLand(hm, x, -4900)).toBe(false);
    flattenPolygon(hm, quay, GROUND_M, { raise: true, marginM: 60 });
    expect(isLand(hm, x, -4900)).toBe(true);
  });
});

describe('encodeHeights', () => {
  it('keeps heights to the decimeter, negatives included', () => {
    const hm = flatHeightmap(0, 3);
    hm.heights.set([-15, -0.5, 0, 1.5, 2, 3.04, 47.5, -12.36, 100]);
    const back = decodeHeights(encodeHeights(hm), 3);
    const want = [-15, -0.5, 0, 1.5, 2, 3, 47.5, -12.4, 100];
    want.forEach((v, k) => expect(back.heights[k]).toBeCloseTo(v, 5));
    expect(back.extentM).toBe(hm.extentM);
  });
});
