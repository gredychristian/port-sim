// Render layer: built structures (GDD 4.2). For now only the test box of
// the design mode (Task 10); quays, trestles, yard blocks, roads, and gates
// are added with their build tools.
//
// 3D view: plain concrete shapes. Design view (masterplan): the same
// shapes seen from above with a dark outline; structures the plan will
// demolish are red, the selected one has an orange outline.
// There are few structures, so each is its own mesh, rebuilt on change.
import * as THREE from 'three';
import { shapePolygon } from '../../shared/plan';
import type { Structure } from '../../shared/types';
import { LAND_HEIGHT_M } from './terrain';

const TEST_BOX_HEIGHT_M = 3;
const CONCRETE_COLOR = 0xc9c6bf;
const DEMOLISH_COLOR = 0xe8a39d; // red tint: will be demolished by the plan
const OUTLINE_COLOR = 0x2b3035;
const DEMOLISH_OUTLINE_COLOR = 0xc0392b;
const SELECTED_OUTLINE_COLOR = 0xe08a00;

export interface StructureLayer {
  object: THREE.Group;
  /** Replaces all structures (from getFullState or a snapshot). */
  setStructures(list: readonly Structure[]): void;
  /** Masterplan look (outlines, plan marks) on or off. */
  setDesignMode(on: boolean): void;
  /** Plan marks in the design view: structures to demolish, and the selected one. */
  setMarks(demolishIds: ReadonlySet<number>, selectedId: number | null): void;
  dispose(): void;
}

interface Drawn {
  id: number;
  mesh: THREE.Mesh;
  outline: THREE.LineLoop;
}

export function createStructureLayer(): StructureLayer {
  const group = new THREE.Group();
  group.name = 'structures';

  const concrete = new THREE.MeshLambertMaterial({ color: CONCRETE_COLOR });
  const demolishMat = new THREE.MeshLambertMaterial({ color: DEMOLISH_COLOR });
  const outlineMat = new THREE.LineBasicMaterial({ color: OUTLINE_COLOR });
  const demolishOutlineMat = new THREE.LineBasicMaterial({ color: DEMOLISH_OUTLINE_COLOR });
  const selectedOutlineMat = new THREE.LineBasicMaterial({ color: SELECTED_OUTLINE_COLOR });

  let drawn: Drawn[] = [];
  let designMode = false;
  let demolish: ReadonlySet<number> = new Set();
  let selected: number | null = null;

  const clear = () => {
    for (const d of drawn) {
      group.remove(d.mesh, d.outline);
      d.mesh.geometry.dispose();
      d.outline.geometry.dispose();
    }
    drawn = [];
  };

  const applyLook = () => {
    for (const d of drawn) {
      const marked = designMode && demolish.has(d.id);
      d.mesh.material = marked ? demolishMat : concrete;
      d.outline.visible = designMode;
      d.outline.material =
        d.id === selected ? selectedOutlineMat : marked ? demolishOutlineMat : outlineMat;
    }
  };

  return {
    object: group,
    setStructures(list) {
      clear();
      for (const s of list) {
        const mesh = new THREE.Mesh(structureGeometry(s), concrete);
        mesh.name = `structure-${s.id}`;
        const outline = outlineLoop(s, LAND_HEIGHT_M + TEST_BOX_HEIGHT_M + 0.05);
        group.add(mesh, outline);
        drawn.push({ id: s.id, mesh, outline });
      }
      applyLook();
    },
    setDesignMode(on) {
      designMode = on;
      applyLook();
    },
    setMarks(ids, id) {
      demolish = ids;
      selected = id;
      applyLook();
    },
    dispose() {
      clear();
      concrete.dispose();
      demolishMat.dispose();
      outlineMat.dispose();
      demolishOutlineMat.dispose();
      selectedOutlineMat.dispose();
    },
  };
}

/** The 3D shape of a structure, in world position. */
function structureGeometry(s: Structure): THREE.BufferGeometry {
  switch (s.type) {
    case 'testBox': {
      const geo = new THREE.BoxGeometry(s.lengthM, TEST_BOX_HEIGHT_M, s.widthM);
      // rotation.y turns +x toward -z (north): counter-clockwise from above,
      // the same as the game's angles.
      geo.rotateY(s.rotation);
      geo.translate(s.center.x, LAND_HEIGHT_M + TEST_BOX_HEIGHT_M / 2, s.center.z);
      return geo;
    }
  }
}

/** Outline of a structure's footprint at height y. */
function outlineLoop(s: Structure, y: number): THREE.LineLoop {
  const pts = shapePolygon(s).flatMap((p) => [p.x, y, p.z]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const loop = new THREE.LineLoop(geo);
  loop.visible = false;
  return loop;
}
