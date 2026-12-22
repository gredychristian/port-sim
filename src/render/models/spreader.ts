// A container spreader for the yard machines (models/rtg.ts,
// models/reachStacker.ts): a middle frame with its headblock (or rotator)
// on top, and two end beams with the twistlocks that telescope to the
// length of a 20 ft or a 40 ft container. Its bottom middle is the
// origin; its length runs along x. Sizes from equipment.json (the
// machine's model spec), colors from palette.ts.
import * as THREE from 'three';
import { CONTAINER_LENGTH_M, CONTAINER_WIDTH_M } from '../../shared/geometry';
import type { ContainerSize } from '../../shared/types';
import { colorBox, lodPair, merge } from './build';

export interface SpreaderLook {
  heightM: number; // the frame
  headblockM: number; // the headblock or rotator above it
  color: number;
  headColor: number;
}

/** The middle frame and the headblock; its bottom at y = 0. */
function middle(look: SpreaderLook, near: boolean): THREE.BufferGeometry {
  const h = look.heightM;
  const parts = [colorBox([-3, 0, -1.1], [3, h, 1.1], look.color)];
  if (look.headblockM > 0) {
    parts.push(colorBox([-0.8, h, -0.6], [0.8, h + look.headblockM, 0.6], look.headColor));
  }
  if (near) parts.push(colorBox([-1.2, h, -0.9], [1.2, h + 0.2, 0.9], look.headColor));
  return merge(parts);
}

/** One end beam at x = 0, its arm reaching inward along -x, as wide as a container. */
function end(look: SpreaderLook): THREE.BufferGeometry {
  const h = look.heightM;
  const w = CONTAINER_WIDTH_M / 2;
  return merge([
    colorBox([-0.5, 0, -w], [0, h, w], look.color),
    colorBox([-3.6, h * 0.2, -0.75], [-0.5, h * 0.8, -0.35], look.color),
    colorBox([-3.6, h * 0.2, 0.35], [-0.5, h * 0.8, 0.75], look.color),
  ]);
}

/**
 * The spreader part, named 'spreader', with an 'lod0' (the middle and two
 * telescoping ends) and an 'lod1' (one box as long as the load).
 */
export function buildSpreader(look: SpreaderLook, material: THREE.Material): THREE.Group {
  const mesh = (g: THREE.BufferGeometry) => new THREE.Mesh(g, material);
  const near = new THREE.Group();
  near.add(mesh(middle(look, true)));
  const endGeometry = end(look);
  for (const sign of [-1, 1]) {
    const e = mesh(endGeometry);
    e.name = 'spreaderEnd';
    e.userData.sign = sign;
    e.scale.x = sign; // the arm reaches inward from both ends
    near.add(e);
  }
  const far = new THREE.Group();
  const frame = mesh(
    merge([
      colorBox(
        [-0.5, 0, -CONTAINER_WIDTH_M / 2],
        [0.5, look.heightM, CONTAINER_WIDTH_M / 2],
        look.color,
      ),
    ]),
  );
  frame.name = 'spreaderFrame';
  far.add(frame, mesh(middle(look, false)));
  const spreader = lodPair('spreader', near, far);
  setSpreaderSize(spreader, 40);
  return spreader;
}

/** Telescopes a spreader (from buildSpreader, or a clone) to a container's length. */
export function setSpreaderSize(spreader: THREE.Object3D, size: ContainerSize): void {
  const half = CONTAINER_LENGTH_M[size] / 2;
  spreader.traverse((o) => {
    if (o.name === 'spreaderEnd') o.position.x = (o.userData.sign as number) * half;
    if (o.name === 'spreaderFrame') o.scale.x = 2 * half;
  });
}
