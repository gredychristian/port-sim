// Render layer: containers, with the model of models/container.ts.
//
// All containers arrive once from getFullState() (reset), after that only
// the changes from each snapshot (applyChanges). An InstancedMesh draws
// many copies of one model in one draw call; each copy has its own matrix
// (position, turn, high cube height) and color (the line color).
//
// - In the yard containers stand still. They are kept in cells of
//   CELL_M x CELL_M of the map, one pool per cell and size. A pool has two
//   InstancedMesh, LOD0 and LOD1, that share one set of instance matrices
//   and colors: switching the LOD of a cell only changes which mesh is
//   visible, nothing is uploaded again. Cells near the camera show LOD0
//   (render/lod.ts). Cells outside the view are skipped by the frustum
//   culling (the bounding sphere of their instances).
// - On a truck or held by a crane a container moves. These few are drawn
//   in small meshes filled again every frame, at the spot the mover layer
//   gives (carryMatrix), each in the LOD of its own distance. On a truck's
//   chassis each stands where the sim put it (shared/chassis.ts): a 40 ft
//   or a lone 20 ft in the middle, two 20 ft in their slot (loc.slot) at
//   the ends of the 40 ft slot.
// - On a ship (Task 34) they stand in their slot (bay, row, tier,
//   shared/shipStowage.ts), drawn in pools like the yard's but inside the
//   ship's group (ShipCargoHost.frameOf), so they sail with it without
//   being moved one by one. A ship's pools are filled again when its
//   containers change or a hatch cover comes off or goes back on. Hold
//   containers are drawn only while their cover is off (seen from above);
//   with it on they are left out. A stack is built up from its bottom, a
//   high cube taller than the others. The ship's LOD is theirs too.
//
// The positions in the yard are the sim's slots (GDD 4.3, yardSlotCenter):
// only the model changed, not where a container stands.
// pick() finds the container under the cursor; the selected one is drawn
// in a highlight color (setHighlight).
//
// Shadows (render/shadows.ts): a pool's shadow is always cast by its LOD1
// box (44 triangles, not 794), so the shadow pass stays cheap next to the
// camera where LOD0 shows. While shadows are on (setShadows), a pool in
// LOD0 keeps its LOD1 mesh in the scene for the shadow pass only: in the
// main pass that mesh draws no instances (shadowOnlyWhileLod0).
import * as THREE from 'three';
import { chassisSlotOffsetM } from '../../shared/chassis';
import type { ContainerChange, FullState } from '../../shared/protocol';
import { CONTAINER_HEIGHT_M, containerHeightM, yardSlotCenter } from '../../shared/geometry';
import { bay40Of, isDeckTier, slotXZ, stowBaseY } from '../../shared/shipStowage';
import type { Container, ContainerSize, ContainerSpec, YardBlock } from '../../shared/types';
import { chooseLod, distanceToBox, LOD0_MAX_DISTANCE_M, type Box3Like, type Lod } from '../lod';
import { modelMaterial, type ModelLods } from '../models/build';
import { buildContainerModel } from '../models/container';
import { CONTAINER_FALLBACK, MARK } from '../palette';
import type { ShipCargoHost } from './ships';
import { YARD_TOP_Y } from '../../shared/levels';

const FALLBACK_COLOR = new THREE.Color(CONTAINER_FALLBACK);
const HIGHLIGHT_COLOR = new THREE.Color(MARK.highlight); // selected container
const SIZES: ContainerSize[] = [20, 40];
/** Side of a yard cell: LOD0 only near the camera, and still few draw calls. */
const CELL_M = 64;
/** Height of a cell's box, for its distance to the camera. */
const CELL_HEIGHT_M = 6 * CONTAINER_HEIGHT_M;
const FIRST_CAPACITY = 64;

/**
 * Says where a mover holds a container heightM tall this frame, alongM
 * along its length from the holder's spot (movers.carryMatrix).
 */
export type CarryMatrix = (
  moverId: number,
  out: THREE.Matrix4,
  heightM: number,
  alongM?: number,
) => boolean;

