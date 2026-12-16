// Slot grid of a drawn yard block (GDD 4.3, docs/architecture.md section 9.3).
//
// The player draws a rectangle in meters. Along its right long side (the
// side drawn first, see ui/drawRect.ts) runs the drive lane for trucks and
// yard equipment, rules.json yard.equipmentLaneM wide. The rest is filled
// with the fixed slot grid of shared/geometry.ts: as many whole rows
// (across, YARD_ROW_WIDTH_M each) and whole slot lanes (along,
// YARD_SLOT_LENGTH_M each) as fit. Space left over is split evenly on both
// ends, so the grid sits in the middle of the usable area.
//
// The layout is computed from the shape every time it is needed; only the
// shape is saved.
import { BAYS_PER_SLOT, YARD_ROW_WIDTH_M, YARD_SLOT_LENGTH_M, angleToDir } from './geometry';
import type { RectShape, Vec2, YardBlock, YardBlockShape, YardRules, YardSlotSize } from './types';

/**
 * TEU on one slot, one tier high: two 20 ft containers in a 20 ft lane, or
 * one 40 ft container in a 40 ft lane. Both are 2 TEU, so the capacity does
 * not depend on the lane sizes.
 */
export const TEU_PER_SLOT_TIER = 2;

/** Rounding guard: a block drawn exactly N rows wide must give N rows. */
const FIT_EPS = 1e-9;

export interface YardLayout {
  rows: number; // across the block
  lanes: number; // slot lanes along the block (bays = lanes x 2)
  slots: number; // ground slots: rows x lanes
  capacityTeu: number; // at rules.json yard.capacityTiers high
  /** Outer corner of bay 0, row 0 (YardBlock.origin). Bays run along the shape's rotation. */
  origin: Vec2;
}

/** Rows, slot lanes, and capacity of a yard block of this size. */
export function yardLayout(shape: RectShape, rules: YardRules): YardLayout {
  const usableWidthM = shape.widthM - rules.equipmentLaneM;
  const rows = Math.max(0, Math.floor(usableWidthM / YARD_ROW_WIDTH_M + FIT_EPS));
  const lanes = Math.max(0, Math.floor(shape.lengthM / YARD_SLOT_LENGTH_M + FIT_EPS));
  const slots = rows * lanes;

  // Measured from the center: along the length, and to the left across it.
  const alongM = -(lanes * YARD_SLOT_LENGTH_M) / 2;
  const leftM =
    -shape.widthM / 2 + rules.equipmentLaneM + (usableWidthM - rows * YARD_ROW_WIDTH_M) / 2;
  const along = angleToDir(shape.rotation);
  const left = angleToDir(shape.rotation + Math.PI / 2);
  return {
    rows,
    lanes,
    slots,
    capacityTeu: slots * TEU_PER_SLOT_TIER * rules.capacityTiers,
    origin: {
      x: shape.center.x + along.x * alongM + left.x * leftM,
      z: shape.center.z + along.z * alongM + left.z * leftM,
    },
  };
}

/**
 * Container size of each slot lane of a new block. A 40 ft lane and a
 * 20 ft lane hold the same TEU, so the share of 40 ft lanes follows the
 * TEU share of 40 ft containers (rules.json containerMix), spread evenly
 * over the block. No random numbers: the same block always gets the same
 * lanes, so it can be rebuilt from its shape after load.
 */
export function defaultLaneSizes(lanes: number, teuShare40ft: number): YardSlotSize[] {
  const sizes: YardSlotSize[] = [];
  for (let i = 0; i < lanes; i++) {
    sizes.push(Math.round((i + 1) * teuShare40ft) > Math.round(i * teuShare40ft) ? 40 : 20);
  }
  return sizes;
}

/** The yard block the sim works with (containers, equipment) for a built yard structure. */
export function yardBlockOf(
  id: number,
  shape: YardBlockShape,
  rules: YardRules,
  teuShare40ft: number,
): YardBlock {
  const layout = yardLayout(shape, rules);
  return {
    id,
    origin: layout.origin,
    rotation: shape.rotation,
    bays: layout.lanes * BAYS_PER_SLOT,
    rows: layout.rows,
    slotSizes: defaultLaneSizes(layout.lanes, teuShare40ft),
    use: shape.use,
  };
}
