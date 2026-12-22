// Render layer part: the small details of the built structures (Task 38,
// models/structureDetails.ts): quay fenders and bollards, yard lamp
// masts, trestle piles. Drawn by layers/structures.ts in the 3D view only
// (the design view keeps its plain shapes).
//
// There may be thousands (a long trestle has hundreds of piles), so they
// are instanced: one InstancedMesh per kind and map cell (CELL_M square)
// and LOD, the two LODs of a cell sharing one buffer of instance matrices.
// Each frame a cell picks its LOD by its distance to the camera (always
// LOD1 with no camera), so switching costs no upload; cells off screen are
// skipped by frustum culling (each mesh's bounding sphere covers its
// instances). Rebuilt only when the structures change.
import * as THREE from 'three';
import { chooseLod, distanceToBox, type Box3Like, type Lod } from '../lod';
import { modelMaterial, type ModelLods } from '../models/build';
import { DETAIL_KINDS, type DetailKind } from '../models/structureDetails';

/** Side of a map cell, meters. */
const CELL_M = 256;

/** One detail to draw: its kind and its world matrix. */
export interface DetailInstance {
  kind: DetailKind;
  matrix: THREE.Matrix4;
}

export interface StructureDetailDrawer {
  object: THREE.Group;
  /** The detail models (null: none drawn), and how far each reaches up from its origin. */
  setModels(models: Record<DetailKind, ModelLods> | null, reach: Record<DetailKind, number>): void;
  /** Replaces all details. */
  set(list: readonly DetailInstance[]): void;
  /** Once per frame: each cell's LOD by its distance to the camera; hidden in the design view. */
  update(camPos: THREE.Vector3 | null, designView: boolean): void;
  /** Instances drawn of a kind (for tests). */
  count(kind: DetailKind): number;
  dispose(): void;
}

interface Cell {
  kind: DetailKind;
  meshes: [THREE.InstancedMesh, THREE.InstancedMesh]; // LOD0, LOD1
  box: Box3Like;
  lod: Lod;
}

export function createStructureDetailDrawer(): StructureDetailDrawer {
  const group = new THREE.Group();
  group.name = 'structure-details';
  const material = modelMaterial();
  let models: Record<DetailKind, ModelLods> | null = null;
  let reach: Record<DetailKind, number> = { fender: 0, bollard: 0, lamp: 0, pile: 0 };
  let cells: Cell[] = [];
  let last: readonly DetailInstance[] = [];

  const clear = () => {
    for (const c of cells) {
      for (const m of c.meshes) {
        group.remove(m);
        m.dispose();
      }
    }
    cells = [];
  };

  const setLod = (c: Cell, lod: Lod) => {
    c.lod = lod;
    c.meshes[0].visible = lod === 0;
    c.meshes[1].visible = lod === 1;
  };

  const build = (list: readonly DetailInstance[]) => {
    clear();
    if (!models) return;
    const byCell = new Map<string, DetailInstance[]>();
    const p = new THREE.Vector3();
    for (const d of list) {
      p.setFromMatrixPosition(d.matrix);
      const key = `${d.kind}:${Math.floor(p.x / CELL_M)}:${Math.floor(p.z / CELL_M)}`;
      const at = byCell.get(key);
      if (at) at.push(d);
      else byCell.set(key, [d]);
    }
    for (const items of byCell.values()) {
      const kind = items[0]!.kind;
      const lods = models[kind];
      const matrices = new THREE.InstancedBufferAttribute(new Float32Array(items.length * 16), 16);
      const box: Box3Like = {
        minX: Infinity,
        minY: Infinity,
        minZ: Infinity,
        maxX: -Infinity,
        maxY: -Infinity,
        maxZ: -Infinity,
      };
      const r = reach[kind];
      items.forEach((d, i) => {
        d.matrix.toArray(matrices.array as Float32Array, i * 16);
        p.setFromMatrixPosition(d.matrix);
        box.minX = Math.min(box.minX, p.x - r);
        box.maxX = Math.max(box.maxX, p.x + r);
        box.minY = Math.min(box.minY, p.y - r);
        box.maxY = Math.max(box.maxY, p.y + r);
        box.minZ = Math.min(box.minZ, p.z - r);
        box.maxZ = Math.max(box.maxZ, p.z + r);
      });
      const mesh = (geometry: THREE.BufferGeometry) => {
        const m = new THREE.InstancedMesh(geometry, material, items.length);
        m.instanceMatrix = matrices;
        m.computeBoundingSphere();
        m.name = `detail-${kind}`;
        group.add(m);
        return m;
      };
      const cell: Cell = { kind, meshes: [mesh(lods.lod0), mesh(lods.lod1)], box, lod: 1 };
      setLod(cell, 1);
      cells.push(cell);
    }
  };

  return {
    object: group,
    setModels(m, r) {
      disposeModels();
      models = m;
      reach = r;
      build(last);
    },
    set(list) {
      last = list;
      build(list);
    },
    update(camPos, designView) {
      group.visible = !designView;
      if (designView) return;
      for (const c of cells) {
        const lod = camPos
          ? chooseLod(distanceToBox(camPos.x, camPos.y, camPos.z, c.box), c.lod)
          : 1;
        if (lod !== c.lod) setLod(c, lod);
      }
    },
    count(kind) {
      return cells.filter((c) => c.kind === kind).reduce((n, c) => n + c.meshes[0].count, 0);
    },
    dispose() {
      clear();
      disposeModels();
      material.dispose();
    },
  };

  function disposeModels() {
    if (!models) return;
    for (const k of DETAIL_KINDS) {
      models[k].lod0.dispose();
      models[k].lod1.dispose();
    }
    models = null;
  }
}
