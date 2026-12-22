// The units a carrier brings (GDD 3.5.4.2), drawn whole on its deck: the
// real HMC or RTG model, posed for the sea trip and baked into one static
// geometry per LOD, so all the units of a ship are one InstancedMesh per
// LOD (render/layers/ships.ts).
//
// HMC: the boom at its steepest along the ship, the spreader up under its
// tip. RTG: its own footprint span, the trolley in the middle, the
// spreader high; it travels along the ship, its legs over the sides like
// on a real heavy-lift ship.
//
// deckSlots() lines the units up along the deck, from the stern to the
// bow, with up to 2 m between them, and the row in the middle of the deck.
import * as THREE from 'three';
import type { EquipmentItem } from '../../shared/types';
import { merge, type ModelLods } from './build';
import { buildHmcModel, hasHmcModel, poseHmc } from './hmc';
import { buildRtgModel, hasRtgModel, poseRtg } from './rtg';

/** The most room left between two units on the deck, m. */
export const DECK_GAP_M = 2;

/** A unit for the deck: two static geometries and its length along x (bounds from the pivot). */
export interface DeckModel {
  lod0: THREE.BufferGeometry;
  lod1: THREE.BufferGeometry;
  minX: number;
  maxX: number;
}

/** True when the mesh lies under a group named lod0 or lod1 other than `lod`. */
function otherLod(o: THREE.Object3D, lod: 0 | 1): boolean {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) {
    if (p.name === 'lod0' || p.name === 'lod1') return p.name !== `lod${lod}`;
  }
  return false;
}

/** Turns each triangle around (for a mirrored part, so its faces stay outward). */
function flipWinding(g: THREE.BufferGeometry): void {
  for (const attr of Object.values(g.attributes)) {
    const a = attr as THREE.BufferAttribute;
    for (let i = 0; i + 2 < a.count; i += 3) {
      for (let k = 0; k < a.itemSize; k++) {
        const v1 = a.getComponent(i + 1, k);
        a.setComponent(i + 1, k, a.getComponent(i + 2, k));
        a.setComponent(i + 2, k, v1);
      }
    }
  }
}

/** One geometry per LOD of the posed model with its parts, in the model's frame. Frees the model. */
export function bakeModel(lods: ModelLods): [THREE.BufferGeometry, THREE.BufferGeometry] {
  const root = new THREE.Group();
  const near = new THREE.Mesh(lods.lod0);
  near.name = 'lod0';
  const far = new THREE.Mesh(lods.lod1);
  far.name = 'lod1';
  root.add(near, far);
  for (const p of Object.values(lods.parts ?? {})) if (p.parent === null) root.add(p);
  root.updateMatrixWorld(true);
  const bake = (lod: 0 | 1) => {
    const parts: THREE.BufferGeometry[] = [];
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || otherLod(o, lod)) return;
      const src = o.geometry as THREE.BufferGeometry;
      const g = src.index ? src.toNonIndexed() : src.clone();
      for (const name of Object.keys(g.attributes)) {
        if (name !== 'position' && name !== 'normal' && name !== 'color') g.deleteAttribute(name);
      }
      g.applyMatrix4(o.matrixWorld);
      if (o.matrixWorld.determinant() < 0) flipWinding(g);
      parts.push(g);
    });
    return merge(parts);
  };
  const baked: [THREE.BufferGeometry, THREE.BufferGeometry] = [bake(0), bake(1)];
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    geometries.add(o.geometry as THREE.BufferGeometry);
    const m = o.material as THREE.Material | THREE.Material[];
    for (const x of Array.isArray(m) ? m : [m]) materials.add(x);
  });
  for (const g of geometries) g.dispose();
  for (const m of materials) m.dispose();
  return baked;
}

/** The deck model of an item, or null when it has no model (the stand-in cargo box is drawn). */
export function buildDeckModel(item: EquipmentItem): DeckModel | null {
  let baked: [THREE.BufferGeometry, THREE.BufferGeometry];
  if (hasHmcModel(item)) {
    const lods = buildHmcModel(item);
    poseHmc(lods.parts ?? {}, item, { slew: 0, radius: 0, hookY: 1000, yaw: 0, size: 20 });
    baked = bakeModel(lods);
  } else if (hasRtgModel(item)) {
    const lods = buildRtgModel(item, item.footprint.widthM);
    poseRtg(lods.parts ?? {}, item, lods.layout, {
      trolleyZ: 0,
      hookY: item.rtgModel.liftHeightM,
      yaw: 0,
      size: 20,
    });
    baked = bakeModel(lods);
  } else {
    return null;
  }
  const box = baked[0].boundingBox!.clone().union(baked[1].boundingBox!);
  return { lod0: baked[0], lod1: baked[1], minX: box.min.x, maxX: box.max.x };
}

/**
 * Where each of n units stands on a deck from x = from to x = to (the
 * model's pivot x, from the stern): up to DECK_GAP_M apart, the row in the
 * middle of the deck. Units that do not fit stand nose to tail from `from`.
 */
export function deckSlots(
  from: number,
  to: number,
  n: number,
  model: { minX: number; maxX: number },
): number[] {
  const len = model.maxX - model.minX;
  const room = to - from;
  const gap = n > 1 ? Math.max(0, Math.min(DECK_GAP_M, (room - n * len) / (n - 1))) : 0;
  const row = n * len + (n - 1) * gap;
  const start = from + Math.max(0, (room - row) / 2);
  return Array.from({ length: n }, (_, i) => start + i * (len + gap) - model.minX);
}
