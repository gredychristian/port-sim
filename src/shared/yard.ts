// Slot grid of a yard block (GDD 4.3.3, docs/architecture.md section 9.3
// and section 14, "Container yard per kotak").
//
// A yard is sized in slots and rows, not meters: its length is whole slots
// (YARD_SLOT_LENGTH_M each, at least one), its width rules.json
// yard.minRows to maxRows rows (YARD_ROW_WIDTH_M each) plus the fixed parts
// across it, measured from the first row's outer edge outward:
//
//   block edge | RTG wheel track | truck lane | row 0, row 1, ... | wheel track | block edge
//   nearEdgeM (6.0 m) ...................... 0 | rows ............. | farEdgeM (2.4 m)
//
// The truck lane runs along the right long side (the side drawn first, see
// ui/drawRect.ts). At both ends (the short sides) an empty buffer
// rules.json yard.endBufferM long (one 40 ft container) is never stacked
// on: the trucks come in from the road and go out to it there (GDD
// 4.3.3). So the rectangle follows from the counts exactly
// (yardShapeSize: the slots plus two buffers), with no land left over and
// no rounding to meters; the slots lie in the middle of its length.
// A yard sized in slots and rows from a save before version 32
// (YardBlockShape.noEndBuffer) has no buffers: its slots fill its length.
//
// An old yard (YardBlockShape.legacyLane, saves before version 31) keeps
// its old layout: a drive lane rules.json yard.equipmentLaneM wide along
// the right side, and as many whole rows and slot lanes as fit in the rest,
// the grid in the middle of it.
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
/** A size this close (meters) to a whole count of slots or rows counts as exact. */
const SIZE_EPS_M = 1e-6;

export interface YardLayout {
  rows: number; // across the block
  lanes: number; // slot lanes along the block (bays = lanes x 2)
  slots: number; // ground slots: rows x lanes
  capacityTeu: number; // at rules.json yard.capacityTiers high
  /** Outer corner of bay 0, row 0 (YardBlock.origin). Bays run along the shape's rotation. */
  origin: Vec2;
}

/** True for an old yard with the 15 m drive lane (saves before version 31). */
export function isLegacyYard(shape: { legacyLane?: true }): boolean {
  return shape.legacyLane === true;
}

type SizeRules = Pick<YardRules, 'nearEdgeM' | 'farEdgeM' | 'endBufferM'>;

/** The yard flags its buffers depend on. */
type YardFlags = { legacyLane?: true; noEndBuffer?: true };

/** True for a yard with the empty buffers at its ends (not an old yard, not noEndBuffer). */
export function hasEndBuffer(shape: YardFlags): boolean {
  return !isLegacyYard(shape) && shape.noEndBuffer !== true;
}

/** Length of the empty buffer at each end of a yard (0 without buffers). */
export function yardEndBufferM(shape: YardFlags, rules: Pick<YardRules, 'endBufferM'>): number {
  return hasEndBuffer(shape) ? rules.endBufferM : 0;
}

/** Width of a new yard of this many rows: the rows plus the truck lane side and the far side. */
export function yardWidthM(rows: number, rules: Pick<YardRules, 'nearEdgeM' | 'farEdgeM'>): number {
  return rows * YARD_ROW_WIDTH_M + rules.nearEdgeM + rules.farEdgeM;
}

/** Length of a new yard of this many slots: the slots and the empty buffer at both ends. */
export function yardLengthM(slots: number, rules: Pick<YardRules, 'endBufferM'>): number {
  return slots * YARD_SLOT_LENGTH_M + 2 * rules.endBufferM;
}

/** The rectangle size of a new yard of `slots` slots and `rows` rows (+ 1 truck lane). */
export function yardShapeSize(
  slots: number,
  rows: number,
  rules: SizeRules,
): { lengthM: number; widthM: number } {
  return { lengthM: yardLengthM(slots, rules), widthM: yardWidthM(rows, rules) };
}