/** Whether the layer's shadows are on; shared by its pools. */
interface ShadowState {
  on: boolean;
}

/**
 * The main pass draws no instances of this mesh while its pool shows LOD0;
 * the shadow pass (which does not run these hooks) draws them all.
 */
function shadowOnlyWhileLod0(mesh: THREE.InstancedMesh, lodOf: () => Lod): void {
  let count = 0;
  mesh.onBeforeRender = () => {
    if (lodOf() !== 0) return;
    count = mesh.count;
    mesh.count = 0;
  };
  mesh.onAfterRender = () => {
    if (lodOf() === 0) mesh.count = count;
  };
}

/** Two InstancedMesh, LOD0 and LOD1, that share one set of instances. Only one is visible. */
class LodPool {
  meshes: [THREE.InstancedMesh, THREE.InstancedMesh];
  private ids: number[] = []; // instance index -> container id
  private index = new Map<number, number>(); // container id -> instance index
  private lod: Lod = 1;

  constructor(
    private parent: THREE.Object3D,
    private model: ModelLods,
    private material: THREE.Material,
    capacity: number,
    private shadows: ShadowState,
  ) {
    this.meshes = this.makeMeshes(capacity);
  }

  private makeMeshes(capacity: number): [THREE.InstancedMesh, THREE.InstancedMesh] {
    const matrices = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 16), 16);
    const colors = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    const make = (geometry: THREE.BufferGeometry) => {
      const mesh = new THREE.InstancedMesh(geometry, this.material, 0);
      mesh.instanceMatrix = matrices;
      mesh.instanceColor = colors;
      mesh.count = this.ids.length;
      this.parent.add(mesh);
      return mesh;
    };
    const lod0 = make(this.model.lod0);
    lod0.userData.castsNoShadow = true; // its LOD1 twin casts it (shadows.ts markShadows)
    const lod1 = make(this.model.lod1);
    shadowOnlyWhileLod0(lod1, () => this.lod);
    const meshes: [THREE.InstancedMesh, THREE.InstancedMesh] = [lod0, lod1];
    this.showLod(meshes);
    return meshes;
  }

  private showLod(meshes = this.meshes): void {
    meshes[0].visible = this.lod === 0;
    meshes[1].visible = this.lod === 1 || this.shadows.on;
  }

  get capacity(): number {
    return this.meshes[0].instanceMatrix.count;
  }

  setLod(lod: Lod): void {
    this.lod = lod;
    this.showLod();
  }

  /** Sets (or adds) the instance for this container. */
  set(id: number, matrix: THREE.Matrix4, color: THREE.Color): void {
    let i = this.index.get(id);
    if (i === undefined) {
      if (this.ids.length >= this.capacity) this.grow();
      i = this.ids.length;
      this.ids.push(id);
      this.index.set(id, i);
      for (const m of this.meshes) m.count = this.ids.length;
    }
    this.meshes[0].setMatrixAt(i, matrix);
    this.meshes[0].setColorAt(i, color);
    this.markDirty();
  }

  /** Removes every instance (the meshes stay, to be filled again). */
  clear(): void {
    this.ids = [];
    this.index.clear();
    for (const m of this.meshes) m.count = 0;
    this.markDirty();
  }

  /** Changes only the color of this container's instance, if it has one. */
  setColor(id: number, color: THREE.Color): void {
    const i = this.index.get(id);
    if (i === undefined) return;
    this.meshes[0].setColorAt(i, color);
    this.markDirty();
  }

  /** Container id drawn by this instance, if any. */
  idAt(instanceId: number): number | undefined {
    return this.ids[instanceId];
  }

  /** Removes the instance: the last instance moves into its place. */
  remove(id: number): void {
    const i = this.index.get(id);
    if (i === undefined) return;
    const lastIndex = this.ids.length - 1;
    const lastId = this.ids[lastIndex];
    const mesh = this.meshes[0];
    if (lastId !== undefined && i !== lastIndex) {
      const m = new THREE.Matrix4();
      const c = new THREE.Color();
      mesh.getMatrixAt(lastIndex, m);
      mesh.getColorAt(lastIndex, c);
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, c);
      this.ids[i] = lastId;
      this.index.set(lastId, i);
    }
    this.ids.pop();
    this.index.delete(id);
    for (const m of this.meshes) m.count = this.ids.length;
    this.markDirty();
  }

  dispose(): void {
    for (const m of this.meshes) {
      this.parent.remove(m);
      m.dispose();
    }
  }

  /** Full: make meshes twice as big and copy the instances over. */
  private grow(): void {
    const old = this.meshes;
    const next = this.makeMeshes(this.capacity * 2);
    (next[0].instanceMatrix.array as Float32Array).set(old[0].instanceMatrix.array);
    (next[0].instanceColor!.array as Float32Array).set(old[0].instanceColor!.array);
    for (const m of old) {
      this.parent.remove(m);
      m.dispose();
    }
    this.meshes = next;
  }

  private markDirty(): void {
    // The bounding spheres (culling, raycasts) are recomputed when next needed.
    for (const m of this.meshes) m.boundingSphere = null;
    this.meshes[0].instanceMatrix.needsUpdate = true;
    this.meshes[0].instanceColor!.needsUpdate = true;
  }
}

