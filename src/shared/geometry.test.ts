import { describe, expect, it } from 'vitest';
import {
  BAYS_PER_SLOT,
  CONTAINER_LENGTH_M,
  CONTAINER_WIDTH_M,
  YARD_GAP_M,
  YARD_ROW_WIDTH_M,
  YARD_SLOT_LENGTH_M,
  angleToDir,
  convexPolygonsOverlap,
  isInsideMap,
  isYardBayValid,
  isYardPlacementValid,
  pointInPolygon,
  rectCorners,
  segmentsCross,
  yardAcrossSpan,
  yardAlongSpan,
  yardBlockSizeM,
  yardSlotCenter,
  yardSlotMidAlong,
} from './geometry';
import type { YardBlock } from './types';

const block = (rotation: number): YardBlock => ({
  id: 1,
  origin: { x: 100, z: -200 },
  rotation,
  bays: 10,
  rows: 4,
  slotSizes: [20, 40, 20, 40, 20],
  use: 'import',
});

describe('angleToDir', () => {
  it('points east at 0 and north (-z) at 90 degrees', () => {
    expect(angleToDir(0).x).toBeCloseTo(1);
    expect(angleToDir(0).z).toBeCloseTo(0);
    expect(angleToDir(Math.PI / 2).x).toBeCloseTo(0);
    expect(angleToDir(Math.PI / 2).z).toBeCloseTo(-1);
  });
});

describe('yard slot constants (GDD 4.3)', () => {
  it('keeps a 40 cm gap and the slot pitch from the GDD', () => {
    expect(YARD_GAP_M).toBe(0.4);
    expect(BAYS_PER_SLOT).toBe(2);
    expect(YARD_SLOT_LENGTH_M).toBeCloseTo(12.92, 2);
    expect(YARD_ROW_WIDTH_M).toBeCloseTo(2.84, 2);
  });

  it('fits one 40 ft or two 20 ft containers in a slot', () => {
    expect(CONTAINER_LENGTH_M[40]).toBeLessThan(YARD_SLOT_LENGTH_M - YARD_GAP_M);
    expect(2 * CONTAINER_LENGTH_M[20] + 2 * YARD_GAP_M).toBeCloseTo(YARD_SLOT_LENGTH_M);
  });
});

describe('isYardBayValid', () => {
  it('lets a 40 ft container start only at an even bay inside the block', () => {
    expect(isYardBayValid(0, 40, 10)).toBe(true);
    expect(isYardBayValid(8, 40, 10)).toBe(true);
    expect(isYardBayValid(1, 40, 10)).toBe(false); // would cross a slot edge
    expect(isYardBayValid(10, 40, 10)).toBe(false); // outside the block
  });

  it('lets a 20 ft container use either half of a slot', () => {
    expect(isYardBayValid(0, 20, 10)).toBe(true);
    expect(isYardBayValid(9, 20, 10)).toBe(true);
    expect(isYardBayValid(10, 20, 10)).toBe(false);
    expect(isYardBayValid(-1, 20, 10)).toBe(false);
  });
});

describe('isYardPlacementValid', () => {
  it('only allows the lane size in a slot lane, in every row', () => {
    const b = block(0); // lanes (slots 0..4): 20, 40, 20, 40, 20
    for (let row = 0; row < b.rows; row++) {
      expect(isYardPlacementValid(b, 0, row, 20)).toBe(true);
      expect(isYardPlacementValid(b, 1, row, 20)).toBe(true);
      expect(isYardPlacementValid(b, 0, row, 40)).toBe(false); // 40 ft in a 20 ft lane
      expect(isYardPlacementValid(b, 2, row, 40)).toBe(true);
      expect(isYardPlacementValid(b, 2, row, 20)).toBe(false); // 20 ft in a 40 ft lane
      expect(isYardPlacementValid(b, 3, row, 20)).toBe(false);
    }
    expect(isYardPlacementValid(b, 3, 0, 40)).toBe(false); // odd bay
    expect(isYardPlacementValid(b, 0, 4, 20)).toBe(false); // no such row
  });
});

