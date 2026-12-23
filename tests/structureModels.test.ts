// The detailed structure models (Task 38: render/models/quay.ts,
// yardBlock.ts, road.ts, gate.ts, structureDetails.ts) and the structures
// layer drawing them: as large as the player drew them, the details where
// they belong (fenders on the quay front, bollards on the coping, piles
// under the trestle down to the sea floor, the yard's plus marks on the
// sim's slot grid, lamps at the block's corners, no road paint in a junction, gate
// lanes both ways under the canopy), two LODs, instanced details, and the
// design view unchanged.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import containersJson from '../src/data/containers.json';
import equipmentJson from '../src/data/equipment.json';
import rulesJson from '../src/data/rules.json';
import structureModelsJson from '../src/data/structure-models.json';
import { createStructureLayer } from '../src/render/layers/structures';
import { triangleCount } from '../src/render/models/build';
import { buildGateModel, gateBarrier, gateLanes } from '../src/render/models/gate';
import { galleryEntries } from '../src/render/models';
import { buildQuayModel, buildTrestleModel } from '../src/render/models/quay';
import { buildRoadModel, roadPaint } from '../src/render/models/road';
import { buildDetailModels, DETAIL_KINDS } from '../src/render/models/structureDetails';
import { STRUCTURE_LEVELS as LV } from '../src/render/models/structureLevels';
import { buildYardBlockModel } from '../src/render/models/yardBlock';
import { yardMarkings } from '../src/render/models/yardMarkings';
import { YARD_ROW_WIDTH_M, YARD_SLOT_LENGTH_M } from '../src/shared/geometry';
import { cumulative, pointAlong, roadPath } from '../src/shared/road';
import type {
  ContainerSpec,
  EquipmentData,
  RoadShape,
  RulesData,
  Structure,
  StructureModelsData,
} from '../src/shared/types';
import { yardLayout, yardShapeSize } from '../src/shared/yard';
import { wheelTracks } from '../src/shared/yardMachines';
import { BUILD_RULES } from '../src/sim/build';

const spec = structureModelsJson as StructureModelsData;
const rules = rulesJson as RulesData;
const equipment = equipmentJson as EquipmentData;

const bounds = (g: THREE.BufferGeometry) => {
  g.computeBoundingBox();
  return g.boundingBox!;
};

describe('structure-models.json', () => {
  it('has a version and positive sizes', () => {
    expect(spec.version).toBeGreaterThanOrEqual(1);
    const walk = (v: unknown, path: string) => {
      if (typeof v === 'number') {
        if (!path.endsWith('openDeg')) expect(v, path).toBeGreaterThan(0);
      } else if (v && typeof v === 'object') {
        for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
      }
    };
    walk(spec, 'spec');
  });
});

describe('quay model', () => {
  const size = { lengthM: 300, widthM: 60 };

  it('is as large as drawn, from the sea floor to its top with the coping', () => {
    const m = buildQuayModel(size, 1, spec, LV);
    for (const g of [m.lod0, m.lod1]) {
      const b = bounds(g);
      expect(b.max.x - b.min.x).toBeCloseTo(size.lengthM, 6);
      expect(b.max.z - b.min.z).toBeCloseTo(size.widthM, 6);
      expect(b.min.y).toBeCloseTo(LV.underwaterY, 6);
      expect(b.max.y).toBeCloseTo(LV.quayTopY + spec.quay.coping.heightM, 6);
    }
    expect(triangleCount(m.lod1)).toBeLessThan(triangleCount(m.lod0));
  });

  it('hangs fenders on the front wall and stands bollards on the coping, evenly spaced', () => {
    for (const front of [1, -1] as const) {
      const m = buildQuayModel(size, front, spec, LV);
      const fenders = m.details.filter((d) => d.kind === 'fender');
      const bollards = m.details.filter((d) => d.kind === 'bollard');
      expect(fenders.length).toBeGreaterThan(size.lengthM / spec.quay.fender.spacingM - 2);
      for (const f of fenders) {
        expect(f.z).toBeCloseTo((front * size.widthM) / 2, 9);
        // Turned to stick out toward the sea: its +z is the quay's front direction.
        expect(Math.cos(f.yaw)).toBeCloseTo(front, 9);
        expect(f.y).toBeLessThan(LV.quayTopY);
        expect(f.y - spec.quay.fender.heightM).toBeGreaterThan(0); // above the sea
        expect(Math.abs(f.x)).toBeLessThan(size.lengthM / 2);
      }
      const xs = fenders.map((f) => f.x).sort((a, b) => a - b);
      for (let i = 1; i < xs.length; i++) {
        expect(xs[i]! - xs[i - 1]!).toBeLessThanOrEqual(spec.quay.fender.spacingM * 1.1);
      }
      expect(bollards.length).toBeGreaterThan(size.lengthM / spec.quay.bollard.spacingM - 2);
      for (const b of bollards) {
        expect(front * b.z).toBeCloseTo(size.widthM / 2 - spec.quay.bollard.insetM, 9);
        expect(b.y).toBeCloseTo(LV.quayTopY + spec.quay.coping.heightM, 9);
      }
    }
  });
});

