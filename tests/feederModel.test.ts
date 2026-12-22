// The feeder model (render/models/feederShip.ts, Task 34): the real sizes
// of its class, the hatch covers as parts on their holds, two LODs within
// a triangle budget, and the containers on board drawn in their slots.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import containersJson from '../src/data/containers.json';
import linesJson from '../src/data/shipping-lines.json';
import shipsJson from '../src/data/ships.json';
import { createContainerLayer } from '../src/render/layers/containers';
import { createShipLayer } from '../src/render/layers/ships';
import { WATER_CUT_ORDER, WATER_CUT_REF } from '../src/render/waterCut';
import { triangleCount } from '../src/render/models/build';
import {
  buildFeederShipModel,
  buildWaterplane,
  hasShipModel,
  hullPoint,
} from '../src/render/models/feederShip';
import type { FullState, ShipView } from '../src/shared/protocol';
import { bay40X, hatchCoverM, hatchOpeningM, slotXZ, stowBaseY } from '../src/shared/shipStowage';
import type {
  Container,
  ContainerLoc,
  ContainerSpec,
  ShipsData,
  ShippingLinesData,
} from '../src/shared/types';

const ships: ShipsData = shipsJson;
const lines: ShippingLinesData = linesJson;
const spec: ContainerSpec = containersJson;
const feeder = ships.classes.find((c) => c.id === 'feeder-1000')!;
if (!hasShipModel(feeder)) throw new Error('the feeder has no model spec');

describe('feeder model', () => {
  const model = buildFeederShipModel(feeder);

  it('has the length, beam, and depth of its class, its keel at y = 0', () => {
    for (const g of [model.lod0, model.lod1]) {
      const b = g.boundingBox!;
      expect(b.max.x - b.min.x).toBeCloseTo(feeder.lengthM, 1);
      expect(b.max.z - b.min.z).toBeGreaterThanOrEqual(feeder.beamM - 0.01);
      expect(b.max.z - b.min.z).toBeLessThanOrEqual(feeder.beamM + 0.01);
      expect(b.min.y).toBeCloseTo(0, 6);
      expect(b.max.y).toBeGreaterThan(feeder.model.depthM);
    }
  });

  it('has a hatch cover part per 40 ft bay, closed on its coaming, each with two LODs', () => {
    const parts = Object.values(model.parts ?? {});
    expect(parts).toHaveLength(feeder.stowage.bays40);
    parts.forEach((part, p) => {
      expect(part.name).toBe(`hatch${p}`);
      expect(part.position.x).toBeCloseTo(bay40X(feeder, p), 6);
      expect(part.position.y).toBeCloseTo(feeder.model.depthM + feeder.model.hatchCoamingM, 6);
      expect(part.children.map((c) => c.name).sort()).toEqual(['lod0', 'lod1']);
      const near = part.children.find((c) => c.name === 'lod0') as THREE.Mesh;
      near.geometry.computeBoundingBox();
      const b = near.geometry.boundingBox!;
      const size = hatchCoverM(feeder.stowage);
      expect(b.max.x - b.min.x).toBeCloseTo(size.lengthM, 3);
      expect(b.max.z - b.min.z).toBeCloseTo(size.widthM, 3);
    });
  });

  it('stays within its triangle budget, the far LOD much lighter', () => {
    const n0 = triangleCount(model.lod0);
    const n1 = triangleCount(model.lod1);
    expect(n0).toBeLessThan(6000);
    expect(n1).toBeLessThan(n0 / 3);
    expect(n1).toBeLessThan(1000);
  });

  it('keeps every hold (walls, cell guides, coaming) inside the hull, the bow ones too', () => {
    const m = feeder.model;
    const st = feeder.stowage;
    const open = hatchOpeningM(st);
    const along = (hatchCoverM(st).lengthM - open.lengthM) / 2;
    const out = Math.min(st.hatchMarginM, along);
    const hw = open.widthM / 2 + st.hatchMarginM; // the coaming's outside
    const heights = [m.doubleBottomM, feeder.draftM + m.bootTopM, m.depthM];
    for (let p = 0; p < st.bays40; p++) {
      const cx = bay40X(feeder, p);
      for (const x of [cx - open.lengthM / 2 - out, cx + open.lengthM / 2 + out]) {
        for (const y of heights) {
          const h = hullPoint(feeder, x, y);
          expect(h.x, `bay ${p} x ${x} y ${y}`).toBeCloseTo(x, 6); // not past the stem or stern
          expect(h.hw, `bay ${p} x ${x} y ${y}`).toBeGreaterThan(hw);
        }
      }
    }
  });

  it('has a waterplane at the waterline inside the hull, drawn first into the stencil only', () => {
    const g = buildWaterplane(feeder);
    g.computeBoundingBox();
    const b = g.boundingBox!;
    expect(b.min.y).toBeCloseTo(feeder.draftM, 6);
    expect(b.max.y).toBeCloseTo(feeder.draftM, 6);
    expect(b.max.z).toBeLessThan(feeder.beamM / 2);
    expect(b.max.x - b.min.x).toBeLessThanOrEqual(feeder.lengthM);
    const layer = createShipLayer();
    layer.setWorld([feeder], lines.lines);
    layer.push(
      [
        {
          id: 7,
          classId: feeder.id,
          lineId: 'x',
          pos: { x: 0, z: 0 },
          heading: 0,
          hatches: [],
        } as unknown as ShipView,
      ],
      0,
    );
    layer.update(0, new THREE.PerspectiveCamera(), false);
    const cuts: THREE.Mesh[] = [];
    layer.object.traverse((o) => {
      if (o instanceof THREE.Mesh && o.renderOrder === WATER_CUT_ORDER) cuts.push(o);
    });
    expect(cuts).toHaveLength(1);
    const mat = cuts[0]!.material as THREE.Material;
    expect(mat.colorWrite).toBe(false);
    expect(mat.depthWrite).toBe(false);
    expect(mat.stencilRef).toBe(WATER_CUT_REF);
    layer.dispose();
  });

  it('uses only position, normal, and color, non-indexed', () => {
    for (const g of [model.lod0, model.lod1]) {
      expect(Object.keys(g.attributes).sort()).toEqual(['color', 'normal', 'position']);
      expect(g.index).toBeNull();
    }
  });
});