/** Instances filled again every frame (containers that move), in one LOD. */
class FrameBatch {
  mesh: THREE.InstancedMesh;
  ids: number[] = [];

  constructor(
    private parent: THREE.Object3D,
    private geometry: THREE.BufferGeometry,
    private material: THREE.Material,
  ) {
    this.mesh = this.makeMesh(16);
  }

  private makeMesh(capacity: number): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(this.geometry, this.material, capacity);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.setColorAt(0, FALLBACK_COLOR); // creates the instanceColor buffer
    mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    mesh.count = 0;
    mesh.frustumCulled = false; // moves every frame; few instances anyway
    this.parent.add(mesh);
    return mesh;
  }

  begin(): void {
    this.ids.length = 0;
  }

  add(id: number, matrix: THREE.Matrix4, color: THREE.Color): void {
    const i = this.ids.length;
    if (i >= this.mesh.instanceMatrix.count) {
      // Full: a mesh twice as big, with this frame's instances copied over.
      const old = this.mesh;
      this.mesh = this.makeMesh(i * 2);
      (this.mesh.instanceMatrix.array as Float32Array).set(old.instanceMatrix.array);
      (this.mesh.instanceColor!.array as Float32Array).set(old.instanceColor!.array);
      this.parent.remove(old);
      old.dispose();
    }
    this.ids.push(id);
    this.mesh.setMatrixAt(i, matrix);
    this.mesh.setColorAt(i, color);
  }

  end(): void {
    this.mesh.count = this.ids.length;
    this.mesh.boundingSphere = null;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
  }

  dispose(): void {
    this.parent.remove(this.mesh);
    this.mesh.dispose();
  }
}

/** One square of the map with the yard containers in it. */
interface Cell {
  box: Box3Like;
  lod: Lod;
  pools: Partial<Record<ContainerSize, LodPool>>;
}

/** The containers on board one ship, and the pools that draw them in its group. */
interface ShipCargo {
  ids: Set<number>;
  frame: THREE.Object3D | null; // the ship's group the pools are in
  pools: Partial<Record<ContainerSize, LodPool>>;
  hatchKey: string; // the cover states the pools were filled for
  dirty: boolean;
}

export interface ContainerLayer {
  object: THREE.Object3D;
  reset(full: FullState): void;
  /** The yard blocks changed (built, demolished, use changed): redraw the containers in them. */
  setBlocks(blocks: YardBlock[]): void;
  applyChanges(changes: ContainerChange[]): void;
  /**
   * Once per frame, after the mover layer's update: picks the LOD of each
   * cell and draws the carried containers. In the design view everything
   * is LOD1 (seen from high above).
   */
  update(camera: THREE.Camera, designView: boolean): void;
  /** Shadows on or off (render/shadows.ts): pools in LOD0 keep their LOD1 box for the shadow. */
  setShadows(on: boolean): void;
  /** Id of the nearest container hit by the ray (in the yard or carried), or null. */
  pick(raycaster: THREE.Raycaster): number | null;
  /** The nearest container on board a ship hit by the ray, and how far. */
  pickOnShips(raycaster: THREE.Raycaster): { id: number; distance: number } | null;
  /** Draws this container (or none, with null) in the highlight color. */
  setHighlight(id: number | null): void;
  dispose(): void;
}

