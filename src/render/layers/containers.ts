// Render layer: containers as boxes in one InstancedMesh per size.
//
// An InstancedMesh draws thousands of copies of one box in a single draw
// call; each copy only has its own matrix (position, rotation, height) and
// color. All containers arrive once from getFullState() (reset), after
// that only the changes from each snapshot (applyChanges).
import * as THREE from 'three';
import type { ContainerChange, FullState } from '../../shared/protocol';
import {
  CONTAINER_HEIGHT_M,
  CONTAINER_LENGTH_M,
  CONTAINER_WIDTH_M,
  HIGH_CUBE_HEIGHT_M,
  yardSlotCenter,
} from '../../shared/geometry';
import type {
  Container,
  ContainerLoc,
  ContainerSize,
  YardBlock,
  YardSlotSize,
} from '../../shared/types';
import { LAND_HEIGHT_M } from './terrain';

const FALLBACK_COLOR = new THREE.Color(0x888888);
const SIZES: ContainerSize[] = [20, 40];

/** One InstancedMesh for one container size, plus which container uses which instance. */
class InstancePool {
  mesh: THREE.InstancedMesh;
  private ids: number[] = []; // instance index -> container id
  private index = new Map<number, number>(); // container id -> instance index

  constructor(
    private parent: THREE.Object3D,
    private geometry: THREE.BufferGeometry,
    private material: THREE.Material,
    capacity: number,
  ) {
    this.mesh = this.makeMesh(capacity);
  }

  private makeMesh(capacity: number): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(this.geometry, this.material, capacity);
    mesh.count = 0;
    // The bounding sphere is not updated when instances move, so culling
    // could hide visible containers. The whole yard is one draw call anyway.
    mesh.frustumCulled = false;
    mesh.setColorAt(0, FALLBACK_COLOR); // creates the instanceColor buffer
    this.parent.add(mesh);
    return mesh;
  }

  /** Sets (or adds) the instance for this container. */
  set(id: number, matrix: THREE.Matrix4, color: THREE.Color): void {
    let i = this.index.get(id);
    if (i === undefined) {
      if (this.ids.length >= this.mesh.instanceMatrix.count) this.grow();
      i = this.ids.length;
      this.ids.push(id);
      this.index.set(id, i);
      this.mesh.count = this.ids.length;
    }
    this.mesh.setMatrixAt(i, matrix);
    this.mesh.setColorAt(i, color);
    this.markDirty();
  }

  /** Removes the instance: the last instance moves into its place. */
  remove(id: number): void {
    const i = this.index.get(id);
    if (i === undefined) return;
    const lastIndex = this.ids.length - 1;
    const lastId = this.ids[lastIndex];
    if (lastId !== undefined && i !== lastIndex) {
      const m = new THREE.Matrix4();
      const c = new THREE.Color();
      this.mesh.getMatrixAt(lastIndex, m);
      this.mesh.getColorAt(lastIndex, c);
      this.mesh.setMatrixAt(i, m);
      this.mesh.setColorAt(i, c);
      this.ids[i] = lastId;
      this.index.set(lastId, i);
    }
    this.ids.pop();
    this.index.delete(id);
    this.mesh.count = this.ids.length;
    this.markDirty();
  }

  clear(): void {
    this.ids = [];
    this.index.clear();
    this.mesh.count = 0;
  }

  /** Full: make a mesh twice as big and copy the instances over. */
  private grow(): void {
    const old = this.mesh;
    const next = this.makeMesh(Math.max(1024, old.instanceMatrix.count * 2));
    const m = new THREE.Matrix4();
    const c = new THREE.Color();
    for (let i = 0; i < this.ids.length; i++) {
      old.getMatrixAt(i, m);
      old.getColorAt(i, c);
      next.setMatrixAt(i, m);
      next.setColorAt(i, c);
    }
    next.count = this.ids.length;
    this.parent.remove(old);
    old.dispose();
    this.mesh = next;
  }

  private markDirty(): void {
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}

export interface ContainerLayer {
  object: THREE.Object3D;
  reset(full: FullState): void;
  applyChanges(changes: ContainerChange[]): void;
}

export function createContainerLayer(): ContainerLayer {
  const group = new THREE.Group();
  group.name = 'containers';

  const material = new THREE.MeshLambertMaterial({ color: 0xffffff }); // tinted per instance
  const pools = {} as Record<ContainerSize, InstancePool>;
  for (const size of SIZES) {
    const geo = new THREE.BoxGeometry(
      CONTAINER_LENGTH_M[size],
      CONTAINER_HEIGHT_M,
      CONTAINER_WIDTH_M,
    );
    pools[size] = new InstancePool(group, geo, material, 1024);
  }

  // What the layer knows about the world (from the full state).
  let slot: YardSlotSize = { slotLengthM: 6.1, rowWidthM: 2.5 };
  const blocks = new Map<number, YardBlock>();
  const lineColors = new Map<string, THREE.Color>();
  const containers = new Map<number, Container>();

  // Reused to avoid creating objects per container.
  const matrix = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const rot = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  /** Draws the container where loc says, or hides it if it is not in the yard. */
  function place(c: Container, loc: ContainerLoc): void {
    const pool = pools[c.size];
    const block = loc.at === 'yard' ? blocks.get(loc.blockId) : undefined;
    // Containers on ships, cranes, and trucks are drawn by later tasks.
    if (loc.at !== 'yard' || !block) {
      pool.remove(c.id);
      return;
    }
    const height = c.highCube ? HIGH_CUBE_HEIGHT_M : CONTAINER_HEIGHT_M;
    const p = yardSlotCenter(block, slot, loc.bay, loc.row, c.size);
    pos.set(p.x, LAND_HEIGHT_M + (loc.tier - 1) * CONTAINER_HEIGHT_M + height / 2, p.z);
    rot.setFromAxisAngle(up, block.rotation);
    scale.set(1, height / CONTAINER_HEIGHT_M, 1);
    matrix.compose(pos, rot, scale);
    pool.set(c.id, matrix, lineColors.get(c.lineId) ?? FALLBACK_COLOR);
  }

  return {
    object: group,

    reset(full) {
      slot = full.yardSlot;
      blocks.clear();
      for (const b of full.yardBlocks) blocks.set(b.id, b);
      lineColors.clear();
      for (const l of full.shippingLines) lineColors.set(l.id, new THREE.Color(l.color));
      containers.clear();
      for (const pool of Object.values(pools)) pool.clear();
      for (const c of full.containers) {
        containers.set(c.id, c);
        place(c, c.loc);
      }
    },

    applyChanges(changes) {
      for (const ch of changes) {
        if (ch.type === 'add') {
          containers.set(ch.container.id, ch.container);
          place(ch.container, ch.container.loc);
        } else if (ch.type === 'move') {
          const c = containers.get(ch.id);
          if (!c) continue; // not known yet: the full state will bring it
          c.loc = ch.loc;
          place(c, ch.loc);
        } else {
          const c = containers.get(ch.id);
          if (!c) continue;
          containers.delete(ch.id);
          pools[c.size].remove(ch.id);
        }
      }
    },
  };
}
