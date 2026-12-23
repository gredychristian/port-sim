// Model: a yard block (GDD 4.3 and 7.1.10, Task 38), as large as the
// player drew it. Sizes of the details from structure-models.json, the
// slot grid from shared/yard.ts (the same one the sim stacks on), heights
// from structureLevels.ts.
//
// Built in the block's own frame: x along its length (its center at 0), z
// across, y the world height; the game's "left" of the block is -z here,
// so the truck lane (the right side, drawn first) is on +z.
// - LOD0 and LOD1: the paved slab, the darker truck lane, and the marks
//   (yardMarkings.ts: plus marks at the slot corners, the RTG wheel tracks,
//   the one-way arrows, IMP or EXP after the block's use; an old yard its
//   15 m drive lane with its yellow line). The marks are in both LODs: thin
//   lines only near were why the old slot grid could not be seen in game;
// - details: a lamp mast at each corner (instanced).
import type * as THREE from 'three';
import type {
  RtgModelSpec,
  StructureModelsData,
  YardBlockShape,
  YardRules,
} from '../../shared/types';
import { isLegacyYard, yardLayout } from '../../shared/yard';
import { STRUCTURE_MODEL as C, YARD_MARK } from '../palette';
import { merge, Surface } from './build';
import { PAINT_LIFT_M, paint } from './quay';
import type { DetailPlacement, StructureModel } from './structureDetails';
import type { StructureLevels } from './structureLevels';
import { markGeometry, yardMarkings } from './yardMarkings';

/**
 * A yard block of lengthM x widthM. `rtg`: an RTG's size for its wheel
 * tracks (null: none); `dir`: the way its trucks drive along the truck
 * lane (1 along +x).
 */
export function buildYardBlockModel(
  shape: Pick<YardBlockShape, 'lengthM' | 'widthM' | 'legacyLane' | 'noEndBuffer' | 'use'>,
  rules: YardRules,
  spec: StructureModelsData,
  levels: StructureLevels,
  rtg: Pick<RtgModelSpec, 'legClearM' | 'leg'> | null,
  dir: 1 | -1,
): StructureModel {
  const y = spec.yard;
  const hl = shape.lengthM / 2;
  const hw = shape.widthM / 2;
  const top = levels.yardTopY;
  const marks = yardMarkings(shape, rules, y, rtg, dir);
  const rowsZ = yardLayout({ ...shape, center: { x: 0, z: 0 }, rotation: 0 }, rules).origin.z;
  const build = () => {
    const parts: THREE.BufferGeometry[] = [];
    parts.push(
      new Surface(C.paving)
        .box([-hl, top - levels.yardSlabM, -hw], [hl, top, hw], ['ny'])
        .geometry(),
    );
    const lift = top + PAINT_LIFT_M;
    if (isLegacyYard(shape)) {
      parts.push(markGeometry(marks.lane, lift, C.lane));
      parts.push(markGeometry(marks.laneLine, lift + PAINT_LIFT_M, C.yellow));
    } else {
      parts.push(paint(-hl, hl, rowsZ, Math.min(hw, rowsZ + rules.truckLaneM), lift, C.lane));
    }
    const on = lift + PAINT_LIFT_M;
    parts.push(markGeometry(marks.plus, on, YARD_MARK.plus));
    if (marks.wheelTrack.length > 0) {
      parts.push(markGeometry(marks.wheelTrack, on, YARD_MARK.wheelTrack));
    }
    if (marks.buffer.length > 0) parts.push(markGeometry(marks.buffer, on, YARD_MARK.buffer));
    if (marks.arrow.length > 0) parts.push(markGeometry(marks.arrow, on, YARD_MARK.arrow));
    const letters = shape.use === 'export' ? marks.exp : marks.imp;
    if (letters.length > 0) parts.push(markGeometry(letters, on, YARD_MARK.letter));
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
  return { lod0: build(), lod1: build(), details };
}