export function createContainerLayer(
  carryMatrix: CarryMatrix,
  shipHost: ShipCargoHost,
): ContainerLayer {
  const group = new THREE.Group();
  group.name = 'containers';
  const material = modelMaterial(); // tinted per instance

  // Built at the first full state, from containers.json (it never changes).
  let spec: ContainerSpec | null = null;
  let models: Record<ContainerSize, ModelLods> | null = null;
  let moving: Record<ContainerSize, [FrameBatch, FrameBatch]> | null = null;

  const cells = new Map<string, Cell>();
  const shadows: ShadowState = { on: false };
  const where = new Map<number, LodPool>(); // container id -> its pool, for those in the yard
  // Yard stacks ("block:bay:row" -> tier -> container id), so a container
  // stands on the real heights of those under it (a high cube is taller).
  const stacks = new Map<string, Map<number, number>>();
  const stackOf = new Map<number, string>(); // container id -> its stack key
  const carried = new Set<number>(); // ids of containers on a truck or held by a crane
  const cargo = new Map<number, ShipCargo>(); // by ship id
  const onShip = new Map<number, number>(); // container id -> the ship it is on

  // What the layer knows about the world (from the full state).
  const blocks = new Map<number, YardBlock>();
  const lineColors = new Map<string, THREE.Color>();
  const containers = new Map<number, Container>();
  let highlighted: number | null = null;

  const colorOf = (c: Container) =>
    c.id === highlighted ? HIGHLIGHT_COLOR : (lineColors.get(c.lineId) ?? FALLBACK_COLOR);

  // Reused to avoid creating objects per container.
  const matrix = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const rot = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  const heightScale = (c: Container) =>
    c.highCube && spec ? spec.highCubeHeightM / spec.heightM : 1;

  const poolAt = (
    x: number,
    z: number,
    size: ContainerSize,
    m: Record<ContainerSize, ModelLods>,
  ) => {
    const ix = Math.floor(x / CELL_M);
    const iz = Math.floor(z / CELL_M);
    const key = `${ix}:${iz}`;
    let cell = cells.get(key);
    if (!cell) {
      cell = {
        box: {
          minX: ix * CELL_M,
          maxX: (ix + 1) * CELL_M,
          minY: YARD_TOP_Y,
          maxY: YARD_TOP_Y + CELL_HEIGHT_M,
          minZ: iz * CELL_M,
          maxZ: (iz + 1) * CELL_M,
        },
        lod: 1,
        pools: {},
      };
      cells.set(key, cell);
    }
    let pool = cell.pools[size];
    if (!pool) {
      pool = new LodPool(group, m[size], material, FIRST_CAPACITY, shadows);
      pool.setLod(cell.lod);
      cell.pools[size] = pool;
    }
    return pool;
  };

  const leaveYard = (id: number) => {
    where.get(id)?.remove(id);
    where.delete(id);
    const k = stackOf.get(id);
    if (k === undefined) return;
    stackOf.delete(id);
    const tiers = stacks.get(k);
    if (!tiers) return;
    for (const [tier, other] of tiers) if (other === id) tiers.delete(tier);
    if (tiers.size === 0) stacks.delete(k);
  };

  /** Height of the bottom of a yard tier: the containers under it, each at its own height. */
  const yardBaseM = (k: string, tier: number) => {
    const tiers = stacks.get(k);
    let y = 0;
    for (let t = 1; t < tier; t++) {
      const below = tiers?.get(t);
      const c = below === undefined ? undefined : containers.get(below);
      y += c ? containerHeightM(c) : CONTAINER_HEIGHT_M;
    }
    return y;
  };

  /** The container is no longer on the ship it was on (its pools are filled again). */
  const leaveShip = (id: number) => {
    const shipId = onShip.get(id);
    if (shipId === undefined) return;
    onShip.delete(id);
    const sc = cargo.get(shipId);
    if (!sc) return;
    sc.ids.delete(id);
    sc.dirty = true;
  };

  const disposeCargoPools = (sc: ShipCargo) => {
    for (const id of sc.ids) where.delete(id);
    for (const pool of Object.values(sc.pools)) pool.dispose();
    sc.pools = {};
  };

  /**
   * Fills a ship's pools again: every container on board in its slot, in
   * the ship's model space, the hold ones only with their cover off.
   */
  const fillShip = (shipId: number, sc: ShipCargo, frame: THREE.Object3D) => {
    const cls = shipHost.classOf(shipId);
    if (!models || !cls) return;
    for (const pool of Object.values(sc.pools)) pool.clear();
    // Each column bottom up, so a high cube lifts the ones above it.
    const columns = new Map<string, Container[]>();
    for (const id of sc.ids) {
      where.delete(id);
      const c = containers.get(id);
      if (c?.loc.at !== 'ship') continue;
      const deck = isDeckTier(cls.stowage, c.loc.tier);
      if (!deck && !shipHost.holdOpen(shipId, bay40Of(c.loc.bay))) continue; // under its cover
      const k = `${c.loc.bay}:${c.loc.row}:${deck ? 1 : 0}`;
      const list = columns.get(k) ?? [];
      list.push(c);
      columns.set(k, list);
    }
    for (const list of columns.values()) {
      list.sort((a, b) =>
        a.loc.at === 'ship' && b.loc.at === 'ship' ? a.loc.tier - b.loc.tier : 0,
      );
      let y: number | null = null;
      for (const c of list) {
        if (c.loc.at !== 'ship') continue;
        const deck = isDeckTier(cls.stowage, c.loc.tier);
        y ??= stowBaseY(cls, deck);
        if (y === null) break;
        const p = slotXZ(cls, c.loc.bay, c.loc.row, c.loc.tier, c.size);
        pos.set(p.x, y, p.z);
        rot.identity();
        scale.set(1, heightScale(c), 1);
        matrix.compose(pos, rot, scale);
        let pool = sc.pools[c.size];
        if (!pool) {
          pool = new LodPool(frame, models[c.size], material, FIRST_CAPACITY, shadows);
          sc.pools[c.size] = pool;
        }
        pool.set(c.id, matrix, colorOf(c));
        where.set(c.id, pool);
        y += CONTAINER_HEIGHT_M * heightScale(c);
      }
    }
  };

  /** Puts a container in the yard into its pool, on the stack under it. */
  function placeInYard(c: Container, block: YardBlock, pool: LodPool): void {
    if (c.loc.at !== 'yard') return;
    const p = yardSlotCenter(block, c.loc.bay, c.loc.row, c.size);
    const k = `${c.loc.blockId}:${c.loc.bay}:${c.loc.row}`;
    // The model's pivot is the middle of its bottom.
    pos.set(p.x, YARD_TOP_Y + yardBaseM(k, c.loc.tier), p.z); // on the yard slab, as the sim stacks them
    rot.setFromAxisAngle(up, block.rotation);
    scale.set(1, heightScale(c), 1);
    matrix.compose(pos, rot, scale);
    pool.set(c.id, matrix, colorOf(c));
    where.set(c.id, pool);
  }

  /** Draws the container where its loc says, or hides it. */
  function place(c: Container): void {
    if (!models) return;
    const loc = c.loc;
    const block = loc.at === 'yard' ? blocks.get(loc.blockId) : undefined;
    if (loc.at === 'yard' && block) {
      const k = `${loc.blockId}:${loc.bay}:${loc.row}`;
      const slot = yardSlotCenter(block, loc.bay, loc.row, c.size);
      const pool = poolAt(slot.x, slot.z, c.size, models);
      if (where.get(c.id) !== pool || stackOf.get(c.id) !== k) leaveYard(c.id);
      let tiers = stacks.get(k);
      if (!tiers) {
        tiers = new Map();
        stacks.set(k, tiers);
      }
      tiers.set(loc.tier, c.id);
      stackOf.set(c.id, k);
      placeInYard(c, block, pool);
      carried.delete(c.id);
      // The ones above it stand on it (the full state may bring them first).
      for (const [tier, id] of tiers) {
        const above = tier > loc.tier ? containers.get(id) : undefined;
        const abovePool = above && where.get(id);
        if (above && abovePool) placeInYard(above, block, abovePool);
      }
      return;
    }
    leaveYard(c.id);
    if (loc.at === 'ship') {
      if (onShip.get(c.id) !== loc.shipId) leaveShip(c.id);
      let sc = cargo.get(loc.shipId);
      if (!sc) {
        sc = { ids: new Set(), frame: null, pools: {}, hatchKey: '', dirty: true };
        cargo.set(loc.shipId, sc);
      }
      sc.ids.add(c.id);
      sc.dirty = true;
      onShip.set(c.id, loc.shipId);
      carried.delete(c.id);
      return;
    }
    leaveShip(c.id);
    if (loc.at === 'unit' || loc.at === 'gateTruck') carried.add(c.id);
    else carried.delete(c.id);
  }

  const clear = () => {
    for (const cell of cells.values()) for (const pool of Object.values(cell.pools)) pool.dispose();
    cells.clear();
    for (const sc of cargo.values()) disposeCargoPools(sc);
    cargo.clear();
    onShip.clear();
    where.clear();
    stacks.clear();
    stackOf.clear();
    carried.clear();
  };

  const camPos = new THREE.Vector3();
  const carryScale = new THREE.Vector3();

  return {
    object: group,

    reset(full) {
      if (!models) {
        spec = full.containerSpec;
        const s = spec;
        models = { 20: buildContainerModel(s, 20), 40: buildContainerModel(s, 40) };
        const m = models;
        moving = {
          20: [
            new FrameBatch(group, m[20].lod0, material),
            new FrameBatch(group, m[20].lod1, material),
          ],
          40: [
            new FrameBatch(group, m[40].lod0, material),
            new FrameBatch(group, m[40].lod1, material),
          ],
        };
      }
      clear();
      blocks.clear();
      for (const b of full.yardBlocks) blocks.set(b.id, b);
      lineColors.clear();
      for (const l of full.shippingLines) lineColors.set(l.id, new THREE.Color(l.color));
      containers.clear();
      for (const c of full.containers) {
        containers.set(c.id, c);
        place(c);
      }
    },

    setBlocks(list) {
      blocks.clear();
      for (const b of list) blocks.set(b.id, b);
      for (const c of containers.values()) if (c.loc.at === 'yard') place(c);
    },

    applyChanges(changes) {
      for (const ch of changes) {
        if (ch.type === 'add') {
          containers.set(ch.container.id, ch.container);
          place(ch.container);
        } else if (ch.type === 'move') {
          const c = containers.get(ch.id);
          if (!c) continue; // not known yet: the full state will bring it
          c.loc = ch.loc;
          place(c);
        } else {
          containers.delete(ch.id);
          leaveYard(ch.id);
          leaveShip(ch.id);
          carried.delete(ch.id);
        }
      }
    },

    setShadows(on) {
      if (on === shadows.on) return;
      shadows.on = on;
      for (const cell of cells.values()) {
        for (const pool of Object.values(cell.pools)) pool.setLod(cell.lod);
      }
      // Ship pools follow in update (setLod every frame).
    },

    update(camera, designView) {
      camera.getWorldPosition(camPos);
      for (const cell of cells.values()) {
        const lod = designView
          ? 1
          : chooseLod(distanceToBox(camPos.x, camPos.y, camPos.z, cell.box), cell.lod);
        if (lod === cell.lod) continue;
        cell.lod = lod;
        for (const pool of Object.values(cell.pools)) pool.setLod(lod);
      }

      // Containers on board: in the ship's group, filled again when they or the covers changed.
      for (const [shipId, sc] of cargo) {
        const frame = shipHost.frameOf(shipId);
        if (frame !== sc.frame) {
          disposeCargoPools(sc);
          sc.frame = frame;
          sc.dirty = true;
        }
        if (sc.ids.size === 0 && Object.keys(sc.pools).length === 0) {
          cargo.delete(shipId);
          continue;
        }
        if (!frame) continue; // the ship is not drawn (yet)
        const key = shipHost.hatchKey(shipId);
        if (sc.dirty || key !== sc.hatchKey) {
          fillShip(shipId, sc, frame);
          sc.hatchKey = key;
          sc.dirty = false;
        }
        const lod = designView ? 1 : shipHost.lodOf(shipId);
        for (const pool of Object.values(sc.pools)) pool.setLod(lod);
      }

      if (!moving) return;
      for (const size of SIZES) for (const b of moving[size]) b.begin();
      for (const id of carried) {
        const c = containers.get(id);
        if (!c) continue;
        const holder =
          c.loc.at === 'unit' ? c.loc.unitId : c.loc.at === 'gateTruck' ? c.loc.truckId : null;
        const heightM = containerHeightM(c);
        // Its half of the chassis when the truck carries two 20 ft.
        const alongM = chassisSlotOffsetM(c.loc.at === 'unit' ? c.loc.slot : undefined);
        if (holder === null || !carryMatrix(holder, matrix, heightM, alongM)) continue; // its truck is not drawn
        matrix.scale(carryScale.set(1, heightScale(c), 1));
        pos.setFromMatrixPosition(matrix);
        const lod: Lod = !designView && pos.distanceTo(camPos) < LOD0_MAX_DISTANCE_M ? 0 : 1;
        moving[c.size][lod].add(id, matrix, colorOf(c));
      }
      for (const size of SIZES) for (const b of moving[size]) b.end();
    },

    pick(raycaster) {
      const best = { id: null as number | null, distance: Infinity };
      const consider = (mesh: THREE.InstancedMesh, idAt: (i: number) => number | undefined) => {
        if (mesh.count === 0) return;
        const hit = raycaster.intersectObject(mesh, false)[0]; // sorted: nearest first
        const id = hit?.instanceId === undefined ? undefined : idAt(hit.instanceId);
        if (hit && id !== undefined && hit.distance < best.distance) {
          best.id = id;
          best.distance = hit.distance;
        }
      };
      // The yard against the simple LOD1 shape, whichever LOD is visible.
      for (const cell of cells.values()) {
        for (const pool of Object.values(cell.pools)) consider(pool.meshes[1], (i) => pool.idAt(i));
      }
      if (moving) {
        for (const size of SIZES) {
          for (const b of moving[size]) consider(b.mesh, (i) => b.ids[i]);
        }
      }
      return best.id;
    },

    pickOnShips(raycaster) {
      let best: { id: number; distance: number } | null = null;
      for (const sc of cargo.values()) {
        for (const pool of Object.values(sc.pools)) {
          const mesh = pool.meshes[1];
          if (mesh.count === 0) continue;
          const hit = raycaster.intersectObject(mesh, false)[0];
          const id = hit?.instanceId === undefined ? undefined : pool.idAt(hit.instanceId);
          if (hit && id !== undefined && (!best || hit.distance < best.distance)) {
            best = { id, distance: hit.distance };
          }
        }
      }
      return best;
    },

    setHighlight(id) {
      const old = highlighted;
      highlighted = id;
      for (const changed of [old, id]) {
        const c = changed === null ? undefined : containers.get(changed);
        if (c) where.get(c.id)?.setColor(c.id, colorOf(c));
      }
      // Carried containers take their color every frame.
    },

    dispose() {
      clear();
      if (moving) for (const size of SIZES) for (const b of moving[size]) b.dispose();
      if (models) {
        for (const size of SIZES) {
          models[size].lod0.dispose();
          models[size].lod1.dispose();
        }
      }
      material.dispose();
    },
  };
}
