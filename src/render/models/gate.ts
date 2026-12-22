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
// - LOD0: the asphalt slab with low curbs along both long sides (no
//   walls), one light wing canopy across all lanes balanced on a single
//   tapered pillar on the middle island (a spine under it along the gate),
//   lights under it over each lane, the islands with glass booths (but the
//   pillar's), a barrier in each lane just past its booth (its arm raised,
//   so trucks pass under the canopy), and faded white paint: a stop line
//   at each barrier and an arrow at both ends of each lane;
// - LOD1: the slab, curbs, canopy, spine, pillar, islands, and booths.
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

/** A box narrowing from a base (half sizes bx, bz) at y0 to a top (tx, tz) at y1, at (x, z). */
function taperedPost(
  x: number,
  z: number,
  y0: number,
  y1: number,
  base: [number, number],
  tip: [number, number],
  color: number,
): THREE.BufferGeometry {
  const s = new Surface(color);
  const at = (h: [number, number], y: number, i: number): Vec3 => {
    const sx = i === 0 || i === 3 ? -1 : 1;
    const sz = i < 2 ? -1 : 1;
    return [x + sx * h[0], y, z + sz * h[1]];
  };
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    const mid = [
      (at(base, y0, i)[0] + at(base, y0, j)[0]) / 2 - x,
      0,
      (at(base, y0, i)[2] + at(base, y0, j)[2]) / 2 - z,
    ] as Vec3;
    s.quad(at(base, y0, i), at(base, y0, j), at(tip, y1, j), at(tip, y1, i), mid);
  }
  return s.geometry();
}

/**
 * The canopy: one thin wing across the whole gate, from x0 to x1 along it,
 * out to ±half across. Its underside rises from bottom (over the middle)
 * by rise at the edges, and it thins from middleM to edgeM, so it reads
 * as a light slab balanced on the one pillar in the middle.
 */
function wingRoof(
  x0: number,
  x1: number,
  half: number,
  bottom: number,
  g: StructureModelsData['gate']['canopy'],
  color: number,
): THREE.BufferGeometry {
  const s = new Surface(color);
  const lo = (z: number) => bottom + (g.riseM * Math.abs(z)) / half;
  const hi = (z: number) => lo(z) + g.middleM - ((g.middleM - g.edgeM) * Math.abs(z)) / half;
  for (const side of [-1, 1]) {
    const z = side * half;
    // Underside and top, middle to edge.
    s.quad([x0, lo(0), 0], [x1, lo(0), 0], [x1, lo(z), z], [x0, lo(z), z], [0, -1, 0]);
    s.quad([x0, hi(0), 0], [x1, hi(0), 0], [x1, hi(z), z], [x0, hi(z), z], [0, 1, 0]);
    // The thin edge along the gate.
    s.quad([x0, lo(z), z], [x1, lo(z), z], [x1, hi(z), z], [x0, hi(z), z], [0, 0, side]);
    // Both ends, across.
    for (const [x, out] of [
      [x0, -1],
      [x1, 1],
    ] as const) {
      s.quad([x, lo(0), 0], [x, lo(z), z], [x, hi(z), z], [x, hi(0), 0], [out, 0, 0]);
    }
  }
  return s.geometry();
}

