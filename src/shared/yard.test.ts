import { describe, expect, it } from 'vitest';
import { YARD_ROW_WIDTH_M, YARD_SLOT_LENGTH_M, rectCorners, yardSlotCenter } from './geometry';
import type { YardBlockShape, YardRules } from './types';
import { TEU_PER_SLOT_TIER, defaultLaneSizes, yardBlockOf, yardLayout } from './yard';

const RULES: YardRules = { equipmentLaneM: 15, capacityTiers: 5, truckLineM: 2.2, truckSideM: 3.6 };

const block = (lengthM: number, widthM: number, rotation = 0): YardBlockShape => ({
  type: 'yardBlock',
  center: { x: 1000, z: -1000 },
  rotation,
  lengthM,
  widthM,
  use: 'import',
});

describe('yard block slot grid (GDD 4.3)', () => {
  it('fits whole slot lanes along and whole rows across, after the drive lane', () => {
    // 200 m / 12.92 m = 15.5 lanes; (40 - 15) m / 2.838 m = 8.8 rows.
    const l = yardLayout(block(200, 40), RULES);
    expect(l.lanes).toBe(15);
    expect(l.rows).toBe(8);
    expect(l.slots).toBe(120);
    // Every slot holds 2 TEU per tier, whatever the lane size.
    expect(TEU_PER_SLOT_TIER).toBe(2);
    expect(l.capacityTeu).toBe(120 * 2 * 5);
  });

  it('counts a block drawn exactly N slots long and N rows wide as N', () => {
    const l = yardLayout(block(10 * YARD_SLOT_LENGTH_M, 15 + 6 * YARD_ROW_WIDTH_M), RULES);
    expect(l.lanes).toBe(10);
    expect(l.rows).toBe(6);
  });

  it('has no slots when the block is narrower than the drive lane plus one row', () => {
    expect(yardLayout(block(200, 17), RULES).rows).toBe(0);
    expect(yardLayout(block(200, 17), RULES).capacityTeu).toBe(0);
    expect(yardLayout(block(12, 40), RULES).lanes).toBe(0);
  });

  it('puts the grid in the middle of the area left of the drive lane', () => {
    // Facing east: the right side (south, +z) holds the lane.
    const s = block(200, 40);
    const l = yardLayout(s, RULES);
    const spareAlong = (200 - 15 * YARD_SLOT_LENGTH_M) / 2;
    const spareAcross = (25 - 8 * YARD_ROW_WIDTH_M) / 2;
    expect(l.origin.x).toBeCloseTo(1000 - 100 + spareAlong, 9);
    expect(l.origin.z).toBeCloseTo(-1000 + 20 - 15 - spareAcross, 9);
  });

  it('keeps every container of the block inside the drawn rectangle, also when turned', () => {
    const s = block(150, 45, 0.6);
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
    for (const [bay, row] of [
      [0, 0],
      [yb.bays - 2, yb.rows - 1],
    ] as const) {
      const p = local(yardSlotCenter(yb, bay, row, 40));
      expect(p.along).toBeGreaterThan(0);
      expect(p.along).toBeLessThan(s.lengthM);
      expect(p.left).toBeGreaterThan(RULES.equipmentLaneM); // never on the drive lane
      expect(p.left).toBeLessThan(s.widthM);
    }
  });

  it('gives a new block slot lane sizes by the TEU share of 40 ft, spread evenly', () => {
    expect(defaultLaneSizes(6, 0.667)).toEqual([40, 20, 40, 40, 20, 40]);
    expect(defaultLaneSizes(4, 1)).toEqual([40, 40, 40, 40]);
    expect(defaultLaneSizes(4, 0)).toEqual([20, 20, 20, 20]);
  });
});
