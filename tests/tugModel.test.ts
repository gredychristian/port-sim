// The tugboat model (render/models/tugboat.ts, Task 37): sizes from the
// data, two LODs, flat-shaded vertex colors from the palette. The tugboat
// drawer (render/layers/tugs.ts): LOD by distance, the waterline on the
// sea surface. And the movers layer draws it (and picks it) with the model.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import containersJson from '../src/data/containers.json';
import equipmentJson from '../src/data/equipment.json';
import rulesJson from '../src/data/rules.json';
import structureModelsJson from '../src/data/structure-models.json';
import { createMoverLayer } from '../src/render/layers/movers';
import { createTugDrawer } from '../src/render/layers/tugs';
import { triangleCount } from '../src/render/models/build';
import { galleryEntries } from '../src/render/models';
import { buildTugboatModel, hasTugModel, tugHeightM } from '../src/render/models/tugboat';
import { TUG } from '../src/render/palette';
import { MOVER_STRIDE, MoverKind } from '../src/shared/protocol';
import type {
  ContainerSpec,
  EquipmentData,
  RulesData,
  StructureModelsData,
} from '../src/shared/types';

const equipment = equipmentJson as EquipmentData;
const item = equipment.items.find(hasTugModel)!;
const lods = buildTugboatModel(item);

describe('tugboat model', () => {
  it('has a model in the data', () => {
    expect(item).toBeDefined();
    expect(item.id).toBe('tug-asd-28');
  });

  for (const [name, g] of [
    ['lod0', lods.lod0],
    ['lod1', lods.lod1],
  ] as const) {
    describe(name, () => {
      it('fills the footprint, keel at y = 0, up to the mast top', () => {
        g.computeBoundingBox();
        const b = g.boundingBox!;
        const L = item.footprint.lengthM;
        const W = item.footprint.widthM;
        expect(b.min.x).toBeCloseTo(-L / 2, 2);
        expect(b.max.x).toBeCloseTo(L / 2, 2);
        expect(b.min.z).toBeCloseTo(-W / 2, 2);
        expect(b.max.z).toBeCloseTo(W / 2, 2);
        expect(b.min.y).toBeCloseTo(0, 2);
        expect(b.max.y).toBeCloseTo(tugHeightM(item), 2);
      });

      it('is non-indexed, flat-shaded, with position, normal, and color only', () => {
        expect(g.index).toBeNull();
        expect(Object.keys(g.attributes).sort()).toEqual(['color', 'normal', 'position']);
        const n = g.getAttribute('normal');
        for (let i = 0; i < n.count; i++) {
          const len = Math.hypot(n.getX(i), n.getY(i), n.getZ(i));
          expect(len).toBeCloseTo(1, 3); // no degenerate triangles
        }
      });

      it('takes its colors from the palette', () => {
        const allowed = new Set(
          Object.values(TUG).map((c) => new THREE.Color(c).getHex(THREE.LinearSRGBColorSpace)),
        );
        const c = g.getAttribute('color');
        const color = new THREE.Color();
        for (let i = 0; i < c.count; i += 3) {
          color.setRGB(c.getX(i), c.getY(i), c.getZ(i), THREE.LinearSRGBColorSpace);
          expect(allowed.has(color.getHex(THREE.LinearSRGBColorSpace))).toBe(true);
        }
      });
    });
  }

  it('keeps the far model a light silhouette', () => {
    const near = triangleCount(lods.lod0);
    const far = triangleCount(lods.lod1);
    expect(far).toBeLessThan(near / 4);
    expect(far).toBeLessThan(500);
    expect(near).toBeLessThan(4000);
  });

  it('has the hull under the waterline in antifouling color only', () => {
    const p = lods.lod0.getAttribute('position');
    const c = lods.lod0.getAttribute('color');
    const bottom = new THREE.Color(TUG.bottom);
    let below = 0;
    for (let i = 0; i < p.count; i += 3) {
      const top = Math.max(p.getY(i), p.getY(i + 1), p.getY(i + 2));
      if (top <= item.tugModel.draftM + 1e-4) {
        below++;
        expect(c.getX(i)).toBeCloseTo(bottom.r, 4);
        expect(c.getZ(i)).toBeCloseTo(bottom.b, 4);
      }
    }
    expect(below).toBeGreaterThan(0);
  });

  it('is in the gallery', () => {
    const entries = galleryEntries({
      container: containersJson as ContainerSpec,
      lines: [],
      ships: [],
      equipment: equipment.items,
      gateTrucks: (rulesJson as RulesData).gateTrucks,
      yard: (rulesJson as RulesData).yard,
      gate: (rulesJson as RulesData).gate,
      truckPool: rulesJson.truckPool,
      truckLengthM: 12,
      structureModels: structureModelsJson as StructureModelsData,
    }).filter((e) => e.name.includes(item.id));
    expect(entries).toHaveLength(1);
    expect(entries[0]!.sizeM.length).toBe(item.footprint.lengthM);
  });
});

