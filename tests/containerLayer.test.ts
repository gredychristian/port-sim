// The container layer (render/layers/containers.ts) with the new model:
// yard containers stay on their sim slots (GDD 4.3), the LOD follows the
// camera distance, and carried containers follow their truck or crane.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import containersJson from '../src/data/containers.json';
import linesJson from '../src/data/shipping-lines.json';
import { TWIN_GAP_M } from '../src/shared/chassis';
import {
  CONTAINER_HEIGHT_M,
  CONTAINER_LENGTH_M,
  HIGH_CUBE_HEIGHT_M,
  yardSlotCenter,
} from '../src/shared/geometry';
import type { FullState } from '../src/shared/protocol';
import type {
  Container,
  ContainerLoc,
  ContainerSpec,
  ShippingLinesData,
  YardBlock,
} from '../src/shared/types';
import { createContainerLayer, type CarryMatrix } from '../src/render/layers/containers';
import type { ShipCargoHost } from '../src/render/layers/ships';
import { YARD_TOP_Y } from '../src/shared/levels';

const spec: ContainerSpec = containersJson;
const lines: ShippingLinesData = linesJson;

const BLOCK: YardBlock = {
  id: 1,
  origin: { x: 1000, z: -1000 },
  rotation: 0.3,
  bays: 8,
  rows: 4,
  slotSizes: [20, 40, 20, 40],
  use: 'import',
};

function container(id: number, size: 20 | 40, loc: ContainerLoc, highCube = false): Container {
  return {
    id,
    code: `TEST ${id}`,
    size,
    highCube,
    weightT: 10,
    flow: 'import',
    lineId: lines.lines[0]!.id,
    contractId: 1,
    loc,
  };
}

function fullState(containers: Container[]): FullState {
  return {
    containerSpec: spec,
    shippingLines: lines.lines,
    yardBlocks: [BLOCK],
    containers,
  } as unknown as FullState; // only what the layer reads
}

/** The visible InstancedMeshes of the layer and their instance positions. */
function drawn(root: THREE.Object3D): { triangles: number; at: THREE.Vector3 }[] {
  const out: { triangles: number; at: THREE.Vector3 }[] = [];
  for (const o of root.children) {
    if (!(o instanceof THREE.InstancedMesh) || !o.visible) continue;
    const tris = o.geometry.getAttribute('position').count / 3;
    for (let i = 0; i < o.count; i++) {
      const m = new THREE.Matrix4();
      o.getMatrixAt(i, m);
      out.push({ triangles: tris, at: new THREE.Vector3().setFromMatrixPosition(m) });
    }
  }
  return out;
}

function cameraAt(x: number, y: number, z: number): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(x, y, z);
  camera.updateMatrixWorld();
  return camera;
}

const noCarry: CarryMatrix = () => false;

/** No ships drawn: containers on board are not drawn either. */
const noShips: ShipCargoHost = {
  frameOf: () => null,
  classOf: () => null,
  holdOpen: () => false,
  hatchKey: () => '',
  lodOf: () => 1,
};

/** The drawn positions are the expected ones (Float32 in the GPU buffers: within 1 mm), in any order. */
function expectAt(actual: THREE.Vector3[], expected: THREE.Vector3[]): void {
  expect(actual).toHaveLength(expected.length);
  for (const e of expected) {
    expect(
      actual.some((a) => a.distanceTo(e) < 0.001),
      `${e.toArray()}`,
    ).toBe(true);
  }
}