/**
 * The gate model for a gate of lengthM x widthM: a light wing canopy on a
 * single pillar in the middle (on the middle island), low curbs along both
 * sides instead of walls, islands with glass booths and barriers.
 */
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
  const lanes = gateLanes(size.widthM, g.laneM);
  const islands = lanes.slice(1).map((l) => l.z0);
  // The pillar stands on the island nearest the middle (or at a side, with one lane).
  const pillarZ =
    islands.length > 0
      ? islands.reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a))
      : -hw + g.pillar.baseM / 2;
  const islandL = Math.max(g.booth.lengthM, size.lengthM - 2 * g.island.insetM);
  const roofL = Math.min(size.lengthM, g.canopy.lengthM);
  const roofHalf = hw + g.canopy.overhangM;
  const build = (near: boolean) => {
    const parts: THREE.BufferGeometry[] = [];
    parts.push(box([-hl, road - levels.roadSlabM, -hw], [hl, road, hw], C.asphalt, ['ny']));
    // Low curbs along both long sides.
    const t = g.curb.thicknessM;
    for (const z of [-hw + t / 2, hw - t / 2]) {
      parts.push(
        box([-hl, road, z - t / 2], [hl, road + g.curb.heightM, z + t / 2], C.concreteLight),
      );
    }
    // The canopy, and under it a spine along the gate over the pillar.
    parts.push(wingRoof(-roofL / 2, roofL / 2, roofHalf, roofBottom, g.canopy, C.roof));
    const sp = g.pillar.spineM / 2;
    parts.push(
      box(
        [-roofL / 2 + 1, roofBottom - sp, pillarZ - sp],
        [roofL / 2 - 1, roofBottom + 0.05, pillarZ + sp],
        C.fascia,
      ),
    );
    // The pillar: slender at the island, wider under the spine.
    const islandTop = road + g.island.heightM;
    const pb = g.pillar.baseM / 2;
    const pt = g.pillar.topM / 2;
    parts.push(
      taperedPost(
        0,
        pillarZ,
        islandTop,
        roofBottom - sp,
        [pb, pb],
        [pt * 1.6, pt],
        C.concreteLight,
      ),
    );
    // Islands, a glass booth on each but the pillar's.
    const iw = g.island.widthM / 2;
    const b = g.booth;
    for (const z of islands) {
      parts.push(
        box([-islandL / 2, road, z - iw], [islandL / 2, islandTop, z + iw], C.concreteLight),
      );
      if (z === pillarZ) continue;
      const bl = b.lengthM / 2;
      const bw = b.widthM / 2;
      const top = islandTop + b.heightM;
      if (near) {
        // A light frame round big panes, a white roof slab.
        parts.push(box([-bl, islandTop, z - bw], [bl, islandTop + 0.9, z + bw], C.booth));
        parts.push(
          box(
            [-bl + 0.05, islandTop + 0.9, z - bw + 0.05],
            [bl - 0.05, top - 0.15, z + bw - 0.05],
            C.window,
          ),
        );
        for (const [x, zz] of [
          [-bl, -bw],
          [bl, -bw],
          [-bl, bw],
          [bl, bw],
        ] as const) {
          const sx = Math.sign(x) * 0.06;
          const sz = Math.sign(zz) * 0.06;
          parts.push(
            box(
              [Math.min(x, x - sx), islandTop + 0.9, Math.min(z + zz, z + zz - sz)],
              [Math.max(x, x - sx), top - 0.15, Math.max(z + zz, z + zz - sz)],
              C.booth,
            ),
          );
        }
        parts.push(
          box([-bl - 0.25, top - 0.15, z - bw - 0.25], [bl + 0.25, top, z + bw + 0.25], C.booth),
        );
      } else {
        parts.push(box([-bl, islandTop, z - bw], [bl, top, z + bw], C.booth));
      }
    }
    if (near) {
      for (const lane of lanes) {
        // A light strip under the canopy over the lane.
        const ly = roofBottom + (g.canopy.riseM * Math.abs(lane.z)) / roofHalf;
        parts.push(
          box(
            [-roofL * 0.35, ly - 0.1, lane.z - 0.3],
            [roofL * 0.35, ly, lane.z + 0.3],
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
          const pt3 = (k: number): Vec3 => [
            bar.x,
            postTop + k * Math.sin(angle),
            bar.postZ + across * k * Math.cos(angle),
          ];
          parts.push(
            beam(pt3(k0), pt3(k1), g.barrier.armM, i % 2 === 0 ? C.barrier : C.barrierBand),
          );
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
