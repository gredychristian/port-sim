// Model: the terminal gate (GDD 4.3.5 and 7.1.4, Task 38), as large as
// rules.json gate says. Sizes of the details from structure-models.json,
// heights from structureLevels.ts.
//
// Built in the gate's own frame: x along it (the way trucks drive
// through; both ends open), z across, y the world height.
// - The lanes: as many as fit its width (structure-models.json
//   gate.laneM, the same lanes the design view draws). Half of them lead
//   in one way, half the other way, keeping left (as on Indonesian
//   roads): the lanes on the game's left of +x (-z here) lead toward +x.
//   Islands split the lanes, with a guard booth in the middle of each.
// - LOD0: the asphalt slab, low walls closing both long sides, a flat
//   canopy on columns (on the walls and the islands) with an edge band
//   and lights under it over each lane, the islands with their booths
//   (windows all round), a barrier in each lane just past its booth (its
//   arm raised, so trucks pass under the canopy), and faded white paint: a
//   stop line at each barrier and an arrow at both ends of each lane;
// - LOD1: the slab, walls, canopy, columns, islands, and booths.
import * as THREE from 'three';
import type { StructureModelsData } from '../../shared/types';
import { STRUCTURE_MODEL as C } from '../palette';
import { beam, merge, Surface, type BoxFace, type Vec3 } from './build';
import { PAINT_LIFT_M, paint } from './quay';
import type { StructureModel } from './structureDetails';
import type { StructureLevels } from './structureLevels';

const box = (min: Vec3, max: Vec3, color: number, skip: readonly BoxFace[] = []) =>
  new Surface(color).box(min, max, skip).geometry();

/** One lane of a gate: its middle and edges across (z), and the way it leads along x. */
export interface GateLane {
  z: number;
  z0: number;
  z1: number;
  way: 1 | -1;
}

/** The lanes of a gate widthM wide (keeping left: those on -z lead toward +x). */
export function gateLanes(widthM: number, laneM: number): GateLane[] {
  const n = Math.max(1, Math.round(widthM / laneM));
  const w = widthM / n;
  return Array.from({ length: n }, (_, i) => {
    const z0 = -widthM / 2 + i * w;
    const z = z0 + w / 2;
    return { z, z0, z1: z0 + w, way: z < 0 ? 1 : -1 };
  });
}

/** Where a lane's barrier stands and how long its arm is (the raised arm stays under the canopy). */
export function gateBarrier(
  lane: GateLane,
  spec: StructureModelsData['gate'],
  levels: StructureLevels,
): { x: number; postZ: number; armM: number; topY: number } {
  const g = spec;
  const islandHalf = g.island.widthM / 2;
  // The post on the island beside the lane (inside the gate there is always one, or a wall).
  const toward = lane.z < 0 ? 1 : -1; // the side nearer the middle
  const edge = toward > 0 ? lane.z1 : lane.z0;
  const postZ = edge - toward * (g.barrier.postM / 2 + 0.05);
  const roadTop = levels.roadTopY;
  const clear = levels.landY + g.canopy.clearM - 0.2;
  const sin = Math.sin((g.barrier.openDeg * Math.PI) / 180);
  const room = (clear - roadTop - g.barrier.postHeightM) / Math.max(sin, 0.1);
  const armM = Math.max(0.5, Math.min(lane.z1 - lane.z0 - 2 * islandHalf, room));
  const x = lane.way * (g.booth.lengthM / 2 + 1);
  return { x, postZ, armM, topY: roadTop + g.barrier.postHeightM + armM * sin };
}

