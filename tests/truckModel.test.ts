// The truck model (render/models/truck.ts, Task 36): sizes from the data,
// two LODs, the chassis deck at the deck height. The truck drawer
// (render/layers/trucks.ts): instancing with the paint colors, wheels that
// roll with the distance driven, a tractor that bends into a turn. And the
// containers on the chassis (movers + container layer): one 40 ft, and two
// 20 ft, where shared/chassis.ts puts them, turned with the truck.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import containersJson from '../src/data/containers.json';
import equipmentJson from '../src/data/equipment.json';
import linesJson from '../src/data/shipping-lines.json';
import rulesJson from '../src/data/rules.json';
import { createContainerLayer } from '../src/render/layers/containers';
import { createMoverLayer } from '../src/render/layers/movers';
import type { ShipCargoHost } from '../src/render/layers/ships';
import { LAND_HEIGHT_M } from '../src/render/layers/terrain';
import { colorIndex, createTruckDrawer } from '../src/render/layers/trucks';
import { triangleCount } from '../src/render/models/build';
import { buildTruckGeometry, truckLayout } from '../src/render/models/truck';
import { TRUCK } from '../src/render/palette';
import { CONTAINER_LENGTH_M } from '../src/shared/geometry';
import { MOVER_STRIDE, MoverKind, type FullState } from '../src/shared/protocol';
import type {
  Container,
  ContainerLoc,
  ContainerSpec,
  EquipmentData,
  RulesData,
  ShippingLinesData,
  TruckModelSpec,
} from '../src/shared/types';

const equipment = equipmentJson as EquipmentData;
const rules: RulesData = rulesJson;
const spec: ContainerSpec = containersJson;
const lines: ShippingLinesData = linesJson;
const terminal = equipment.items.find((i) => i.kind === 'terminalTruck')!;
const TERMINAL = { spec: terminal.truckModel!, deckM: terminal.specs.deckHeightM! };
const EXTERNAL = { spec: rules.gateTrucks.truckModel, deckM: rules.gateTrucks.deckHeightM };
const KINDS = [
  { name: 'terminal', ...TERMINAL, footprint: terminal.footprint },
  { name: 'external', ...EXTERNAL, footprint: { lengthM: rules.gateTrucks.lengthM, widthM: 2.6 } },
];

/** Bounding box of several geometries together. */
function bounds(geometries: THREE.BufferGeometry[]): THREE.Box3 {
  const b = new THREE.Box3();
  for (const g of geometries) {
    g.computeBoundingBox();
    b.union(g.boundingBox!);
  }
  return b;
}