describe('trestle model', () => {
  it('stands its deck on rows of piles down to the sea floor', () => {
    const size = { lengthM: 250, widthM: 14 };
    const m = buildTrestleModel(size, spec, LV);
    const piles = m.details.filter((d) => d.kind === 'pile');
    const rows = [...new Set(piles.map((p) => p.x))].sort((a, b) => a - b);
    expect(rows.length).toBeGreaterThanOrEqual(size.lengthM / spec.trestle.bentSpacingM);
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i]! - rows[i - 1]!).toBeLessThanOrEqual(spec.trestle.bentSpacingM + 1e-9);
    }
    for (const p of piles) {
      // From under the deck (and its cap) down to the sea floor.
      expect(p.y).toBeLessThan(LV.trestleTopY - LV.trestleDeckM);
      expect(p.y - p.scaleY).toBeCloseTo(LV.underwaterY, 9);
      expect(Math.abs(p.z)).toBeLessThan(size.widthM / 2);
    }
    const b = bounds(m.lod0);
    expect(b.max.x - b.min.x).toBeCloseTo(size.lengthM, 6);
    expect(b.max.z - b.min.z).toBeCloseTo(size.widthM, 6);
  });
});

describe('yard block model', () => {
  const size = yardShapeSize(10, 6, rules.yard);
  const rtgItem = equipment.items.find((i) => i.id === 'rtg-6-1')!;
  const rtg = rtgItem.rtgModel!;
  const layout = yardLayout({ center: { x: 0, z: 0 }, rotation: 0, ...size }, rules.yard);
  const box = (p: [number, number][]) => ({
    x0: Math.min(...p.map((q) => q[0])),
    x1: Math.max(...p.map((q) => q[0])),
    z0: Math.min(...p.map((q) => q[1])),
    z1: Math.max(...p.map((q) => q[1])),
  });

  it('a plus at every corner of the slot grid the sim stacks on', () => {
    const marks = yardMarkings(size, rules.yard, spec.yard, rtg, 1);
    // Two bars a plus.
    expect(marks.plus).toHaveLength(2 * (layout.lanes + 1) * (layout.rows + 1));
    // Where the two bars cross (bars at the block's edge are cut short there).
    const centers = new Set<string>();
    for (let i = 0; i < marks.plus.length; i += 2) {
      const along = box(marks.plus[i]!);
      const across = box(marks.plus[i + 1]!);
      centers.add(
        `${((across.x0 + across.x1) / 2).toFixed(3)},${((along.z0 + along.z1) / 2).toFixed(3)}`,
      );
      // Never past the block's edge.
      expect(along.x0).toBeGreaterThanOrEqual(-size.lengthM / 2 - 1e-9);
      expect(along.x1).toBeLessThanOrEqual(size.lengthM / 2 + 1e-9);
    }
    for (let l = 0; l <= layout.lanes; l++) {
      for (let r = 0; r <= layout.rows; r++) {
        const corner = layout.origin.x + l * YARD_SLOT_LENGTH_M;
        // The across bar's middle: cut at the block's ends.
        const pw = spec.yard.plus.widthM / 2;
        const hl = size.lengthM / 2;
        const x = (Math.max(corner - pw, -hl) + Math.min(corner + pw, hl)) / 2;
        const z = layout.origin.z - r * YARD_ROW_WIDTH_M;
        expect([...centers]).toContain(`${x.toFixed(3)},${z.toFixed(3)}`);
      }
    }
    // Wide enough to see from afar.
    expect(spec.yard.plus.widthM).toBeGreaterThanOrEqual(0.3);
  });

  it('wheel tracks under the RTG legs on both sides, arrows the way the trucks drive', () => {
    const marks = yardMarkings(size, rules.yard, spec.yard, rtg, 1);
    const tracks = wheelTracks(rules.yard, rtg);
    const near = marks.wheelTrack.map(box).filter((b) => b.z0 > layout.origin.z);
    const far = marks.wheelTrack.map(box).filter((b) => b.z1 < layout.origin.z);
    expect(near.length).toBeGreaterThan(0);
    expect(far.length).toBeGreaterThan(0);
    for (const b of near) {
      expect(b.z0).toBeGreaterThanOrEqual(layout.origin.z + tracks.near.from - 1e-6);
      expect(b.z1).toBeLessThanOrEqual(layout.origin.z + tracks.near.to + 1e-6);
    }
    // About every 25 m: arrows and letters in turn in the truck lane.
    expect(marks.arrow.length).toBeGreaterThan(0);
    const lane = [layout.origin.z, layout.origin.z + rules.yard.truckLaneM];
    for (const b of [...marks.arrow, ...marks.imp].map(box)) {
      expect(b.z0).toBeGreaterThanOrEqual(lane[0]! - 1e-6);
      expect(b.z1).toBeLessThanOrEqual(lane[1]! + 1e-6);
    }
    // Turned around with the trucks' way.
    const tip = (d: 1 | -1) =>
      box(yardMarkings(size, rules.yard, spec.yard, rtg, d).arrow.flat() as [number, number][]);
    expect(tip(1).x1).toBeCloseTo(-tip(-1).x0, 6);
    // IMP and EXP: both made, one shown by use.
    expect(marks.imp.length).toBeGreaterThan(0);
    expect(marks.exp.length).toBeGreaterThan(0);
    // No RTG model: no wheel tracks.
    expect(yardMarkings(size, rules.yard, spec.yard, null, 1).wheelTrack).toHaveLength(0);
  });

  it('an old yard keeps its 15 m lane, with the plus marks and IMP/EXP but no arrows', () => {
    const old = { lengthM: 130, widthM: 40, legacyLane: true as const };
    const marks = yardMarkings(old, rules.yard, spec.yard, rtg, 1);
    expect(marks.lane).toHaveLength(1);
    expect(box(marks.lane[0]!).z0).toBeCloseTo(old.widthM / 2 - rules.yard.equipmentLaneM, 9);
    expect(marks.plus.length).toBeGreaterThan(0);
    expect(marks.imp.length).toBeGreaterThan(0);
    expect(marks.arrow).toHaveLength(0);
    expect(marks.wheelTrack).toHaveLength(0);
  });

  it('is as large as drawn, the same marks in both LODs, a lamp mast at each corner', () => {
    const m = buildYardBlockModel({ ...size, use: 'import' }, rules.yard, spec, LV, rtg, 1);
    const b = bounds(m.lod0);
    expect(b.max.x - b.min.x).toBeCloseTo(size.lengthM, 4);
    expect(b.max.z - b.min.z).toBeCloseTo(size.widthM, 4);
    // Far away the marks stay: LOD1 is the same paint.
    expect(triangleCount(m.lod1)).toBe(triangleCount(m.lod0));
    const lamps = m.details.filter((d) => d.kind === 'lamp');
    expect(lamps).toHaveLength(4);
    for (const l of lamps) {
      expect(Math.abs(l.x)).toBeCloseTo(size.lengthM / 2 - spec.yard.lamp.insetM, 9);
      expect(Math.abs(l.z)).toBeCloseTo(size.widthM / 2 - spec.yard.lamp.insetM, 9);
      expect(l.y).toBe(LV.yardTopY);
    }
  });
});