describe('slot center is the same for 20 ft and 40 ft', () => {
  for (const rotation of [0, Math.PI / 3]) {
    it(`keeps every slot center in place (rotation ${rotation.toFixed(2)})`, () => {
      const b = block(rotation);
      for (let slot = 0; slot < b.bays / BAYS_PER_SLOT; slot++) {
        for (let row = 0; row < b.rows; row++) {
          const bay = slot * BAYS_PER_SLOT;
          // The middle of the two 20 ft containers is where a 40 ft one sits.
          const a = yardSlotCenter(b, bay, row, 20);
          const c = yardSlotCenter(b, bay + 1, row, 20);
          const mid40 = yardSlotCenter(b, bay, row, 40);
          expect((a.x + c.x) / 2).toBeCloseTo(mid40.x);
          expect((a.z + c.z) / 2).toBeCloseTo(mid40.z);
        }
      }
    });
  }

  it('puts the slot middle at the same distance along for both sizes', () => {
    for (let slot = 0; slot < 5; slot++) {
      const bay = slot * BAYS_PER_SLOT;
      const s40 = yardAlongSpan(bay, 40);
      const a = yardAlongSpan(bay, 20);
      const b = yardAlongSpan(bay + 1, 20);
      expect((s40.start + s40.end) / 2).toBeCloseTo(yardSlotMidAlong(slot));
      expect((a.start + b.end) / 2).toBeCloseTo(yardSlotMidAlong(slot));
    }
  });
});

describe('yardAlongSpan', () => {
  it('keeps 40 cm between the two 20 ft containers of a slot and the next slot', () => {
    const a = yardAlongSpan(0, 20);
    const b = yardAlongSpan(1, 20);
    const c = yardAlongSpan(2, 20);
    expect(a.start).toBeCloseTo(YARD_GAP_M / 2);
    expect(b.start - a.end).toBeCloseTo(YARD_GAP_M);
    expect(c.start - b.end).toBeCloseTo(YARD_GAP_M);
    expect(b.end).toBeCloseTo(YARD_SLOT_LENGTH_M - YARD_GAP_M / 2);
  });

  it('centers a 40 ft container inside its slot', () => {
    const s = yardAlongSpan(2, 40);
    expect(s.end - s.start).toBeCloseTo(CONTAINER_LENGTH_M[40]);
    expect((s.start + s.end) / 2).toBeCloseTo(1.5 * YARD_SLOT_LENGTH_M);
    expect(s.start).toBeGreaterThan(YARD_SLOT_LENGTH_M); // stays inside slot 1
    expect(s.end).toBeLessThan(2 * YARD_SLOT_LENGTH_M);
  });
});

describe('yardAcrossSpan', () => {
  it('keeps 40 cm between rows', () => {
    const a = yardAcrossSpan(0);
    const b = yardAcrossSpan(1);
    expect(a.end - a.start).toBeCloseTo(CONTAINER_WIDTH_M);
    expect(b.start - a.end).toBeCloseTo(YARD_GAP_M);
  });
});

describe('yardBlockSizeM', () => {
  it('measures a block from its slots and rows', () => {
    const size = yardBlockSizeM({ bays: 10, rows: 4 });
    expect(size.lengthM).toBeCloseTo(5 * YARD_SLOT_LENGTH_M);
    expect(size.widthM).toBeCloseTo(4 * YARD_ROW_WIDTH_M);
  });
});