describe('truck model', () => {
  for (const k of KINDS) {
    describe(k.name, () => {
      const g = buildTruckGeometry(k.spec, k.deckM);
      const l = g.layout;

      it('fits the vehicle length the sim drives with, on the ground', () => {
        for (const lod of [0, 1] as const) {
          const b = bounds([g.paint[lod], g.fixed[lod], g.chassis[lod]]);
          expect(b.max.x).toBeLessThanOrEqual(k.footprint.lengthM / 2 + 1e-6);
          expect(b.min.x).toBeGreaterThanOrEqual(-k.footprint.lengthM / 2 - 1e-6);
          expect(b.max.z - b.min.z).toBeLessThanOrEqual(k.footprint.widthM + 0.6); // mirrors stick out
          expect(b.min.y).toBeGreaterThanOrEqual(0);
          // LOD1 has its wheels as blocks; LOD0 draws them apart (below).
          if (lod === 1) expect(b.min.y).toBeLessThan(0.1);
          // The exhaust top (LOD0), the cab roof (LOD1).
          expect(b.max.y).toBeCloseTo(lod === 0 ? l.heightM : k.spec.tractor.cab.topM, 6);
        }
        // Every wheel stands on the ground, inside the vehicle.
        for (const w of l.wheels) {
          expect(w.x + w.radius).toBeLessThanOrEqual(k.footprint.lengthM / 2);
          expect(Math.abs(w.z) + w.widthM / 2).toBeLessThanOrEqual(k.footprint.widthM / 2);
        }
      });

      it('has a 40 ft chassis with its deck at the deck height, the tractor coupled to it', () => {
        expect(l.chassisFront - l.chassisRear).toBe(k.spec.chassis.lengthM);
        expect(l.chassisFront - l.chassisRear).toBeGreaterThan(CONTAINER_LENGTH_M[40]);
        const deck = bounds([g.chassis[1]]);
        expect(deck.max.y).toBeCloseTo(k.deckM, 6);
        // The twistlocks stand just above the deck (LOD0).
        expect(bounds([g.chassis[0]]).max.y).toBeCloseTo(k.deckM + 0.07, 6);
        // The kingpin is over the tractor, ahead of its rear wheels' middle, behind its cab.
        expect(l.kingpin).toBeLessThan(l.tractorFront);
        expect(l.kingpin).toBeGreaterThan(l.tractorRear);
        expect(l.kingpin).toBeLessThan(
          l.tractorFront - k.spec.tractor.cab.frontM - k.spec.tractor.cab.lengthM,
        );
      });

      it('is low-poly, LOD1 a silhouette, LOD0 with its wheels', () => {
        const wheels = l.wheels.reduce((n, w) => n + triangleCount(g.wheels.get(w.type)!), 0);
        const near =
          triangleCount(g.paint[0]) +
          triangleCount(g.fixed[0]) +
          triangleCount(g.chassis[0]) +
          wheels;
        const far =
          triangleCount(g.paint[1]) + triangleCount(g.fixed[1]) + triangleCount(g.chassis[1]);
        expect(far).toBeLessThan(near / 5);
        expect(far).toBeLessThan(200);
        expect(near).toBeLessThan(3500);
      });
    });
  }

  it('builds the cab-over road tractor without a hood, the terminal tractor with one', () => {
    expect(TERMINAL.spec.tractor.hood).toBeDefined();
    expect(EXTERNAL.spec.tractor.hood).toBeUndefined();
    // The external chassis has landing legs and three axles; the terminal one neither.
    expect(
      truckLayout(EXTERNAL.spec, EXTERNAL.deckM).wheels.filter((w) => w.frame === 'chassis'),
    ).toHaveLength(6);
    expect(
      truckLayout(TERMINAL.spec, TERMINAL.deckM).wheels.filter((w) => w.frame === 'chassis'),
    ).toHaveLength(4);
  });
});

/** A drawer with both kinds of truck. */
function drawer() {
  const group = new THREE.Group();
  const d = createTruckDrawer(group);
  d.setModels([
    { kind: MoverKind.truck, ...TERMINAL },
    { kind: MoverKind.externalTruck, ...EXTERNAL },
  ]);
  return { d, group };
}

/** The visible instanced meshes of a group with instances, by triangle count of their geometry. */
function meshes(group: THREE.Object3D): THREE.InstancedMesh[] {
  return group.children.filter(
    (o): o is THREE.InstancedMesh => o instanceof THREE.InstancedMesh && o.count > 0,
  );
}