describe('road model', () => {
  const road = (extra: Partial<RoadShape> = {}): RoadShape => ({
    type: 'road',
    center: { x: 0, z: 0 },
    rotation: 0,
    lengthM: 100,
    widthM: 10,
    oneWay: false,
    ...extra,
  });

  it('paints a dashed center line and two edge lines inside the road', () => {
    const p = roadPaint(road(), spec.road);
    const center = p.strips.filter((s) => Math.abs(s.u0 + s.u1) < 1e-9);
    const edges = p.strips.filter((s) => Math.abs(s.u0 + s.u1) > 1e-9);
    expect(center.length).toBe(
      Math.ceil((100 - spec.road.gapM / 2) / (spec.road.dashM + spec.road.gapM)),
    );
    for (const s of center) expect(s.t1 - s.t0).toBeLessThanOrEqual(spec.road.dashM + 1e-9);
    expect(edges).toHaveLength(2);
    for (const s of edges) {
      expect(Math.max(Math.abs(s.u0), Math.abs(s.u1))).toBeLessThanOrEqual(
        5 - spec.road.edgeInsetM + 1e-9,
      );
      expect(s.t1 - s.t0).toBeCloseTo(100, 6);
    }
    expect(p.arrows).toHaveLength(0);
  });

  it('paints arrows on a one-way road, and nothing inside a junction', () => {
    const s = road({ oneWay: true, bend: { x: 0, z: -30 } });
    const junction = { at: { x: 0, z: -15 }, radiusM: 6 };
    const p = roadPaint(s, spec.road, [junction]);
    expect(p.arrows.length).toBeGreaterThan(0);
    const path = roadPath(s);
    const cum = cumulative(path);
    const outside = (t: number) => {
      const q = pointAlong(path, cum, t).point;
      return Math.hypot(q.x - junction.at.x, q.z - junction.at.z) > junction.radiusM;
    };
    for (const st of p.strips) {
      for (let t = st.t0; t <= st.t1; t += 0.5) expect(outside(t)).toBe(true);
    }
    for (const a of p.arrows) {
      expect(outside(a.tip)).toBe(true);
      expect(outside(a.tip - spec.road.arrow.lengthM)).toBe(true);
    }
    // The edge lines stop at the junction: more than two pieces.
    expect(p.strips.length).toBeGreaterThan(2);
  });

  it('lays the asphalt at the road height, the paint just above it', () => {
    const m = buildRoadModel(road(), [], spec, LV);
    const b = bounds(m.lod0);
    expect(b.min.y).toBeCloseTo(LV.roadTopY - LV.roadSlabM, 6);
    expect(b.max.y).toBeGreaterThan(LV.roadTopY);
    expect(b.max.y).toBeLessThan(LV.roadTopY + 0.1);
    expect(b.max.x - b.min.x).toBeCloseTo(100, 6);
    expect(triangleCount(m.lod1)).toBeLessThan(triangleCount(m.lod0));
  });
});

