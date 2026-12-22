// Models: the quay and the trestle (GDD 4.2, 4.3, and 7.1.4, Task 38), as
// large as the player drew them. Sizes of the details from
// structure-models.json, heights from structureLevels.ts.
//
// Built in the structure's own frame: x along its length (its center at
// 0), z across, y the world height. The layer turns it by the shape's
// rotation (so the game's "left" of the shape is -z here) and moves it
// to the shape's center.
//
// Quay (a solid concrete block from the sea floor up):
// - LOD0: the grey deck, a raised coping beam along the front edge with a
//   faded yellow line behind it, joints across the deck, the front wall
//   with its dark wet band above the sea, the other walls; fenders hang
//   on the front wall and bollards stand on the coping, evenly spaced
//   (details, instanced);
// - LOD1: the block, the coping, and the yellow line.
// The front is the side ships berth at (shared/berth.ts quayFront): the
// layer says which side it is.
//
// Trestle (a deck on rows of piles):
// - LOD0: the deck, kerbs along both edges with a faded yellow line
//   inside them, a cap beam under the deck on each row of piles; round
//   piles from the caps down to the sea floor (details, instanced);
// - LOD1: the deck, the kerbs, and the caps.
import * as THREE from 'three';
import type { StructureModelsData } from '../../shared/types';
import { STRUCTURE_MODEL as C } from '../palette';
import { merge, Surface, type BoxFace, type Vec3 } from './build';
import { between, spread, type DetailPlacement, type StructureModel } from './structureDetails';
import type { StructureLevels } from './structureLevels';

/** A box of one color without some faces. */
const box = (min: Vec3, max: Vec3, color: number, skip: readonly BoxFace[] = []) =>
  new Surface(color).box(min, max, skip).geometry();

/** A flat painted rectangle at height y (x0..x1 along, z0..z1 across). */
export function paint(
  x0: number,
  x1: number,
  z0: number,
  z1: number,
  y: number,
  color: number,
): THREE.BufferGeometry {
  return new Surface(color)
    .quad([x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1], [0, 1, 0])
    .geometry();
}

/** Paint lies this far above the surface it is on (no flicker with it). */
export const PAINT_LIFT_M = 0.03;

/**
 * A quay of lengthM x widthM, its front (where ships berth) on the +z side
 * (front = 1) or the -z side (front = -1).
 */
