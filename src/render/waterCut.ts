// The sea is a flat opaque plane at y = 0, and a ship's holds go far below
// it: without help the sea covers an open hold and the containers in it.
// Each ship with holds draws its waterplane (the hull's outline at the
// waterline) first, into the stencil buffer only (no color, no depth);
// the sea is drawn only where that mark is not. So the sea has a hole
// exactly where the hull is, and the hull keeps the water out as a real
// one does. The renderer needs a stencil buffer (renderer.ts).
import * as THREE from 'three';

/** The stencil value the waterplanes write. */
export const WATER_CUT_REF = 1;
/** Draw order of the waterplanes: before the sea (0) and everything else. */
export const WATER_CUT_ORDER = -1;

/** Material of a waterplane: marks the stencil, nothing else. */
export function waterCutMaterial(): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    colorWrite: false,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    stencilWrite: true,
    stencilRef: WATER_CUT_REF,
    stencilFunc: THREE.AlwaysStencilFunc,
    stencilZPass: THREE.ReplaceStencilOp,
  });
}

/** Makes a sea material skip the pixels the waterplanes marked. */
export function cutBySeaMarks(material: THREE.Material): void {
  material.stencilWrite = true; // turns the stencil test on (three.js)
  material.stencilRef = WATER_CUT_REF;
  material.stencilFunc = THREE.NotEqualStencilFunc;
  material.stencilFail = THREE.KeepStencilOp;
  material.stencilZFail = THREE.KeepStencilOp;
  material.stencilZPass = THREE.KeepStencilOp;
}