describe('gate model', () => {
  const size = { lengthM: rules.gate.lengthM, widthM: rules.gate.widthM };

  it('has lanes both ways (keeping left), as many as fit its width', () => {
    const lanes = gateLanes(size.widthM, spec.gate.laneM);
    expect(lanes).toHaveLength(Math.round(size.widthM / spec.gate.laneM));
    expect(lanes.filter((l) => l.way === 1)).toHaveLength(lanes.length / 2);
    for (const l of lanes) expect(l.way).toBe(l.z < 0 ? 1 : -1);
    expect(lanes[0]!.z0).toBeCloseTo(-size.widthM / 2, 9);
    expect(lanes.at(-1)!.z1).toBeCloseTo(size.widthM / 2, 9);
  });

  it('keeps its raised barriers under the canopy, past the booth in each lane', () => {
    for (const lane of gateLanes(size.widthM, spec.gate.laneM)) {
      const b = gateBarrier(lane, spec.gate, LV);
      expect(b.topY).toBeLessThan(LV.landY + spec.gate.canopy.clearM);
      expect(b.postZ).toBeGreaterThan(lane.z0);
      expect(b.postZ).toBeLessThan(lane.z1);
      expect(lane.way * b.x).toBeGreaterThan(spec.gate.booth.lengthM / 2);
    }
  });

  it('spans every lane with one wing canopy, past both sides, on the slab as long as the gate', () => {
    const m = buildGateModel(size, spec, LV);
    const b = bounds(m.lod0);
    expect(b.max.x - b.min.x).toBeLessThan(size.lengthM + 0.5);
    expect(b.max.x - b.min.x).toBeGreaterThanOrEqual(size.lengthM);
    expect(b.max.z).toBeCloseTo(size.widthM / 2 + spec.gate.canopy.overhangM, 6);
    expect(b.max.y).toBeGreaterThan(LV.landY + spec.gate.canopy.clearM);
    expect(triangleCount(m.lod1)).toBeLessThan(triangleCount(m.lod0));
  });
});

