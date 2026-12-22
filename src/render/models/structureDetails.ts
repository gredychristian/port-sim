// Models: the small details of the built structures (GDD 7.1.4, Task 38),
// repeated many times along them and drawn with instancing
// (layers/structureDetails.ts): quay fenders and bollards, the yard's
// lamp masts, and the trestle's piles. Sizes from structure-models.json.
//
// Each is built in its own frame, y up, with +z pointing out (a fender
// sticks out of the quay wall toward the sea along +z):
// - fender: its top middle on the wall face; it hangs down to -heightM and
//   sticks out to depthM. A rubber cone and a steel front panel (LOD0);
//   one rubber block (LOD1);
// - bollard: its foot on the deck. A base plate, a post, and a wider head
//   (LOD0); one box (LOD1);
// - lamp: its foot on the ground. A concrete foot, a tapered mast, and a
//   head with three floodlights (LOD0); a thin mast and the head (LOD1);
// - pile: its top at 0, down to -1 (the instance is scaled to the pile's
//   length). A round pile (LOD0), a square one (LOD1).
// A structure model lists where its details go (DetailPlacement), in its
// own frame; the layer turns them into instance matrices.
import * as THREE from 'three';
import type { StructureModelsData } from '../../shared/types';
import { STRUCTURE_MODEL as C } from '../palette';
import { colorBox as box, merge, painted, type ModelLods } from './build';

export type DetailKind = 'fender' | 'bollard' | 'lamp' | 'pile';

export const DETAIL_KINDS: readonly DetailKind[] = ['fender', 'bollard', 'lamp', 'pile'];

/** Where one detail goes, in its structure's frame: position, turn about y, height scale. */
export interface DetailPlacement {
  kind: DetailKind;
  x: number;
  y: number;
  z: number;
  yaw: number; // the detail's +z after the turn: (sin yaw, cos yaw) in the structure's x, z
  scaleY: number;
}

/** A detailed structure: what never repeats (two LODs) and its repeated details. */
export interface StructureModel extends ModelLods {
  details: DetailPlacement[];
}

/** A cylinder along y from y0 to y1 (radii at each end), at x, z. */
function cylinder(
  r0: number,
  r1: number,
  y0: number,
  y1: number,
  x: number,
  z: number,
  segments: number,
  color: number,
  open = false,
): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r1, r0, y1 - y0, segments, 1, open);
  g.translate(x, (y0 + y1) / 2, z);
  return painted(g, color);
}

function fender(s: StructureModelsData['quay']['fender'], near: boolean): THREE.BufferGeometry {
  const hw = s.widthM / 2;
  const h = s.heightM;
  if (!near) return merge([box([-hw, -h, 0], [hw, 0, s.depthM], C.rubber)]);
  const panelM = Math.min(0.25, s.depthM * 0.3);
  // A rubber cone from the wall out to the panel, its axis out of the wall (+z).
  const cone = new THREE.CylinderGeometry(h * 0.3, h * 0.42, s.depthM - panelM, 10, 1, true);
  cone.rotateX(Math.PI / 2);
  cone.translate(0, -h / 2, (s.depthM - panelM) / 2);
  return merge([
    painted(cone, C.rubber),
    // The steel panel, and the rubber pads on its face.
    box([-hw, -h, s.depthM - panelM], [hw, 0, s.depthM - 0.05], C.steel),
    box([-hw + 0.1, -h + 0.1, s.depthM - 0.05], [hw - 0.1, -0.1, s.depthM], C.rubber),
    // The wall plate it is bolted to.
    box([-h * 0.45, -h * 0.95, 0], [h * 0.45, -h * 0.05, 0.08], C.steel),
  ]);
}

function bollard(s: StructureModelsData['quay']['bollard'], near: boolean): THREE.BufferGeometry {
  const r = s.diameterM / 2;
  if (!near) return merge([box([-r, 0, -r], [r, s.heightM, r], C.steel)]);
  const p = s.plateM / 2;
  return merge([
    box([-p, 0, -p], [p, s.plateHeightM, p], C.steel),
    cylinder(r, r * 0.85, s.plateHeightM, s.heightM - 0.15, 0, 0, 8, C.steel),
    // The head leans out a little toward the water: the rope cannot slip off.
    cylinder(s.headM / 2, s.headM / 2, s.heightM - 0.15, s.heightM, 0, r * 0.3, 8, C.steel),
  ]);
}

function lamp(s: StructureModelsData['yard']['lamp'], near: boolean): THREE.BufferGeometry {
  const f = s.footM / 2;
  const top = s.heightM - s.headHeightM;
  const hw = s.headWidthM / 2;
  const hd = s.headDepthM / 2;
  const parts = [
    box([-f, 0, -f], [f, s.footHeightM, f], C.concreteLight),
    cylinder(s.poleBaseM / 2, s.poleTopM / 2, s.footHeightM, top, 0, 0, near ? 8 : 4, C.pole),
    box([-hw, top, -hd], [hw, s.heightM, hd], C.lampHead),
  ];
  if (near) {
    // Three floodlights under the head, facing down and out (+z).
    for (const x of [-hw * 0.66, 0, hw * 0.66]) {
      parts.push(box([x - 0.4, top - 0.35, -0.1], [x + 0.4, top, hd + 0.1], C.lampGlass));
    }
    // A platform and its rail round the mast under the head.
    parts.push(box([-hw * 0.6, top - 1.2, -hd], [hw * 0.6, top - 1.05, hd], C.lampHead));
  }
  return merge(parts);
}

function pile(diameterM: number, near: boolean): THREE.BufferGeometry {
  const r = diameterM / 2;
  return merge([cylinder(r, r, -1, 0, 0, 0, near ? 10 : 4, C.pile, true)]);
}

/** The detail models, from structure-models.json. */
export function buildDetailModels(spec: StructureModelsData): Record<DetailKind, ModelLods> {
  const lods = (make: (near: boolean) => THREE.BufferGeometry): ModelLods => ({
    lod0: make(true),
    lod1: make(false),
  });
  return {
    fender: lods((near) => fender(spec.quay.fender, near)),
    bollard: lods((near) => bollard(spec.quay.bollard, near)),
    lamp: lods((near) => lamp(spec.yard.lamp, near)),
    pile: lods((near) => pile(spec.trestle.pileDiameterM, near)),
  };
}

/** How high a detail reaches above (and below) its origin: for the layer's LOD boxes. */
export function detailReach(spec: StructureModelsData, kind: DetailKind): number {
  switch (kind) {
    case 'fender':
      return spec.quay.fender.heightM;
    case 'bollard':
      return spec.quay.bollard.heightM;
    case 'lamp':
      return spec.yard.lamp.heightM;
    case 'pile':
      return 1;
  }
}

/** Positions evenly spread along a length, spacing at most `spacing`, half a step from both ends. */
export function spread(lengthM: number, spacing: number): number[] {
  if (lengthM <= 0 || spacing <= 0) return [];
  const n = Math.max(1, Math.round(lengthM / spacing));
  const step = lengthM / n;
  return Array.from({ length: n }, (_, i) => -lengthM / 2 + step * (i + 0.5));
}

/** Positions from a to b, both ends included, at most `gap` apart (at least two). */
export function between(a: number, b: number, gap: number): number[] {
  const n = Math.max(1, Math.ceil(Math.abs(b - a) / gap));
  return Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
}