function shipView(hatches: ShipView['hatches']): ShipView {
  return {
    id: 7,
    classId: feeder.id,
    lineId: lines.lines[0]!.id,
    name: 'Feeder 1',
    state: 'berthed',
    pos: { x: 1000, z: -2000 },
    heading: 0.4,
    hatches,
  } as unknown as ShipView; // only what the layer reads
}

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

/** World positions of the containers drawn on board (the visible meshes in the ship's group). */
function onBoard(root: THREE.Object3D): THREE.Vector3[] {
  root.updateMatrixWorld(true);
  const out: THREE.Vector3[] = [];
  root.traverse((o) => {
    if (!(o instanceof THREE.InstancedMesh) || !o.visible) return;
    for (let i = 0; i < o.count; i++) {
      const m = new THREE.Matrix4();
      o.getMatrixAt(i, m);
      out.push(new THREE.Vector3().setFromMatrixPosition(m.premultiply(o.matrixWorld)));
    }
  });
  return out;
}

describe('containers on board', () => {
  it('stand in their slots, sail with the ship, and show in the hold only with its cover off', () => {
    const shipLayer = createShipLayer();
    shipLayer.setWorld([feeder], lines.lines);
    const layer = createContainerLayer(() => false, shipLayer.cargoHost);
    const deckTier = feeder.stowage.hold.tiers + 1;
    const list = [
      container(1, 40, { at: 'ship', shipId: 7, bay: 2, row: 4, tier: deckTier }),
      container(2, 20, { at: 'ship', shipId: 7, bay: 5, row: 3, tier: 1 }),
    ];
    layer.reset({
      containerSpec: spec,
      shippingLines: lines.lines,
      yardBlocks: [],
      containers: list,
    } as unknown as FullState);
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 5000, 0);
    const closed = Array.from({ length: feeder.stowage.bays40 }, () => ({
      state: 'closed' as const,
      pos: null,
      heading: null,
      level: 0,
      craneId: null,
    }));
    shipLayer.push([shipView(closed)], 0);
    shipLayer.update(0, camera, false);
    layer.update(camera, false);

    // The deck container: in its slot, turned and moved with the ship, lowered by the draft.
    const frame = shipLayer.cargoHost.frameOf(7)!;
    frame.updateMatrixWorld(true);
    const local = (bay: number, row: number, tier: number, size: 20 | 40, deck: boolean) => {
      const p = slotXZ(feeder, bay, row, tier, size);
      return new THREE.Vector3(p.x, stowBaseY(feeder, deck)!, p.z).applyMatrix4(frame.matrixWorld);
    };
    let at = onBoard(shipLayer.object);
    expect(at).toHaveLength(1);
    expect(at[0]!.distanceTo(local(2, 4, deckTier, 40, true))).toBeLessThan(0.001);

    // The cover of 40 ft bay 2 comes off: the hold container shows.
    const open = closed.map((h, p) =>
      p === 2 ? { ...h, state: 'onQuay' as const, pos: { x: 900, z: -1980 }, heading: 0.4 } : h,
    );
    shipLayer.push([shipView(open)], 50);
    shipLayer.update(100, camera, false);
    layer.update(camera, false);
    at = onBoard(shipLayer.object);
    expect(at).toHaveLength(2);
    expect(at.some((p) => p.distanceTo(local(5, 3, 1, 20, false)) < 0.001)).toBe(true);

    // It is lifted off: only the deck one is left.
    layer.applyChanges([{ type: 'move', id: 2, loc: { at: 'unit', unitId: 99 } }]);
    layer.update(camera, false);
    expect(onBoard(shipLayer.object)).toHaveLength(1);
  });
});
