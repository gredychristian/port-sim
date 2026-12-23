import { describe, expect, it } from 'vitest';
import { YARD_ROW_WIDTH_M, YARD_SLOT_LENGTH_M, rectCorners, yardSlotCenter } from './geometry';
import type { YardBlockShape, YardRules } from './types';
import {
  TEU_PER_SLOT_TIER,
  defaultLaneSizes,
  yardBlockOf,
  yardLayout,
  yardShapeSize,
  yardEndBufferM,
  yardSize,
  yardSizeProblem,
  yardSizeText,
  yardWidthM,
} from './yard';
/** rules.json yard (shared/ does not read data/). */
const RULES: YardRules = {
  endBufferM: 12.192,
  equipmentLaneM: 15,
  capacityTiers: 5,
  truckLineM: 2.2,
  truckSideM: 3.6,
  minRows: 6,
  maxRows: 10,
  truckLaneM: 4,
  wheelTrackM: 1.6,
  nearEdgeM: 6,
  farEdgeM: 2.4,
  reachStackerApronM: 10,
};

const block = (lengthM: number, widthM: number, rotation = 0): YardBlockShape => ({
  type: 'yardBlock',
  center: { x: 1000, z: -1000 },
  rotation,
  lengthM,
  widthM,
  use: 'import',
});

/** A new yard of `slots` slots and `rows` rows (+ 1 truck lane). */
const sized = (slots: number, rows: number, rotation = 0): YardBlockShape =>
  block(
    yardShapeSize(slots, rows, RULES).lengthM,
    yardShapeSize(slots, rows, RULES).widthM,
    rotation,
  );

/** An old yard (save version 30 and before): the 15 m drive lane. */
const legacy = (lengthM: number, widthM: number): YardBlockShape => ({
  ...block(lengthM, widthM),
  legacyLane: true,
});

describe('container yard size in boxes (GDD 4.3.3)', () => {
  it('is rows x 2.84 m + 8.4 m wide and whole slots + 2 end buffers long, with no land left over', () => {
    const s = yardShapeSize(15, 6, RULES);
    expect(s.lengthM).toBeCloseTo(15 * YARD_SLOT_LENGTH_M + 2 * RULES.endBufferM, 9);
    expect(s.widthM).toBeCloseTo(6 * YARD_ROW_WIDTH_M + 8.4, 9);
    expect(yardWidthM(10, RULES)).toBeCloseTo(10 * YARD_ROW_WIDTH_M + 8.4, 9);
    expect(yardSize(sized(15, 6), RULES)).toEqual({ slots: 15, rows: 6 });
    expect(yardSizeText(15, 6)).toBe('15 slot × 6 baris + 1 jalur truk');
  });

  it('takes 6 to 10 rows and at least one slot; refuses 5 and 11 rows and odd sizes', () => {
    for (const rows of [6, 7, 8, 9, 10]) expect(yardSizeProblem(sized(3, rows), RULES)).toBeNull();
    expect(yardSizeProblem(sized(1, 6), RULES)).toBeNull();
    expect(yardSizeProblem(sized(3, 5), RULES)).toMatch(/terlalu sempit/);
    expect(yardSizeProblem(sized(3, 11), RULES)).toMatch(/terlalu lebar/);
    expect(yardSizeProblem(block(200, 40), RULES)).toMatch(/Lebar container yard harus pas/);
    const w = yardShapeSize(1, 6, RULES).widthM;
    expect(yardSizeProblem(block(200, w), RULES)).toMatch(/kelipatan slot/);
    expect(yardSizeProblem(block(0, w), RULES)).toMatch(/paling sedikit 1 slot/);
  });

  it('lays the rows from the truck lane side: the first row 6 m in, the last 2.4 m from the far edge', () => {
    // Facing east: the right side (south, +z) holds the truck lane; rows go north (-z).
    const s = sized(15, 6);
    const l = yardLayout(s, RULES);
    expect(l.lanes).toBe(15);
    expect(l.rows).toBe(6);
    expect(l.slots).toBe(90);
    expect(l.capacityTeu).toBe(90 * TEU_PER_SLOT_TIER * RULES.capacityTiers);
    // The slots start after the end buffer (GDD 4.3.3) and end one buffer before the far end.
    expect(l.origin.x).toBeCloseTo(1000 - s.lengthM / 2 + RULES.endBufferM, 9);
    expect(l.origin.x + 15 * YARD_SLOT_LENGTH_M).toBeCloseTo(
      1000 + s.lengthM / 2 - RULES.endBufferM,
      9,
    );
    expect(l.origin.z).toBeCloseTo(-1000 + s.widthM / 2 - RULES.nearEdgeM, 9);
    const farRowEdge = l.origin.z - 6 * YARD_ROW_WIDTH_M;
    expect(farRowEdge - (-1000 - s.widthM / 2)).toBeCloseTo(RULES.farEdgeM, 9);
  });

  it('a yard without end buffers (noEndBuffer, an older save) keeps its slots over its whole length', () => {
    const s = {
      ...block(15 * YARD_SLOT_LENGTH_M, yardWidthM(6, RULES)),
      noEndBuffer: true as const,
    };
    expect(yardEndBufferM(s, RULES)).toBe(0);
    expect(yardSize(s, RULES)).toEqual({ slots: 15, rows: 6 });
    expect(yardSizeProblem(s, RULES)).toBeNull();
    const l = yardLayout(s, RULES);
    expect(l.lanes).toBe(15);
    expect(l.origin.x).toBeCloseTo(1000 - s.lengthM / 2, 9);
    // A new yard of the same length has 13 slots (the buffers take 24.4 m) and is refused.
    expect(yardSizeProblem(block(15 * YARD_SLOT_LENGTH_M, yardWidthM(6, RULES)), RULES)).toMatch(
      /zona buffer/,
    );
  });
});