describe('detail models', () => {
  it('have a lighter LOD1 for every kind', () => {
    const d = buildDetailModels(spec);
    for (const k of DETAIL_KINDS) {
      expect(triangleCount(d[k].lod1)).toBeLessThan(triangleCount(d[k].lod0));
    }
  });
});

describe('structures layer: detailed in 3D, plain in the design view', () => {
  const quay: Structure = {
    id: 1,
    kind: 'quay',
    name: 'Dermaga 1',
    type: 'quay',
    center: { x: 500, z: -500 },
    rotation: 0.3,
    lengthM: 200,
    widthM: 60,
  };
  const yard: Structure = {
    id: 2,
    kind: 'yardBlock',
    name: 'Blok Yard 1',
    type: 'yardBlock',
    center: { x: 300, z: -300 },
    rotation: 0,
    ...yardShapeSize(10, 6, rules.yard),
    use: 'import',
  };
  const layer = () => {
    const l = createStructureLayer();
    l.setWorld(null, BUILD_RULES);
    l.setModels(spec);
    l.setStructures([quay, yard]);
    return l;
  };
  const visibleMeshes = (o: THREE.Object3D) => {
    const out: THREE.Object3D[] = [];
    o.traverseVisible((x) => {
      if (x instanceof THREE.Mesh || x instanceof THREE.LineSegments) out.push(x);
    });
    return out;
  };

  it('draws the detailed models in the 3D view, the plain shapes in the design view', () => {
    const l = layer();
    l.setDesignMode(false);
    l.update(undefined, false);
    const plain3d = visibleMeshes(l.object).filter((o) => o.name.startsWith('structure-'));
    expect(plain3d).toHaveLength(0);
    const detail = l.object.getObjectByName('structure-details')!;
    expect(detail.visible).toBe(true);
    l.setDesignMode(true);
    l.update(undefined, true);
    const plain = visibleMeshes(l.object).filter((o) => o.name.startsWith('structure-'));
    expect(plain.map((o) => o.name).sort()).toEqual(['structure-1', 'structure-2']);
    expect(detail.visible).toBe(false);
    // Only the plain shapes, their outlines, and the yard markings show in the design view.
    for (const o of visibleMeshes(l.object)) {
      expect(o.parent === l.object || o.parent?.parent === l.object).toBe(true);
    }
  });

  it('instances the details where they go: fenders on the quay, lamps on the block', () => {
    const l = layer();
    const drawer = l.object.getObjectByName('structure-details')!;
    const count = (name: string) =>
      drawer.children
        .filter((c) => c.name === name && (c as THREE.InstancedMesh).visible)
        .reduce((n, c) => n + (c as THREE.InstancedMesh).count, 0);
    l.update(undefined, false);
    const quayModel = buildQuayModel(quay, 1, spec, LV);
    expect(count('detail-fender')).toBe(
      quayModel.details.filter((d) => d.kind === 'fender').length,
    );
    expect(count('detail-lamp')).toBe(4);
    // At the block's corner, on its top.
    const lamps = drawer.children.find((c) => c.name === 'detail-lamp') as THREE.InstancedMesh;
    const m = new THREE.Matrix4();
    lamps.getMatrixAt(0, m);
    const p = new THREE.Vector3().setFromMatrixPosition(m);
    expect(Math.abs(p.x - yard.center.x)).toBeCloseTo(yard.lengthM / 2 - spec.yard.lamp.insetM, 4);
    expect(p.y).toBeCloseTo(LV.yardTopY, 6);
  });

  it('paints the marks of a yard on the block where it stands, far from the map origin', () => {
    const l = layer();
    l.update(undefined, false);
    const g = l.object.getObjectByName('structure-model-2')!;
    g.updateMatrixWorld(true);
    for (const name of ['lod0', 'lod1']) {
      const b = new THREE.Box3().setFromObject(g.getObjectByName(name)!);
      expect(b.min.x).toBeCloseTo(yard.center.x - yard.lengthM / 2, 3);
      expect(b.max.x).toBeCloseTo(yard.center.x + yard.lengthM / 2, 3);
      expect(b.min.z).toBeCloseTo(yard.center.z - yard.widthM / 2, 3);
      expect(b.max.z).toBeCloseTo(yard.center.z + yard.widthM / 2, 3);
    }
  });

  it('picks LOD0 close to the camera and LOD1 far away', () => {
    const l = layer();
    const camera = new THREE.PerspectiveCamera();
    const lods = (id: number) => {
      const g = l.object.getObjectByName(`structure-model-${id}`)!;
      return [g.getObjectByName('lod0')!.visible, g.getObjectByName('lod1')!.visible];
    };
    // Past the quay's far end from the block: the quay about 180 m away, the block about 510 m.
    camera.position.set(quay.center.x + 200, 40, quay.center.z - 200);
    camera.updateMatrixWorld();
    l.update(camera, false);
    expect(lods(1)).toEqual([true, false]);
    expect(lods(2)).toEqual([false, true]); // farther than LOD0_MAX_DISTANCE_M
    camera.position.set(quay.center.x + 5000, 40, quay.center.z);
    camera.updateMatrixWorld();
    l.update(camera, false);
    expect(lods(1)).toEqual([false, true]);
  });

  it('still picks a structure in the 3D view (its plain shape is hidden, not gone)', () => {
    const l = layer();
    l.setDesignMode(false);
    l.object.updateMatrixWorld(true);
    const ray = new THREE.Raycaster(
      new THREE.Vector3(quay.center.x, 100, quay.center.z),
      new THREE.Vector3(0, -1, 0),
    );
    expect(l.pick(ray)).toBe(1);
  });

  it('draws the plain shapes in the 3D view too without the model data', () => {
    const l = createStructureLayer();
    l.setWorld(null, BUILD_RULES);
    l.setStructures([quay]);
    l.setDesignMode(false);
    const plain = visibleMeshes(l.object).filter((o) => o.name === 'structure-1');
    expect(plain).toHaveLength(1);
  });
});

describe('gallery', () => {
  it('shows the quay, trestle, yard blocks, gate, truck pool, and roads', () => {
    const names = galleryEntries({
      container: containersJson as ContainerSpec,
      lines: [],
      ships: [],
      equipment: [],
      gateTrucks: rules.gateTrucks,
      yard: rules.yard,
      gate: rules.gate,
      truckPool: rules.truckPool,
      truckLengthM: 12,
      structureModels: spec,
    }).map((e) => e.name);
    for (const n of ['Dermaga', 'Trestle', 'Container yard', 'Gate', 'Pool truk', 'Jalan']) {
      expect(names.some((x) => x.startsWith(n))).toBe(true);
    }
  });
});