describe('yardSlotCenter', () => {
  const L = YARD_SLOT_LENGTH_M;
  const W = YARD_ROW_WIDTH_M;
  const L20 = CONTAINER_LENGTH_M[20];

  it('puts a 20 ft container in its half of the slot', () => {
    const p = yardSlotCenter(block(0), 0, 0, 20);
    expect(p.x).toBeCloseTo(100 + YARD_GAP_M / 2 + L20 / 2); // east along the bays
    expect(p.z).toBeCloseTo(-200 - W / 2); // half a row north
    const q = yardSlotCenter(block(0), 1, 0, 20);
    expect(q.x - p.x).toBeCloseTo(L20 + YARD_GAP_M);
  });

  it('puts a 40 ft container in the middle of its slot', () => {
    const p = yardSlotCenter(block(0), 2, 1, 40);
    expect(p.x).toBeCloseTo(100 + 1.5 * L);
    expect(p.z).toBeCloseTo(-200 - 1.5 * W);
  });

  it('follows the block rotation', () => {
    const p = yardSlotCenter(block(Math.PI / 2), 0, 0, 40);
    expect(p.x).toBeCloseTo(100 - W / 2); // rows go west when bays go north
    expect(p.z).toBeCloseTo(-200 - L / 2);
  });
});

describe('polygons', () => {
  it('puts rectangle corners around the center, length along the rotation', () => {
    const c = rectCorners({ x: 100, z: -100 }, 0, 40, 10);
    expect(c).toEqual([
      { x: 80, z: -95 },
      { x: 120, z: -95 },
      { x: 120, z: -105 },
      { x: 80, z: -105 },
    ]);
    // Turned 90 degrees: the length now runs north (-z).
    const n = rectCorners({ x: 0, z: 0 }, Math.PI / 2, 40, 10);
    const zs = n.map((p) => p.z);
    expect(Math.max(...zs) - Math.min(...zs)).toBeCloseTo(40, 9);
  });

  it('finds points inside a polygon', () => {
    const r = rectCorners({ x: 0, z: 0 }, 0.3, 40, 10);
    expect(pointInPolygon({ x: 0, z: 0 }, r)).toBe(true);
    expect(pointInPolygon({ x: 0, z: 30 }, r)).toBe(false);
  });

  it('tells overlap from touching and from a gap', () => {
    const a = rectCorners({ x: 0, z: 0 }, 0, 10, 10);
    expect(convexPolygonsOverlap(a, rectCorners({ x: 9, z: 0 }, 0, 10, 10))).toBe(true);
    expect(convexPolygonsOverlap(a, rectCorners({ x: 10, z: 0 }, 0, 10, 10))).toBe(false);
    expect(convexPolygonsOverlap(a, rectCorners({ x: 10, z: 10 }, 0, 10, 10))).toBe(false);
    expect(convexPolygonsOverlap(a, rectCorners({ x: 30, z: 0 }, 0, 10, 10))).toBe(false);
  });

  it('checks the gap along every edge, also for turned rectangles', () => {
    // A diamond (square turned 45 degrees) next to the corner of a square:
    // the bounding boxes overlap, the shapes do not.
    const a = rectCorners({ x: 0, z: 0 }, 0, 10, 10);
    const diamond = rectCorners({ x: 11, z: 11 }, Math.PI / 4, 10, 10);
    expect(convexPolygonsOverlap(a, diamond)).toBe(false);
    expect(convexPolygonsOverlap(a, rectCorners({ x: 8, z: 8 }, Math.PI / 4, 10, 10))).toBe(true);
  });

  it('finds segments that cross, but not ones that only touch', () => {
    const p = (x: number, z: number) => ({ x, z });
    expect(segmentsCross(p(0, 0), p(10, 10), p(0, 10), p(10, 0))).toBe(true);
    expect(segmentsCross(p(0, 0), p(10, 0), p(10, 0), p(10, 10))).toBe(false);
    expect(segmentsCross(p(0, 0), p(10, 0), p(0, 1), p(10, 1))).toBe(false);
  });

  it('checks that all points are inside the play area', () => {
    expect(
      isInsideMap([
        { x: 0, z: 0 },
        { x: 15000, z: -15000 },
      ]),
    ).toBe(true);
    expect(isInsideMap([{ x: -1, z: -10 }])).toBe(false);
    expect(isInsideMap([{ x: 10, z: 1 }])).toBe(false);
  });
});