/** The gate model for a gate of lengthM x widthM. */
export function buildGateModel(
  size: { lengthM: number; widthM: number },
  spec: StructureModelsData,
  levels: StructureLevels,
): StructureModel {
  const g = spec.gate;
  const hl = size.lengthM / 2;
  const hw = size.widthM / 2;
  const road = levels.roadTopY;
  const roofBottom = levels.landY + g.canopy.clearM;
  const roofTop = roofBottom + g.canopy.depthM;
  const lanes = gateLanes(size.widthM, g.laneM);
  const islands = lanes.slice(1).map((l) => l.z0);
  const islandL = Math.max(g.booth.lengthM, size.lengthM - 2 * g.island.insetM);
  const col = g.canopy.columnM / 2;
  const build = (near: boolean) => {
    const parts: THREE.BufferGeometry[] = [];
    parts.push(box([-hl, road - levels.roadSlabM, -hw], [hl, road, hw], C.asphalt, ['ny']));
    // Walls along both long sides, and a column at each of their ends.
    const t = g.wall.thicknessM;
    for (const z of [-hw + t / 2, hw - t / 2]) {
      parts.push(
        box([-hl, road, z - t / 2], [hl, road + g.wall.heightM, z + t / 2], C.concreteLight),
      );
      for (const x of [-hl + col, hl - col]) {
        parts.push(box([x - col, road, z - col], [x + col, roofBottom, z + col], C.concreteLight));
      }
    }
    // The canopy and its edge band.
    parts.push(box([-hl, roofBottom, -hw], [hl, roofTop, hw], C.roof));
    const f = 0.15;
    const fy0 = roofBottom - g.canopy.fasciaM / 2;
    const fy1 = roofTop + 0.1;
    parts.push(box([-hl - f, fy0, -hw - f], [hl + f, fy1, -hw], C.fascia));
    parts.push(box([-hl - f, fy0, hw], [hl + f, fy1, hw + f], C.fascia));
    parts.push(box([-hl - f, fy0, -hw], [-hl, fy1, hw], C.fascia));
    parts.push(box([hl, fy0, -hw], [hl + f, fy1, hw], C.fascia));
    // Islands with a booth and two columns each.
    const iw = g.island.widthM / 2;
    const b = g.booth;
    for (const z of islands) {
      const islandTop = road + g.island.heightM;
      parts.push(
        box([-islandL / 2, road, z - iw], [islandL / 2, islandTop, z + iw], C.concreteLight),
      );
      parts.push(
        box(
          [-b.lengthM / 2, islandTop, z - b.widthM / 2],
          [b.lengthM / 2, islandTop + b.heightM, z + b.widthM / 2],
          C.booth,
        ),
      );
      for (const x of [-islandL / 2 + col + 0.3, islandL / 2 - col - 0.3]) {
        parts.push(
          box([x - col, islandTop, z - col], [x + col, roofBottom, z + col], C.concreteLight),
        );
      }
      if (near) {
        // Windows all round the booth, and a little roof over it.
        const wy0 = islandTop + b.heightM * 0.45;
        const wy1 = islandTop + b.heightM - 0.3;
        const bl = b.lengthM / 2;
        const bw = b.widthM / 2;
        parts.push(box([-bl + 0.2, wy0, z - bw - 0.03], [bl - 0.2, wy1, z - bw], C.window));
        parts.push(box([-bl + 0.2, wy0, z + bw], [bl - 0.2, wy1, z + bw + 0.03], C.window));
        parts.push(box([-bl - 0.03, wy0, z - bw + 0.15], [-bl, wy1, z + bw - 0.15], C.window));
        parts.push(box([bl, wy0, z - bw + 0.15], [bl + 0.03, wy1, z + bw - 0.15], C.window));
        parts.push(
          box(
            [-bl - 0.2, islandTop + b.heightM, z - bw - 0.2],
            [bl + 0.2, islandTop + b.heightM + 0.12, z + bw + 0.2],
            C.fascia,
          ),
        );
      }
    }
    if (near) {
      for (const lane of lanes) {
        // A light strip under the canopy over the lane.
        parts.push(
          box(
            [-hl * 0.7, roofBottom - 0.1, lane.z - 0.3],
            [hl * 0.7, roofBottom, lane.z + 0.3],
            C.lampGlass,
          ),
        );
        // The barrier: a post on the island, the arm raised across the lane.
        const bar = gateBarrier(lane, g, levels);
        const p = g.barrier.postM / 2;
        const postTop = road + g.barrier.postHeightM;
        parts.push(
          box([bar.x - p, road, bar.postZ - p], [bar.x + p, postTop, bar.postZ + p], C.steel),
        );
        const angle = (g.barrier.openDeg * Math.PI) / 180;
        const across = lane.z < 0 ? -1 : 1; // from the post out over the lane
        const bands = 5;
        for (let i = 0; i < bands; i++) {
          const k0 = (bar.armM * i) / bands;
          const k1 = (bar.armM * (i + 1)) / bands;
          const pt = (k: number): Vec3 => [
            bar.x,
            postTop + k * Math.sin(angle),
            bar.postZ + across * k * Math.cos(angle),
          ];
          parts.push(beam(pt(k0), pt(k1), g.barrier.armM, i % 2 === 0 ? C.barrier : C.barrierBand));
        }
        // Paint: a stop line at the barrier, an arrow at both ends of the lane.
        const sx = bar.x - lane.way * (g.barrier.postM + g.stopLineM);
        const y = road + PAINT_LIFT_M;
        parts.push(
          paint(sx - g.stopLineM / 2, sx + g.stopLineM / 2, lane.z0 + iw, lane.z1 - iw, y, C.paint),
        );
        const arrow = new Surface(C.paint);
        const aw = Math.min(1, (lane.z1 - lane.z0) / 4);
        // Along the lane's way (s = x * way): one arrow just inside each open end.
        for (const along of [-hl + 5, hl - 1]) {
          const tip = lane.way * along;
          const neck = tip - lane.way * 1.6;
          const tail = tip - lane.way * 4;
          arrow.tri([tip, y, lane.z], [neck, y, lane.z - aw], [neck, y, lane.z + aw], [0, 1, 0]);
          arrow.quad(
            [neck, y, lane.z - 0.15],
            [tail, y, lane.z - 0.15],
            [tail, y, lane.z + 0.15],
            [neck, y, lane.z + 0.15],
            [0, 1, 0],
          );
        }
        parts.push(arrow.geometry());
      }
    }
    return merge(parts);
  };
  return { lod0: build(true), lod1: build(false), details: [] };
}