describe('truck drawer', () => {
  it('draws trucks with instancing, the paint in the terminal color or a dull one by id', () => {
    const { d, group } = drawer();
    d.begin(new THREE.Vector3(0, 2000, 0), false); // far: LOD1
    for (let id = 1; id <= 10; id++) d.add(id, MoverKind.externalTruck, id * 30, 0, 0);
    d.add(50, MoverKind.truck, 0, -100, 0);
    d.end();
    const drawn = meshes(group);
    // LOD1: paint, fixed, chassis per kind; no wheels.
    expect(drawn).toHaveLength(6);
    const tinted = drawn.filter((m) => m.instanceColor);
    expect(tinted.map((m) => m.count).sort((a, b) => a - b)).toEqual([1, 10]);
    const external = TRUCK.external.map((c) => new THREE.Color(c));
    const ext = tinted.find((m) => m.count === 10)!;
    const seen = new Set<number>();
    for (let i = 0; i < 10; i++) {
      const c = new THREE.Color();
      ext.getColorAt(i, c);
      const k = external.findIndex(
        (e) => Math.abs(e.r - c.r) + Math.abs(e.g - c.g) + Math.abs(e.b - c.b) < 1e-5,
      );
      expect(k).toBe(colorIndex(i + 1, external.length));
      seen.add(k);
    }
    expect(seen.size).toBeGreaterThan(2); // they vary
    const own = new THREE.Color();
    tinted.find((m) => m.count === 1)!.getColorAt(0, own);
    const paint = new THREE.Color(TRUCK.terminal);
    expect(own.r).toBeCloseTo(paint.r, 5);
    expect(own.g).toBeCloseTo(paint.g, 5);
    expect(own.b).toBeCloseTo(paint.b, 5);
  });

  it('draws the wheels near the camera, rolled by the distance driven', () => {
    const { d, group } = drawer();
    const near = new THREE.Vector3(0, 20, 30);
    d.begin(near, false);
    d.add(1, MoverKind.truck, 0, 0, 0);
    d.end();
    expect(d.stateOf(1)!.lod).toBe(0);
    const l = truckLayout(TERMINAL.spec, TERMINAL.deckM);
    // Paint, fixed, chassis: one instance each; the wheels: one per wheel.
    const total = meshes(group).reduce((n, m) => n + m.count, 0);
    expect(total).toBe(3 + l.wheels.length);
    // Drive 1.5 m east (heading 0 = +x): the wheels turn by 1.5 / r, clockwise seen from +z.
    d.begin(near, false);
    d.add(1, MoverKind.truck, 1.5, 0, 0);
    d.end();
    expect(d.stateOf(1)!.odoM).toBeCloseTo(1.5, 9);
    const w = l.wheels.find((x) => x.frame === 'chassis')!;
    // The chassis wheels' mesh: its geometry is as tall as their diameter.
    const mesh = meshes(group).find((m) => {
      m.geometry.computeBoundingBox();
      const b = m.geometry.boundingBox!;
      return Math.abs(b.max.y - b.min.y - 2 * w.radius) < 1e-6 && b.max.y - b.min.y < 1.5;
    })!;
    expect(mesh.count).toBe(l.wheels.filter((x) => x.type === w.type).length);
    const m = new THREE.Matrix4();
    mesh.getMatrixAt(0, m);
    const q = new THREE.Quaternion();
    m.decompose(new THREE.Vector3(), q, new THREE.Vector3());
    const angle = new THREE.Euler().setFromQuaternion(q, 'YXZ').z;
    const expected = -1.5 / w.radius;
    expect(Math.cos(angle)).toBeCloseTo(Math.cos(expected), 5);
    expect(Math.sin(angle)).toBeCloseTo(Math.sin(expected), 5);
  });

  it('bends the tractor into a left turn and steers, straight again on a straight road', () => {
    const { d } = drawer();
    const R = 20; // a left turn (counter-clockwise from above) of radius 20 m
    const cam = new THREE.Vector3(0, 3000, 0);
    let s = d.stateOf(1);
    for (let i = 0; i <= 150; i++) {
      const a = i * 0.01; // 0.2 m per frame
      // Counter-clockwise on a circle round (0, -R): at angle a the heading is a.
      d.begin(cam, false);
      d.add(1, MoverKind.truck, R * Math.sin(a), -(R - R * Math.cos(a)), a);
      d.end();
      s = d.stateOf(1);
    }
    expect(s!.curvature).toBeCloseTo(1 / R, 3);
    const l = truckLayout(TERMINAL.spec, TERMINAL.deckM);
    expect(s!.articulation).toBeCloseTo(Math.atan(l.trailerArmM / R), 3);
    expect(s!.articulation).toBeGreaterThan(0); // the tractor turned left of the chassis
    expect(s!.steer).toBeGreaterThan(0);
    // Then straight on for 20 m: the bend eases out.
    const { x, z, heading } = s!;
    for (let i = 1; i <= 100; i++) {
      d.begin(cam, false);
      d.add(
        1,
        MoverKind.truck,
        x + Math.cos(heading) * i * 0.2,
        z - Math.sin(heading) * i * 0.2,
        heading,
      );
      d.end();
    }
    expect(Math.abs(d.stateOf(1)!.articulation)).toBeLessThan(0.01);
    expect(Math.abs(d.stateOf(1)!.steer)).toBeLessThan(0.01);
  });

  it('starts straight after a jump, and forgets trucks no longer drawn', () => {
    const { d } = drawer();
    const cam = new THREE.Vector3(0, 3000, 0);
    d.begin(cam, false);
    d.add(1, MoverKind.truck, 0, 0, 0);
    d.end();
    d.begin(cam, false);
    d.add(1, MoverKind.truck, 500, 0, 1.2); // a load: not a 1.2 rad turn
    d.end();
    expect(d.stateOf(1)!.articulation).toBe(0);
    d.begin(cam, false);
    d.end();
    expect(d.stateOf(1)).toBeUndefined();
  });
});

// ---- Containers on the chassis, through the movers and the container layer ----

const noShips: ShipCargoHost = {
  frameOf: () => null,
  classOf: () => null,
  holdOpen: () => false,
  hatchKey: () => '',
  lodOf: () => 1,
};

function container(id: number, size: 20 | 40, loc: ContainerLoc): Container {
  return {
    id,
    code: `TEST ${id}`,
    size,
    highCube: false,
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
    yardBlocks: [],
    containers,
  } as unknown as FullState; // only what the layer reads
}