describe('old container yard slot grid (legacyLane)', () => {
  it('fits whole slot lanes along and whole rows across, after the drive lane', () => {
    // 200 m / 12.92 m = 15.5 lanes; (40 - 15) m / 2.838 m = 8.8 rows.
    const l = yardLayout(legacy(200, 40), RULES);
    expect(l.lanes).toBe(15);
    expect(l.rows).toBe(8);
    expect(l.slots).toBe(120);
    // Every slot holds 2 TEU per tier, whatever the lane size.
    expect(TEU_PER_SLOT_TIER).toBe(2);
    expect(l.capacityTeu).toBe(120 * 2 * 5);
  });

  it('counts a block drawn exactly N slots long and N rows wide as N', () => {
    const l = yardLayout(legacy(10 * YARD_SLOT_LENGTH_M, 15 + 6 * YARD_ROW_WIDTH_M), RULES);
    expect(l.lanes).toBe(10);
    expect(l.rows).toBe(6);
  });

  it('has no slots when the block is narrower than the drive lane plus one row', () => {
    expect(yardLayout(legacy(200, 17), RULES).rows).toBe(0);
    expect(yardLayout(legacy(200, 17), RULES).capacityTeu).toBe(0);
    expect(yardLayout(legacy(12, 40), RULES).lanes).toBe(0);
  });

  it('puts the grid in the middle of the area left of the drive lane', () => {
    // Facing east: the right side (south, +z) holds the lane.
    const l = yardLayout(legacy(200, 40), RULES);
    const spareAlong = (200 - 15 * YARD_SLOT_LENGTH_M) / 2;
    const spareAcross = (25 - 8 * YARD_ROW_WIDTH_M) / 2;
    expect(l.origin.x).toBeCloseTo(1000 - 100 + spareAlong, 9);
    expect(l.origin.z).toBeCloseTo(-1000 + 20 - 15 - spareAcross, 9);
  });
});

describe('yard block', () => {
  it('keeps every container of the block inside the drawn rectangle, also when turned', () => {
    for (const s of [sized(11, 8, 0.6), { ...legacy(150, 45), rotation: 0.6 }]) {
      const yb = yardBlockOf(5, s, RULES, 0.667);
      expect(yb.bays).toBe(2 * yardLayout(s, RULES).lanes);
      // Local coordinates of a ground point: along the block and to its left.
      const [c0] = rectCorners(s.center, s.rotation, s.lengthM, s.widthM);
      const local = (p: { x: number; z: number }) => {
        const dx = p.x - c0!.x;
        const dz = p.z - c0!.z;
        return {
          along: dx * Math.cos(s.rotation) - dz * Math.sin(s.rotation),
          left: -dx * Math.sin(s.rotation) - dz * Math.cos(s.rotation),
        };
      };
      const lane = s.legacyLane ? RULES.equipmentLaneM : RULES.nearEdgeM;
      for (const [bay, row] of [
        [0, 0],
        [yb.bays - 2, yb.rows - 1],
      ] as const) {
        const p = local(yardSlotCenter(yb, bay, row, 40));
        expect(p.along).toBeGreaterThan(0);
        expect(p.along).toBeLessThan(s.lengthM);
        expect(p.left).toBeGreaterThan(lane); // never on the truck lane
        expect(p.left).toBeLessThan(s.widthM);
      }
    }
  });

  it('gives a new block slot lane sizes by the TEU share of 40 ft, spread evenly', () => {
    expect(defaultLaneSizes(6, 0.667)).toEqual([40, 20, 40, 40, 20, 40]);
    expect(defaultLaneSizes(4, 1)).toEqual([40, 40, 40, 40]);
    expect(defaultLaneSizes(4, 0)).toEqual([20, 20, 20, 20]);
  });
});