/** Slots and rows of a yard's rectangle (new, or noEndBuffer), rounded to the nearest whole count. */
export function yardSize(
  shape: Pick<RectShape, 'lengthM' | 'widthM'> & YardFlags,
  rules: SizeRules,
): { slots: number; rows: number } {
  return {
    slots: Math.round((shape.lengthM - 2 * yardEndBufferM(shape, rules)) / YARD_SLOT_LENGTH_M),
    rows: Math.round((shape.widthM - rules.nearEdgeM - rules.farEdgeM) / YARD_ROW_WIDTH_M),
  };
}

/** A decimal number for the player: 2,84. */
function dec(v: number): string {
  return String(Math.round(v * 100) / 100).replace('.', ',');
}

/** The size of a yard for the player: "15 slot × 6 baris + 1 jalur truk". */
export function yardSizeText(slots: number, rows: number): string {
  return `${slots} slot × ${rows} baris + 1 jalur truk`;
}

/**
 * Why a new yard's rectangle breaks the size rules (GDD 4.3.3), or null:
 * whole slots (at least one) along it, whole rows (minRows to maxRows)
 * plus the truck lane across it.
 */
export function yardSizeProblem(
  shape: Pick<RectShape, 'lengthM' | 'widthM'> & YardFlags,
  rules: Pick<YardRules, 'nearEdgeM' | 'farEdgeM' | 'endBufferM' | 'minRows' | 'maxRows'>,
): string | null {
  const { slots, rows } = yardSize(shape, rules);
  const extra = dec(rules.nearEdgeM + rules.farEdgeM);
  if (Math.abs(shape.widthM - yardWidthM(rows, rules)) > SIZE_EPS_M) {
    return `Lebar container yard harus pas sejumlah baris: baris × ${dec(YARD_ROW_WIDTH_M)} m + ${extra} m (jalur truk dan jalur roda RTG).`;
  }
  if (rows < rules.minRows) {
    return `Container yard terlalu sempit: paling sedikit ${rules.minRows} baris container + 1 jalur truk.`;
  }
  if (rows > rules.maxRows) {
    return `Container yard terlalu lebar: paling banyak ${rules.maxRows} baris container + 1 jalur truk.`;
  }
  if (slots < 1) return 'Container yard harus paling sedikit 1 slot panjangnya.';
  const buffers = 2 * yardEndBufferM(shape, rules);
  if (Math.abs(shape.lengthM - (slots * YARD_SLOT_LENGTH_M + buffers)) > SIZE_EPS_M) {
    return buffers > 0
      ? `Panjang container yard harus kelipatan slot (${dec(YARD_SLOT_LENGTH_M)} m) ditambah zona buffer ${dec(rules.endBufferM)} m di kedua ujung.`
      : `Panjang container yard harus kelipatan slot (${dec(YARD_SLOT_LENGTH_M)} m).`;
  }
  return null;
}

/** Rows, slot lanes, and capacity of a yard block of this shape (see the top of this file). */
export function yardLayout(
  shape: RectShape & YardFlags,
  rules: Pick<
    YardRules,
    'equipmentLaneM' | 'capacityTiers' | 'nearEdgeM' | 'farEdgeM' | 'endBufferM'
  >,
): YardLayout {
  let rows: number;
  let leftM: number; // the first row's outer edge, meters to the left of the center
  if (isLegacyYard(shape)) {
    const usableWidthM = shape.widthM - rules.equipmentLaneM;
    rows = Math.max(0, Math.floor(usableWidthM / YARD_ROW_WIDTH_M + FIT_EPS));
    leftM = -shape.widthM / 2 + rules.equipmentLaneM + (usableWidthM - rows * YARD_ROW_WIDTH_M) / 2;
  } else {
    const usableWidthM = shape.widthM - rules.nearEdgeM - rules.farEdgeM;
    rows = Math.max(0, Math.floor(usableWidthM / YARD_ROW_WIDTH_M + FIT_EPS));
    leftM = -shape.widthM / 2 + rules.nearEdgeM;
  }
  const slotsM = shape.lengthM - 2 * yardEndBufferM(shape, rules);
  const lanes = Math.max(0, Math.floor(slotsM / YARD_SLOT_LENGTH_M + FIT_EPS));
  const slots = rows * lanes;

  // Measured from the center: along the length, and to the left across it.
  const alongM = -(lanes * YARD_SLOT_LENGTH_M) / 2;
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