describe('container layer', () => {
  it('puts yard containers on their sim slots, bottom on the tier below', () => {
    const layer = createContainerLayer(noCarry, noShips);
    layer.reset(
      fullState([
        container(1, 20, { at: 'yard', blockId: 1, bay: 1, row: 2, tier: 1 }),
        container(2, 40, { at: 'yard', blockId: 1, bay: 2, row: 0, tier: 3 }),
      ]),
    );
    layer.update(cameraAt(5000, 3000, 5000), false);
    const at = drawn(layer.object).map((d) => d.at);
    const p1 = yardSlotCenter(BLOCK, 1, 2, 20);
    const p2 = yardSlotCenter(BLOCK, 2, 0, 40);
    expectAt(at, [
      new THREE.Vector3(p1.x, YARD_TOP_Y, p1.z),
      new THREE.Vector3(p2.x, YARD_TOP_Y + 2 * CONTAINER_HEIGHT_M, p2.z),
    ]);
  });

  it('stacks yard containers on the real heights of those under them (high cube taller)', () => {
    const layer = createContainerLayer(noCarry, noShips);
    const at = (tier: number) => ({ at: 'yard', blockId: 1, bay: 2, row: 1, tier }) as const;
    // The top one first: the full state may bring them in any order.
    layer.reset(
      fullState([
        container(3, 40, at(3)),
        container(1, 40, at(1), true),
        container(2, 40, at(2), true),
      ]),
    );
    layer.update(cameraAt(5000, 3000, 5000), false);
    const p = yardSlotCenter(BLOCK, 2, 1, 40);
    expectAt(
      drawn(layer.object).map((d) => d.at),
      [0, HIGH_CUBE_HEIGHT_M, 2 * HIGH_CUBE_HEIGHT_M].map(
        (y) => new THREE.Vector3(p.x, YARD_TOP_Y + y, p.z),
      ),
    );
    // The top one taken off and put back on a standard one: on its real height again.
    layer.applyChanges([
      { type: 'remove', id: 3 },
      { type: 'remove', id: 2 },
      { type: 'add', container: container(4, 40, at(2)) },
      { type: 'add', container: container(5, 40, at(3)) },
    ]);
    layer.update(cameraAt(5000, 3000, 5000), false);
    expectAt(
      drawn(layer.object).map((d) => d.at),
      [0, HIGH_CUBE_HEIGHT_M, HIGH_CUBE_HEIGHT_M + CONTAINER_HEIGHT_M].map(
        (y) => new THREE.Vector3(p.x, YARD_TOP_Y + y, p.z),
      ),
    );
  });

  it('draws LOD1 far away and LOD0 up close', () => {
    const layer = createContainerLayer(noCarry, noShips);
    layer.reset(fullState([container(1, 40, { at: 'yard', blockId: 1, bay: 2, row: 0, tier: 1 })]));
    const p = yardSlotCenter(BLOCK, 2, 0, 40);

    layer.update(cameraAt(p.x + 2000, 800, p.z), false);
    expect(drawn(layer.object).map((d) => d.triangles)).toEqual([44]);

    layer.update(cameraAt(p.x + 30, 20, p.z), false);
    const near = drawn(layer.object).map((d) => d.triangles);
    expect(near).toHaveLength(1);
    expect(near[0]).toBeGreaterThan(44);

    layer.update(cameraAt(p.x + 30, 20, p.z), true); // design view: always LOD1
    expect(drawn(layer.object).map((d) => d.triangles)).toEqual([44]);
  });

  it('casts the shadow of LOD0 containers with the LOD1 box, drawn in the shadow pass only', () => {
    const layer = createContainerLayer(noCarry, noShips);
    layer.reset(fullState([container(1, 40, { at: 'yard', blockId: 1, bay: 2, row: 0, tier: 1 })]));
    const p = yardSlotCenter(BLOCK, 2, 0, 40);
    layer.update(cameraAt(p.x + 30, 20, p.z), false); // LOD0 up close
    layer.setShadows(true);
    const meshes = layer.object.children.filter(
      (o): o is THREE.InstancedMesh => o instanceof THREE.InstancedMesh && o.visible && o.count > 0,
    );
    expect(meshes).toHaveLength(2); // the detail model and, for its shadow, the box
    const box = meshes.find((m) => m.geometry.getAttribute('position').count / 3 === 44)!;
    const detail = meshes.find((m) => m !== box)!;
    expect(detail.userData.castsNoShadow).toBe(true);
    // The main pass draws none of the box's instances, then they are back (shadow pass, picking).
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera();
    const mat = box.material as THREE.Material;
    box.onBeforeRender({} as THREE.WebGLRenderer, scene, cam, box.geometry, mat, new THREE.Group());
    expect(box.count).toBe(0);
    box.onAfterRender({} as THREE.WebGLRenderer, scene, cam, box.geometry, mat, new THREE.Group());
    expect(box.count).toBe(1);
    layer.setShadows(false);
    expect(box.visible).toBe(false);
  });

  it('draws carried containers where their truck or crane holds them', () => {
    const holds = new Map([[7, new THREE.Vector3(300, 5, -400)]]);
    const carry: CarryMatrix = (id, out) => {
      const at = holds.get(id);
      if (!at) return false;
      out.makeTranslation(at.x, at.y, at.z);
      return true;
    };
    const layer = createContainerLayer(carry, noShips);
    layer.reset(
      fullState([
        container(1, 20, { at: 'unit', unitId: 7 }),
        container(2, 40, { at: 'gateTruck', truckId: 9 }), // its truck is not drawn
        container(3, 40, { at: 'ship', shipId: 4, bay: 0, row: 0, tier: 1 }), // not drawn yet
      ]),
    );
    layer.update(cameraAt(0, 500, 0), false);
    expectAt(
      drawn(layer.object).map((d) => d.at),
      [new THREE.Vector3(300, 5, -400)],
    );

    // The truck moves: the container goes with it in the next frame.
    holds.get(7)!.set(310, 5, -400);
    layer.update(cameraAt(0, 500, 0), false);
    expectAt(
      drawn(layer.object).map((d) => d.at),
      [new THREE.Vector3(310, 5, -400)],
    );

    // Put down in the yard: no longer carried.
    layer.applyChanges([
      { type: 'move', id: 1, loc: { at: 'yard', blockId: 1, bay: 0, row: 0, tier: 1 } },
    ]);
    layer.update(cameraAt(0, 500, 0), false);
    const p = yardSlotCenter(BLOCK, 0, 0, 20);
    expectAt(
      drawn(layer.object).map((d) => d.at),
      [new THREE.Vector3(p.x, YARD_TOP_Y, p.z)],
    );
  });

  it('draws two 20 ft on a truck side by side along it (fore and aft), a lone one in the middle', () => {
    // A truck at an angle; like movers.carryMatrix, alongM goes along its heading.
    const at = new THREE.Vector3(300, 5, -400);
    const heading = 0.4;
    const carry: CarryMatrix = (id, out, _h, alongM = 0) => {
      if (id !== 7) return false;
      out
        .makeTranslation(at.x, at.y, at.z)
        .multiply(new THREE.Matrix4().makeRotationY(heading))
        .multiply(new THREE.Matrix4().makeTranslation(alongM, 0, 0));
      return true;
    };
    const layer = createContainerLayer(carry, noShips);
    layer.reset(
      fullState([
        container(1, 20, { at: 'unit', unitId: 7, slot: 'fore' }),
        container(2, 20, { at: 'unit', unitId: 7, slot: 'aft' }),
      ]),
    );
    layer.update(cameraAt(0, 500, 0), false);
    const [p, q] = drawn(layer.object).map((d) => d.at);
    expect(drawn(layer.object)).toHaveLength(2);
    // Not stacked: same height, one 20 ft length plus the twin gap apart, along the truck.
    expect(p!.y).toBeCloseTo(q!.y, 3);
    expect(p!.distanceTo(q!)).toBeCloseTo(CONTAINER_LENGTH_M[20] + TWIN_GAP_M, 3);
    const dir = new THREE.Vector3(1, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), heading);
    expect(Math.abs(q!.clone().sub(p!).normalize().dot(dir))).toBeCloseTo(1, 3);
    expect(p!.clone().add(q!).multiplyScalar(0.5).distanceTo(at)).toBeLessThan(0.001);

    // A lone 20 ft (no slot): in the middle of the chassis.
    layer.applyChanges([
      { type: 'remove', id: 1 },
      { type: 'remove', id: 2 },
      { type: 'add', container: container(3, 20, { at: 'unit', unitId: 7 }) },
    ]);
    layer.update(cameraAt(0, 500, 0), false);
    expectAt(
      drawn(layer.object).map((d) => d.at),
      [at],
    );
  });

  it('picks a yard container under the cursor', () => {
    const layer = createContainerLayer(noCarry, noShips);
    layer.reset(fullState([container(5, 40, { at: 'yard', blockId: 1, bay: 2, row: 1, tier: 1 })]));
    layer.update(cameraAt(5000, 3000, 5000), false);
    const p = yardSlotCenter(BLOCK, 2, 1, 40);
    const ray = new THREE.Raycaster(new THREE.Vector3(p.x, 100, p.z), new THREE.Vector3(0, -1, 0));
    expect(layer.pick(ray)).toBe(5);
    const miss = new THREE.Raycaster(
      new THREE.Vector3(p.x + 50, 100, p.z),
      new THREE.Vector3(0, -1, 0),
    );
    expect(layer.pick(miss)).toBeNull();
  });
});
