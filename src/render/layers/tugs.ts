// Draws the detailed tugboats (models/tugboat.ts) for the movers layer,
// with instancing: one InstancedMesh per LOD, filled again every frame.
// Each tugboat picks its LOD by its distance to the camera (always LOD1 in
// the design view). The model's keel is its y = 0, so it is drawn draftM
// down: the waterline on the sea surface (y = 0).
//
// Where a tugboat is comes from the sim (systems/tugs.ts): ahead of the
// ship's bow while towing it, against its seaward side while pushing it
// onto the quay, so the tugboat is seen with the ship as it berths.
import * as THREE from 'three';
import { chooseLod, type Lod } from '../lod';
import { modelMaterial } from '../models/build';
import { buildTugboatModel, tugHeightM, type TugItem } from '../models/tugboat';

export interface TugDrawer {
  /** The tugboat model to draw (the catalog's tug item with a tugModel), or none. */
  setModel(item: TugItem | null): void;
  /** True if a model is set: the tugboats are drawn here. */
  has(): boolean;
  /** Starts a frame. camPos null: keep each tugboat's LOD. */
  begin(camPos: THREE.Vector3 | null, designView: boolean): void;
  add(id: number, x: number, z: number, heading: number): void;
  end(): void;
  pick(raycaster: THREE.Raycaster): { id: number; distance: number } | null;
  /** The LOD tugboat id was drawn in this frame (tests). */
  lodOf(id: number): Lod | undefined;
}

/** One LOD's instances, growing when full. */
class Batch {
  mesh: THREE.InstancedMesh;
  ids: number[] = [];

  constructor(
    private parent: THREE.Object3D,
    private geometry: THREE.BufferGeometry,
    private material: THREE.Material,
  ) {
    this.mesh = this.make(8);
  }

  private make(capacity: number): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(this.geometry, this.material, capacity);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.count = 0;
    mesh.frustumCulled = false; // they move every frame
    this.parent.add(mesh);
    return mesh;
  }

  add(id: number, matrix: THREE.Matrix4): void {
    const i = this.ids.length;
    if (i >= this.mesh.instanceMatrix.count) {
      const old = this.mesh;
      this.mesh = this.make(i * 2);
      (this.mesh.instanceMatrix.array as Float32Array).set(old.instanceMatrix.array);
      this.parent.remove(old);
      old.dispose();
    }
    this.ids.push(id);
    this.mesh.setMatrixAt(i, matrix);
  }

  end(): void {
    this.mesh.count = this.ids.length;
    this.mesh.boundingSphere = null;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.parent.remove(this.mesh);
    this.mesh.dispose();
    this.geometry.dispose();
  }
}

export function createTugDrawer(parent: THREE.Object3D): TugDrawer {
  const material = modelMaterial();
  let model: { item: TugItem; lods: [Batch, Batch]; reach: number } | null = null;
  const lods = new Map<number, { lod: Lod; seen: number }>();
  let frameNo = 0;
  let camPos: THREE.Vector3 | null = null;
  let designView = false;

  const matrix = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const rot = new THREE.Quaternion();
  const one = new THREE.Vector3(1, 1, 1);
  const up = new THREE.Vector3(0, 1, 0);

  return {
    setModel(item) {
      if (model) for (const b of model.lods) b.dispose();
      lods.clear();
      if (!item) {
        model = null;
        return;
      }
      const g = buildTugboatModel(item);
      model = {
        item,
        lods: [new Batch(parent, g.lod0, material), new Batch(parent, g.lod1, material)],
        reach: Math.max(item.footprint.lengthM, tugHeightM(item)) / 2,
      };
    },

    has() {
      return model !== null;
    },

    begin(cam, design) {
      frameNo++;
      camPos = cam;
      designView = design;
      if (model) for (const b of model.lods) b.ids.length = 0;
    },

    add(id, x, z, heading) {
      if (!model) return;
      const s = lods.get(id) ?? { lod: 1 as Lod, seen: frameNo };
      s.seen = frameNo;
      if (designView) s.lod = 1;
      else if (camPos) {
        const d = Math.hypot(camPos.x - x, camPos.y, camPos.z - z);
        s.lod = chooseLod(Math.max(0, d - model.reach), s.lod);
      }
      lods.set(id, s);
      rot.setFromAxisAngle(up, heading);
      matrix.compose(pos.set(x, -model.item.tugModel.draftM, z), rot, one);
      model.lods[s.lod].add(id, matrix);
    },

    end() {
      if (model) for (const b of model.lods) b.end();
      for (const [id, s] of lods) if (s.seen !== frameNo) lods.delete(id);
    },

    pick(raycaster) {
      if (!model) return null;
      let best: { id: number; distance: number } | null = null;
      for (const b of model.lods) {
        if (b.mesh.count === 0) continue;
        b.mesh.computeBoundingSphere();
        const hit = raycaster.intersectObject(b.mesh, false)[0];
        const id = hit?.instanceId === undefined ? undefined : b.ids[hit.instanceId];
        if (hit && id !== undefined && (!best || hit.distance < best.distance)) {
          best = { id, distance: hit.distance };
        }
      }
      return best;
    },

    lodOf(id) {
      const s = lods.get(id);
      return s && s.seen === frameNo ? s.lod : undefined;
    },
  };
}
