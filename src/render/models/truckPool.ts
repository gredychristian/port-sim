// Model: a truck pool (GDD 3.5.1, TruckPoolShape), a plain paved lot where
// the terminal trucks wait, as large as the player drew it.
//
// Built in the pool's own frame: x along it (+x the front, where trucks
// drive out), z across, y the world height. The slots come from
// shared/truckPool.ts, the same the sim parks the trucks in.
// - LOD0: the asphalt slab with a low kerb round it, a white line between
//   the lanes, a short stop line at the front of each slot, and an arrow
//   at the front of each lane pointing the way out;
// - LOD1: the slab and the kerb.
import * as THREE from 'three';
import { poolLayout } from '../../shared/truckPool';
import type { TruckPoolRules } from '../../shared/types';
import { STRUCTURE_MODEL as C } from '../palette';
import { merge, Surface, type Vec3 } from './build';
import { PAINT_LIFT_M, paint } from './quay';
import type { StructureModel } from './structureDetails';
import type { StructureLevels } from './structureLevels';

const KERB_M = 0.3; // wide and high
const LINE_M = 0.15; // painted lines

const box = (min: Vec3, max: Vec3, color: number) => new Surface(color).box(min, max).geometry();

export function buildTruckPoolModel(
  size: { lengthM: number; widthM: number },
  rules: TruckPoolRules,
  truckLengthM: number,
  levels: StructureLevels,
): StructureModel {
  const hl = size.lengthM / 2;
  const hw = size.widthM / 2;
  const top = levels.yardTopY;
  const { lanes, perLane, laneM } = poolLayout(size, rules, truckLengthM);
  const build = (near: boolean) => {
    const parts: THREE.BufferGeometry[] = [];
    parts.push(box([-hl, top - levels.yardSlabM, -hw], [hl, top, hw], C.asphalt));
    // The kerb round the lot.
    for (const z of [-hw, hw - KERB_M]) {
      parts.push(box([-hl, top, z], [hl, top + KERB_M, z + KERB_M], C.concreteLight));
    }
    for (const x of [-hl, hl - KERB_M]) {
      parts.push(
        box([x, top, -hw + KERB_M], [x + KERB_M, top + KERB_M, hw - KERB_M], C.concreteLight),
      );
    }
    if (near && lanes > 0) {
      const y = top + PAINT_LIFT_M;
      const z0 = -hw + rules.edgeM;
      const x1 = hl - rules.edgeM; // the front of the slots
      const x0 = x1 - perLane * truckLengthM - Math.max(0, perLane - 1) * rules.gapM;
      // Lines between the lanes and along both outer lanes.
      for (let i = 0; i <= lanes; i++) {
        const z = z0 + i * laneM;
        parts.push(paint(x0, x1, z - LINE_M / 2, z + LINE_M / 2, y, C.paint));
      }
      const arrow = new Surface(C.paint);
      for (let lane = 0; lane < lanes; lane++) {
        const zc = z0 + (lane + 0.5) * laneM;
        const half = laneM / 2 - 0.4;
        // A stop line at the front of each slot.
        for (let k = 0; k < perLane; k++) {
          const xf = x1 - k * (truckLengthM + rules.gapM);
          parts.push(paint(xf - LINE_M, xf, zc - half, zc + half, y, C.paint));
        }
        // An arrow at the lane's front end, pointing out (+x).
        const tip = x1 - 0.6;
        const neck = tip - 1.4;
        const tail = tip - 3.5;
        const aw = Math.min(0.9, laneM / 4);
        arrow.tri([tip, y, zc], [neck, y, zc - aw], [neck, y, zc + aw], [0, 1, 0]);
        arrow.quad(
          [neck, y, zc - 0.15],
          [tail, y, zc - 0.15],
          [tail, y, zc + 0.15],
          [neck, y, zc + 0.15],
          [0, 1, 0],
        );
      }
      parts.push(arrow.geometry());
    }
    return merge(parts);
  };
  return { lod0: build(true), lod1: build(false), details: [] };
}
