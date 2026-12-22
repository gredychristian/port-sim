// The units on a carrier's deck (GDD 3.5.4.2, render/models/deckCargo.ts):
// a whole batch (6 RTGs, 4 HMCs) fits the stand-in's deck without
// overlapping, and the ships layer draws one unit per unit still on board,
// the row shrinking from the bow as they go ashore.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import equipmentJson from '../src/data/equipment.json';
import shipsJson from '../src/data/ships.json';
import { createShipLayer, standInDeck } from '../src/render/layers/ships';
import { buildDeckModel, deckSlots, DECK_GAP_M } from '../src/render/models/deckCargo';
import { triangleCount } from '../src/render/models/build';
import type { ShipView } from '../src/shared/protocol';
import type { EquipmentData, ShipClass } from '../src/shared/types';

const equipment = equipmentJson as EquipmentData;
const carrierClass = (shipsJson as unknown as { carrier: ShipClass }).carrier;
const item = (id: string) => equipment.items.find((i) => i.id === id)!;

describe('units on a carrier deck', () => {
  for (const id of ['rtg-6-1', 'hmc-lhm-420']) {
    it(`a full batch of ${id} fits the deck, nose to tail at most ${DECK_GAP_M} m apart`, () => {
      const it = item(id);
      const model = buildDeckModel(it)!;
      expect(model).not.toBeNull();
      expect(triangleCount(model.lod1)).toBeLessThan(triangleCount(model.lod0));
      const n = it.delivery.batch;
      const deck = standInDeck(carrierClass);
      const slots = deckSlots(deck.from, deck.to, n, model);
      expect(slots).toHaveLength(n);
      for (let i = 0; i < n; i++) {
        expect(slots[i]! + model.minX).toBeGreaterThanOrEqual(deck.from - 1e-6);
        expect(slots[i]! + model.maxX).toBeLessThanOrEqual(deck.to + 1e-6);
        if (i > 0) {
          const gap = slots[i]! + model.minX - (slots[i - 1]! + model.maxX);
          expect(gap).toBeGreaterThanOrEqual(-1e-6);
          expect(gap).toBeLessThanOrEqual(DECK_GAP_M + 1e-6);
        }
      }
    });
  }

  it('draws one unit per unit still on board, the bow one going first', () => {
    const layer = createShipLayer();
    layer.setWorld([carrierClass], [], equipment.items);
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 5000, 0);
    const view = (count: number) =>
      ({
        id: 3,
        classId: carrierClass.id,
        lineId: 'none',
        name: 'Kapal 1',
        state: 'berthed',
        pos: { x: 0, z: -1000 },
        heading: 0,
        hatches: [],
        cargo: { equipmentId: 'rtg-6-1', count, total: 6, nextAt: null, held: null },
      }) as unknown as ShipView;
    const drawn = () => {
      const meshes: THREE.InstancedMesh[] = [];
      layer.object.traverse((o) => {
        if (o instanceof THREE.InstancedMesh && o.visible) meshes.push(o);
      });
      expect(meshes).toHaveLength(1); // one LOD at a time
      const m = meshes[0]!;
      return Array.from({ length: m.count }, (_, i) => {
        const at = new THREE.Matrix4();
        m.getMatrixAt(i, at);
        return new THREE.Vector3().setFromMatrixPosition(at).x;
      });
    };
    layer.push([view(6)], 0);
    layer.update(0, camera, false);
    const full = drawn();
    expect(full).toHaveLength(6);
    // The cargo block of the stand-in is hidden: the units are drawn instead.
    let boxes = 0;
    layer.object.traverse((o) => {
      if (o instanceof THREE.Mesh && !(o instanceof THREE.InstancedMesh) && o.visible) boxes++;
    });
    expect(boxes).toBe(2); // hull and deckhouse

    layer.push([view(4)], 50);
    layer.update(100, camera, false);
    expect(drawn()).toEqual(full.slice(0, 4)); // the two bow ones are gone, the rest stay put
    layer.dispose();
  });
});
