// Model: a yard block (GDD 4.3 and 7.1.4, Task 38), as large as the player
// drew it. Sizes of the details from structure-models.json, the slot grid
// from shared/yard.ts (the same one the sim stacks on), heights from
// structureLevels.ts.
//
// Built in the block's own frame: x along its length (its center at 0), z
// across, y the world height; the game's "left" of the block is -z here,
// so the drive lane (the right side, drawn first) is on +z.
// - LOD0: the paved slab, the darker drive lane with a faded yellow line
//   along the slots' edge, the slot grid painted in faded white (a line
//   between the rows, and one between the slot lanes), and a band in the
//   block's use color round the edge; a lamp mast at each corner
//   (details, instanced);
// - LOD1: the slab, the lane, and the band.
import * as THREE from 'three';
import { YARD_ROW_WIDTH_M, YARD_SLOT_LENGTH_M } from '../../shared/geometry';
import type { StructureModelsData, YardRules } from '../../shared/types';
import { yardLayout } from '../../shared/yard';
import { STRUCTURE_MODEL as C } from '../palette';
import { merge, Surface } from './build';
import { PAINT_LIFT_M, paint } from './quay';
import type { DetailPlacement, StructureModel } from './structureDetails';
import type { StructureLevels } from './structureLevels';

/** A painted line of the block: from (x0, z0) to (x1, z1), straight along x or along z. */
export interface YardMark {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  kind: 'grid' | 'lane';
}

/**
 * The painted lines of a block, in its frame: the border of every row and
 * slot lane of its slot grid, and the line between the drive lane and the
 * slots.
 */
export function yardMarks(
  size: { lengthM: number; widthM: number },
  rules: Pick<YardRules, 'equipmentLaneM' | 'capacityTiers'>,
): YardMark[] {
  const local = { center: { x: 0, z: 0 }, rotation: 0, ...size };
  const layout = yardLayout(local, { ...rules, truckLineM: 0, truckSideM: 0 });
  const marks: YardMark[] = [];
  const laneZ = size.widthM / 2 - Math.min(rules.equipmentLaneM, size.widthM);
  marks.push({ x0: -size.lengthM / 2, z0: laneZ, x1: size.lengthM / 2, z1: laneZ, kind: 'lane' });
  if (layout.slots === 0) return marks;
  // With rotation 0 the game's left is -z: the rows go from the origin toward -z.
  const x0 = layout.origin.x;
  const z0 = layout.origin.z;
  const x1 = x0 + layout.lanes * YARD_SLOT_LENGTH_M;
  const z1 = z0 - layout.rows * YARD_ROW_WIDTH_M;
  for (let r = 0; r <= layout.rows; r++) {
    const z = z0 - r * YARD_ROW_WIDTH_M;
    marks.push({ x0, z0: z, x1, z1: z, kind: 'grid' });
  }
  for (let l = 0; l <= layout.lanes; l++) {
    const x = x0 + l * YARD_SLOT_LENGTH_M;
    marks.push({ x0: x, z0, x1: x, z1, kind: 'grid' });
  }
  return marks;
}

/** A yard block of lengthM x widthM, its edge band in `useColor`. */
export function buildYardBlockModel(
  size: { lengthM: number; widthM: number },
  rules: Pick<YardRules, 'equipmentLaneM' | 'capacityTiers'>,
  useColor: number,
  spec: StructureModelsData,
  levels: StructureLevels,
): StructureModel {
  const y = spec.yard;
  const hl = size.lengthM / 2;
  const hw = size.widthM / 2;
  const top = levels.yardTopY;
  const laneM = Math.min(rules.equipmentLaneM, size.widthM);
  const band = Math.min(y.useBandM, size.lengthM / 4, size.widthM / 4);
  const marks = yardMarks(size, rules);
  const build = (near: boolean) => {
    const parts: THREE.BufferGeometry[] = [];
    parts.push(
      new Surface(C.paving)
        .box([-hl, top - levels.yardSlabM, -hw], [hl, top, hw], ['ny'])
        .geometry(),
    );
    parts.push(paint(-hl, hl, hw - laneM, hw, top + PAINT_LIFT_M, C.lane));
    if (near) {
      for (const m of marks) {
        const w = (m.kind === 'lane' ? y.laneLineWidthM : y.markWidthM) / 2;
        const color = m.kind === 'lane' ? C.yellow : C.paint;
        const lift = top + 2 * PAINT_LIFT_M;
        if (m.z0 === m.z1) {
          parts.push(paint(m.x0, m.x1, m.z0 - w, m.z0 + w, lift, color));
        } else {
          parts.push(
            paint(m.x0 - w, m.x0 + w, Math.min(m.z0, m.z1), Math.max(m.z0, m.z1), lift, color),
          );
        }
      }
    }
    // The use band round the edge, over the lane and the grid.
    const lift = top + 3 * PAINT_LIFT_M;
    parts.push(paint(-hl, hl, -hw, -hw + band, lift, useColor));
    parts.push(paint(-hl, hl, hw - band, hw, lift, useColor));
    parts.push(paint(-hl, -hl + band, -hw + band, hw - band, lift, useColor));
    parts.push(paint(hl - band, hl, -hw + band, hw - band, lift, useColor));
    return merge(parts);
  };
  const details: DetailPlacement[] = [];
  const ix = Math.min(y.lamp.insetM, hl);
  const iz = Math.min(y.lamp.insetM, hw);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x = sx * (hl - ix);
      const z = sz * (hw - iz);
      // Its head turned toward the block's middle.
      details.push({ kind: 'lamp', x, y: top, z, yaw: Math.atan2(-x, -z), scaleY: 1 });
    }
  }
  return { lod0: build(true), lod1: build(false), details };
}