export function buildQuayModel(
  size: { lengthM: number; widthM: number },
  front: 1 | -1,
  spec: StructureModelsData,
  levels: StructureLevels,
): StructureModel {
  const q = spec.quay;
  const hl = size.lengthM / 2;
  const hw = size.widthM / 2;
  const top = levels.quayTopY;
  const bottom = levels.underwaterY;
  const cw = Math.min(q.coping.widthM, size.widthM / 4);
  const copingTop = top + q.coping.heightM;
  // Across, measured in from the front: z of a point `d` meters from the front edge.
  const zIn = (d: number) => front * (hw - d);
  const span = (d0: number, d1: number): [number, number] => {
    const a = zIn(d0);
    const b = zIn(d1);
    return [Math.min(a, b), Math.max(a, b)];
  };
  const frontFace: BoxFace = front > 0 ? 'pz' : 'nz';
  const build = (near: boolean) => {
    const parts: THREE.BufferGeometry[] = [];
    // The block without its front face; the front wall is drawn in two bands.
    const [bz0, bz1] = span(cw, size.widthM);
    parts.push(box([-hl, bottom, -hw], [hl, top, hw], C.wall, ['ny', 'py', frontFace]));
    parts.push(paint(-hl, hl, bz0, bz1, top, C.concrete));
    const [cz0, cz1] = span(0, cw);
    parts.push(box([-hl, top, cz0], [hl, copingTop, cz1], C.concreteLight, ['ny']));
    const water = near ? Math.min(q.waterBandM, top) : 0;
    const face = new Surface(C.wall);
    const wet = new Surface(C.wet);
    const z = front * hw;
    const out: Vec3 = [0, 0, front];
    face.quad([-hl, water, z], [hl, water, z], [hl, top, z], [-hl, top, z], out);
    wet.quad([-hl, bottom, z], [hl, bottom, z], [hl, water, z], [-hl, water, z], out);
    parts.push(face.geometry(), wet.geometry());
    // The faded yellow line just behind the coping.
    const [lz0, lz1] = span(q.edgeLine.insetM, q.edgeLine.insetM + q.edgeLine.widthM);
    parts.push(paint(-hl, hl, lz0, lz1, top + PAINT_LIFT_M, C.yellow));
    if (near) {
      // Joints across the deck, one every fender spacing (a pour of concrete).
      const [jz0, jz1] = span(cw, size.widthM);
      for (const x of spread(size.lengthM, q.fender.spacingM * 2)) {
        parts.push(paint(x - 0.05, x + 0.05, jz0, jz1, top + PAINT_LIFT_M / 2, C.wall));
      }
    }
    return merge(parts);
  };
  const details: DetailPlacement[] = [];
  const yaw = front > 0 ? 0 : Math.PI;
  const margin = q.fender.widthM;
  for (const x of spread(size.lengthM - 2 * margin, q.fender.spacingM)) {
    details.push({
      kind: 'fender',
      x,
      y: top - q.fender.belowTopM,
      z: front * hw,
      yaw,
      scaleY: 1,
    });
  }
  const onCoping = q.bollard.insetM < cw;
  for (const x of spread(size.lengthM - 2 * margin, q.bollard.spacingM)) {
    details.push({
      kind: 'bollard',
      x,
      y: onCoping ? copingTop : top,
      z: zIn(q.bollard.insetM),
      yaw,
      scaleY: 1,
    });
  }
  return { lod0: build(true), lod1: build(false), details };
}

/** A trestle of lengthM x widthM on rows of piles. */
export function buildTrestleModel(
  size: { lengthM: number; widthM: number },
  spec: StructureModelsData,
  levels: StructureLevels,
): StructureModel {
  const t = spec.trestle;
  const hl = size.lengthM / 2;
  const hw = size.widthM / 2;
  const top = levels.trestleTopY;
  const deckBottom = top - levels.trestleDeckM;
  const capBottom = deckBottom - t.cap.depthM;
  const kw = Math.min(t.kerb.widthM, size.widthM / 6);
  const bents = between(-hl + t.pileInsetM, hl - t.pileInsetM, t.bentSpacingM);
  const across = between(-hw + t.pileInsetM, hw - t.pileInsetM, t.pileGapM);
  const build = (near: boolean) => {
    const parts: THREE.BufferGeometry[] = [];
    parts.push(box([-hl, deckBottom, -hw + kw], [hl, top, hw - kw], C.concrete));
    for (const s of [-1, 1]) {
      const z0 = s > 0 ? hw - kw : -hw;
      parts.push(box([-hl, deckBottom, z0], [hl, top + t.kerb.heightM, z0 + kw], C.concreteLight));
      const zl = s * (hw - kw - t.edgeLine.insetM);
      const zw = s * t.edgeLine.widthM;
      parts.push(
        paint(-hl, hl, Math.min(zl, zl - zw), Math.max(zl, zl - zw), top + PAINT_LIFT_M, C.yellow),
      );
    }
    // A cap beam on each row of piles (both LODs: the piles hang from it).
    const cz = hw - t.pileInsetM + t.pileDiameterM / 2 + 0.3;
    for (const x of bents) {
      parts.push(
        box(
          [x - t.cap.widthM / 2, capBottom, -cz],
          [x + t.cap.widthM / 2, deckBottom, cz],
          near ? C.concreteLight : C.concrete,
          ['py'],
        ),
      );
    }
    return merge(parts);
  };
  const details: DetailPlacement[] = [];
  const pileTop = capBottom;
  const length = Math.max(0.1, pileTop - levels.underwaterY);
  for (const x of bents) {
    for (const z of across)
      details.push({ kind: 'pile', x, y: pileTop, z, yaw: 0, scaleY: length });
  }
  return { lod0: build(true), lod1: build(false), details };
}