describe('tugboat drawer', () => {
  const setup = () => {
    const group = new THREE.Group();
    const drawer = createTugDrawer(group);
    drawer.setModel(item);
    return { group, drawer };
  };
  const meshes = (group: THREE.Group) =>
    group.children.filter((o): o is THREE.InstancedMesh => o instanceof THREE.InstancedMesh);

  it('picks the LOD by distance, LOD1 in the design view', () => {
    const { drawer } = setup();
    drawer.begin(new THREE.Vector3(100, 50, 100), false);
    drawer.add(1, 100, 80, 0); // 20 m away
    drawer.add(2, 2000, 100, 0); // far
    drawer.end();
    expect(drawer.lodOf(1)).toBe(0);
    expect(drawer.lodOf(2)).toBe(1);
    drawer.begin(new THREE.Vector3(100, 50, 100), true);
    drawer.add(1, 100, 80, 0);
    drawer.end();
    expect(drawer.lodOf(1)).toBe(1);
    expect(drawer.lodOf(2)).toBeUndefined(); // gone this frame
  });

  it('puts the waterline on the sea surface, turned to the heading', () => {
    const { group, drawer } = setup();
    drawer.begin(null, false);
    drawer.add(7, 500, -300, Math.PI / 2);
    drawer.end();
    const drawn = meshes(group).filter((m) => m.count > 0);
    expect(drawn).toHaveLength(1);
    const m = new THREE.Matrix4();
    drawn[0]!.getMatrixAt(0, m);
    const pos = new THREE.Vector3();
    const rot = new THREE.Quaternion();
    m.decompose(pos, rot, new THREE.Vector3());
    expect(pos.x).toBeCloseTo(500);
    expect(pos.y).toBeCloseTo(-item.tugModel.draftM);
    expect(pos.z).toBeCloseTo(-300);
    // The bow (+x) points north (-z) at heading PI / 2.
    const bow = new THREE.Vector3(1, 0, 0).applyQuaternion(rot);
    expect(bow.z).toBeCloseTo(-1);
  });

  it('is drawn and picked by the movers layer', () => {
    const layer = createMoverLayer();
    layer.setEquipment(equipment.items);
    const data = new Float32Array(MOVER_STRIDE);
    data.set([42, MoverKind.tug, 300, -400, 0, 1]);
    layer.push(data, 0);
    layer.update(0);
    layer.object.updateMatrixWorld(true);
    const ray = new THREE.Raycaster(new THREE.Vector3(300, 100, -400), new THREE.Vector3(0, -1, 0));
    expect(layer.pick(ray)).toBe(42);
    // Only the detailed model, not the stand-in boxes.
    const drawn = layer.object.children.filter(
      (o) => o instanceof THREE.InstancedMesh && o.count > 0,
    ) as THREE.InstancedMesh[];
    expect(drawn).toHaveLength(1);
    expect(triangleCount(drawn[0]!.geometry)).toBe(triangleCount(lods.lod1));
  });
});
