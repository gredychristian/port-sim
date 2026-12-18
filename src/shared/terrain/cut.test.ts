// The map cutter (GDD 4.1): a heightmap from the coarse geo data, and the
// distance transform it uses.
import { describe, expect, it } from 'vitest';
import { COAST_WARP_M, cutHeightmap, openMask, type CoarseGeo } from './cut';
import { distanceTransform } from './distance';
import { mapProjection } from './geo';
import { colX, sampleHeight, SEA_FLOOR_M } from './heightmap';
import { LAND_MIN_M } from './coast';

describe('distanceTransform', () => {
  it('gives the straight distance in cells to the nearest marked cell', () => {
    const mask = new Uint8Array(5 * 5);
    mask[2 * 5 + 2] = 1; // the middle
    const d = distanceTransform(mask, 5, 5);
    expect(d[2 * 5 + 2]).toBe(0);
    expect(d[2 * 5 + 4]).toBeCloseTo(2);
    expect(d[0]).toBeCloseTo(Math.hypot(2, 2));
  });

  it('is Infinity everywhere without a marked cell', () => {
    const d = distanceTransform(new Uint8Array(9), 3, 3);
    expect([...d].every((v) => v === Infinity)).toBe(true);
  });
});

// Land west of 112.70 E (a straight north-south coast), 20 m high; the map
// center 0.02 degrees east of it, so the coast lies about 2.2 km west of
// the center (x about 5300).
const LON = 112.7;
const geo: CoarseGeo = {
  land: [
    [
      [112.0, -8.0],
      [LON, -8.0],
      [LON, -6.0],
      [112.0, -6.0],
    ],
  ],
  elevation: {
    west: 112.0,
    north: -6.0,
    stepDeg: 0.5,
    cols: 4,
    rows: 5,
    values: new Int16Array(20).fill(20),
  },
};
const opts = { lat: -7.2, lon: LON + 0.02, seed: 7, size: 64 };
const coastX = mapProjection(opts.lat, opts.lon, 15000).toXZ(LON, -7.2).x;

describe('cutHeightmap', () => {
  const hm = cutHeightmap(geo, opts);

  it('is the same for the same seed and different for another seed', () => {
    expect(cutHeightmap(geo, opts).heights).toEqual(hm.heights);
    expect(cutHeightmap(geo, { ...opts, seed: 8 }).heights).not.toEqual(hm.heights);
  });

  it('puts the coast where the land ends, moved by at most the coast noise', () => {
    for (const z of [-2000, -7500, -13000]) {
      expect(sampleHeight(hm, coastX - COAST_WARP_M - 300, z)).toBeGreaterThan(0);
      expect(sampleHeight(hm, coastX + COAST_WARP_M + 300, z)).toBeLessThan(0);
    }
  });

  it('has the sea floor out at sea and land at least LAND_MIN_M high inland', () => {
    for (let r = 0; r < hm.size; r++) {
      for (let c = 0; c < hm.size; c++) {
        const h = hm.heights[r * hm.size + c]!;
        const x = colX(hm, c);
        if (x > coastX + 1000) expect(h).toBe(SEA_FLOOR_M);
        if (x < coastX - 1000) {
          expect(h).toBeGreaterThanOrEqual(LAND_MIN_M);
          expect(h).toBeLessThan(25); // 20 m plus the small land noise
        }
      }
    }
  });

  it('keeps heights to the decimeter (as saved)', () => {
    for (const h of hm.heights) expect(Math.abs(h * 10 - Math.round(h * 10))).toBeLessThan(1e-3);
  });
});

describe('openMask', () => {
  it('takes away land narrower than the opening and keeps the wide land', () => {
    // 40 x 40 cells: wide land in the west (x < 20), a pier 4 cells wide
    // out to the east along rows 18..21.
    const n = 40;
    const land = new Uint8Array(n * n);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) if (c < 20 || (r >= 18 && r <= 21 && c < 35)) land[r * n + c] = 1;
    }
    const out = openMask(land, n, n, 5); // narrower than 10 cells goes
    expect(out[19 * n + 30]).toBe(0); // the pier
    expect(out[19 * n + 10]).toBe(1); // the wide land
    expect(out[5 * n + 19]).toBe(1); // its straight coast stays where it was
  });
});

describe('cutHeightmap with the land given', () => {
  it('uses the given polygons (world meters) instead of the coarse land', () => {
    // Land only in the south-west 3 km square, whatever geo.land says.
    const land = [
      [
        { x: -2000, z: 2000 },
        { x: 3000, z: 2000 },
        { x: 3000, z: -3000 },
        { x: -2000, z: -3000 },
      ],
    ];
    const hm = cutHeightmap(geo, { ...opts, land });
    expect(sampleHeight(hm, 1500, -1500)).toBeGreaterThan(0);
    expect(sampleHeight(hm, 1500, -7500)).toBeLessThan(0); // coarse land, but not given
  });
});