/** Where each drawn container is (bottom middle) and which way its length points. */
function drawnContainers(root: THREE.Object3D): { at: THREE.Vector3; dir: THREE.Vector3 }[] {
  const out: { at: THREE.Vector3; dir: THREE.Vector3 }[] = [];
  for (const o of root.children) {
    if (!(o instanceof THREE.InstancedMesh) || !o.visible) continue;
    for (let i = 0; i < o.count; i++) {
      const m = new THREE.Matrix4();
      o.getMatrixAt(i, m);
      out.push({
        at: new THREE.Vector3().setFromMatrixPosition(m),
        dir: new THREE.Vector3(1, 0, 0).transformDirection(m),
      });
    }
  }
  return out;
}

/** A movers layer with one truck of a kind at x, z, heading, and the containers on it drawn. */
function truckWith(kind: number, loads: Container[], x: number, z: number, heading: number) {
  const movers = createMoverLayer();
  movers.setEquipment(equipment.items, rules.gateTrucks);
  const data = new Float32Array(MOVER_STRIDE);
  data.set([7, kind, x, z, heading, 0]);
  movers.push(data, 0);
  movers.update(0);
  const layer = createContainerLayer(movers.carryMatrix, noShips);
  layer.reset(fullState(loads));
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(x, 1000, z);
  camera.updateMatrixWorld();
  layer.update(camera, false);
  return drawnContainers(layer.object);
}

describe('containers on the chassis', () => {
  const heading = 0.6;
  const dir = new THREE.Vector3(Math.cos(heading), 0, -Math.sin(heading));
  const at = (x: number, z: number, deckM: number, alongM: number) =>
    new THREE.Vector3(x, LAND_HEIGHT_M + deckM, z).addScaledVector(dir, alongM);
  const expectDrawn = (
    drawn: { at: THREE.Vector3; dir: THREE.Vector3 }[],
    expected: THREE.Vector3[],
  ) => {
    expect(drawn).toHaveLength(expected.length);
    for (const e of expected) {
      expect(
        drawn.some((d) => d.at.distanceTo(e) < 0.001),
        `${e.toArray()}`,
      ).toBe(true);
    }
    for (const d of drawn) expect(d.dir.distanceTo(dir)).toBeLessThan(1e-5); // lengthwise on the chassis
  };

  it('puts one 40 ft in the middle of the deck: where the HMC puts it (the truck position)', () => {
    const drawn = truckWith(
      MoverKind.truck,
      [container(1, 40, { at: 'unit', unitId: 7 })],
      200,
      -300,
      heading,
    );
    expect(TERMINAL.spec.loadForwardM).toBe(0);
    expectDrawn(drawn, [at(200, -300, TERMINAL.deckM, 0)]);
  });

  it('puts two 20 ft at the ends of the 40 ft slot, the lower id at the front', () => {
    const drawn = truckWith(
      MoverKind.truck,
      [container(3, 20, { at: 'unit', unitId: 7 }), container(2, 20, { at: 'unit', unitId: 7 })],
      200,
      -300,
      heading,
    );
    const off = CONTAINER_LENGTH_M[40] / 2 - CONTAINER_LENGTH_M[20] / 2;
    expectDrawn(drawn, [at(200, -300, TERMINAL.deckM, off), at(200, -300, TERMINAL.deckM, -off)]);
  });

  it('carries the cargo owner’s containers on its own chassis, behind its longer tractor', () => {
    const one = truckWith(
      MoverKind.externalTruck,
      [container(1, 40, { at: 'gateTruck', truckId: 7 })],
      50,
      -80,
      heading,
    );
    const ext: TruckModelSpec = EXTERNAL.spec;
    expectDrawn(one, [at(50, -80, EXTERNAL.deckM, ext.loadForwardM)]);
    const two = truckWith(
      MoverKind.externalTruck,
      [
        container(1, 20, { at: 'gateTruck', truckId: 7 }),
        container(2, 20, { at: 'gateTruck', truckId: 7 }),
      ],
      50,
      -80,
      heading,
    );
    const off = CONTAINER_LENGTH_M[40] / 2 - CONTAINER_LENGTH_M[20] / 2;
    expectDrawn(two, [
      at(50, -80, EXTERNAL.deckM, ext.loadForwardM + off),
      at(50, -80, EXTERNAL.deckM, ext.loadForwardM - off),
    ]);
  });
});
