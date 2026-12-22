// Model: rubber-tyred gantry crane, RTG (GDD 3.5 and 7.1, Task 37).
//
// Built along +x (the RTG's travel, along its yard block), y up from the
// ground, z across the block; the pivot is the middle between its legs on
// the ground. Every size comes from src/data/equipment.json (the item's
// footprint and rtgModel); its span, leg to leg, comes from the block it
// works in (shared/yardMachines.ts rtgSpanM: over the truck and all the
// rows), so a model is built for a span (the movers layer keeps one per
// span).
//
// The geometry (lod0 / lod1) is the gantry, which moves as a whole along
// the block (the object's position):
// - LOD0: two sills along the travel on rubber tyres (two at each
//   corner), four legs, the top beams along each side with braces between
//   the legs, two girders across with the trolley rails on them, a
//   ladder, and the engine house on the far sill;
// - LOD1: sills, legs, top beams, girders, and the engine as boxes, a
//   block for each pair of tyres.
//
// The moving parts (docs/architecture.md "Model 3D prosedural" 7), each
// a group with an 'lod0' and an 'lod1' child:
// - trolley: runs across on the girders (position.z), with the cabin
//   hanging beside the girder under it;
// - hoist: the ropes from the trolley down to the headblock (scale.y =
//   their length);
// - spreader: hangs on the ropes, its bottom at the hook height, turned to
//   the load's yaw, telescoping to 20 ft or 40 ft (models/spreader.ts).
// poseRtg() sets them from one pose: trolley across, hook height, yaw, and
// spreader length. The sim plans it (sim/yardWork.ts), the movers layer
// (layers/yardMachines.ts) and the gallery draw it.
import * as THREE from 'three';
import type { ContainerSize, EquipmentItem, RtgModelSpec } from '../../shared/types';
import { RTG } from '../palette';
import {
  beam,
  colorBox as box,
  lodPair,
  merge,
  modelMaterial,
  tyre,
  type ModelLods,
} from './build';
import { buildSpreader, setSpreaderSize } from './spreader';

/** An item with what the model needs. */
export type RtgItem = EquipmentItem & { rtgModel: RtgModelSpec };

export function hasRtgModel(item: EquipmentItem): item is RtgItem {
  return item.kind === 'rtg' && item.rtgModel !== undefined;
}

/** Where the main pieces of an RTG of a span are (meters, in the model's frame). */
export interface RtgLayout {
  lengthM: number; // along the travel (the footprint's length)
  spanM: number; // leg middle to leg middle
  minZ: number; // the far side: the engine house sticks out past the leg
  maxZ: number; // the near side (the truck's)
  sillY0: number;
  sillY1: number;
  legX: number; // the legs' middles, along the travel
  girderY0: number; // bottom of the girders
  girderY1: number;
  trolleyY: number; // bottom of the trolley, on its rails
  heightM: number; // top of the trolley
}

/** The trolley rails on the girders, this tall. */
const RAIL_M = 0.2;
/** Room between the top of the spreader at its highest and the girders. */
const GIRDER_CLEAR_M = 0.6;
/** Height of the top beams along each side, under the girders. */
const TOP_BEAM_M = 1.2;
/** The ladder stands out this far from a leg's outer side (LOD0). */
const LADDER_M = 0.15;

export function rtgLayout(item: RtgItem, spanM: number): RtgLayout {
  const m = item.rtgModel;
  const half = spanM / 2;
  const sillY0 = m.wheel.diameterM * 0.75;
  const sillY1 = sillY0 + m.sill.heightM;
  const girderY0 = m.liftHeightM + m.spreader.heightM + m.spreader.headblockM + GIRDER_CLEAR_M;
  const girderY1 = girderY0 + m.girder.depthM;
  const trolleyY = girderY1 + RAIL_M;
  const engineOut = m.engine.widthM - m.leg.widthM / 2;
  return {
    lengthM: item.footprint.lengthM,
    spanM,
    minZ: -half - Math.max(m.leg.widthM / 2 + LADDER_M, m.sill.widthM / 2, engineOut),
    maxZ: half + Math.max(m.leg.widthM / 2 + LADDER_M, m.sill.widthM / 2),
    sillY0,
    sillY1,
    legX: item.footprint.lengthM / 2 - m.leg.depthM / 2 - 0.3,
    girderY0,
    girderY1,
    trolleyY,
    heightM: trolleyY + m.trolley.heightM,
  };
}

/** The gantry: sills, tyres, legs, top beams, girders, engine house. */
function gantry(item: RtgItem, l: RtgLayout, near: boolean): THREE.BufferGeometry {
  const m = item.rtgModel;
  const hl = l.lengthM / 2;
  const half = l.spanM / 2;
  const lw = m.leg.widthM / 2;
  const ld = m.leg.depthM / 2;
  const r = m.wheel.diameterM;
  const parts: THREE.BufferGeometry[] = [];
  for (const sz of [-1, 1]) {
    const z0 = sz * half;
    parts.push(
      box(
        [-hl, l.sillY0, z0 - m.sill.widthM / 2],
        [hl, l.sillY1, z0 + m.sill.widthM / 2],
        RTG.sill,
      ),
    );
    for (const sx of [-1, 1]) {
      const x = sx * l.legX;
      parts.push(box([x - ld, l.sillY1, z0 - lw], [x + ld, l.girderY0, z0 + lw], RTG.frame));
      // Two tyres at each corner, along the travel.
      const xs = [sx * (hl - r / 2 - 0.1), sx * (hl - 1.5 * r - 0.25)];
      if (near) {
        for (const wx of xs) {
          parts.push(...tyre(wx, z0, r, m.wheel.widthM, RTG.tyre, RTG.rim, true));
        }
      } else {
        const w = m.wheel.widthM / 2;
        parts.push(
          box(
            [Math.min(...xs) - r / 2, 0, z0 - w],
            [Math.max(...xs) + r / 2, l.sillY0, z0 + w],
            RTG.tyre,
          ),
        );
      }
    }
    // The top beam along the side, the girders rest on it.
    parts.push(
      box(
        [-l.legX - ld, l.girderY0 - TOP_BEAM_M, z0 - lw],
        [l.legX + ld, l.girderY0, z0 + lw],
        RTG.frame,
      ),
    );
    if (near) {
      // A tie halfway up and braces in a K between the legs.
      const mid = (l.sillY1 + l.girderY0) / 2;
      parts.push(
        box([-l.legX, mid - 0.35, z0 - lw * 0.7], [l.legX, mid + 0.35, z0 + lw * 0.7], RTG.frame),
      );
      for (const sx of [-1, 1]) {
        parts.push(beam([0, l.sillY1, z0], [sx * l.legX, mid, z0], 0.35, RTG.frameDark));
        parts.push(
          beam([sx * l.legX, mid, z0], [0, l.girderY0 - TOP_BEAM_M, z0], 0.35, RTG.frameDark),
        );
      }
      // A ladder up the outer side of a leg.
      const x = l.legX;
      const zo = z0 + sz * lw;
      parts.push(
        box(
          [x - 0.3, l.sillY1, Math.min(zo, zo + sz * LADDER_M)],
          [x + 0.3, l.girderY0, Math.max(zo, zo + sz * LADDER_M)],
          RTG.frameDark,
        ),
      );
    }
  }
  // Two girders across, over both legs; the trolley rails on top.
  const g = m.girder;
  for (const gx of [-1, 1]) {
    const x = (gx * g.gapM) / 2;
    parts.push(
      box(
        [x - g.widthM / 2, l.girderY0, -half - lw],
        [x + g.widthM / 2, l.girderY1, half + lw],
        RTG.frame,
      ),
    );
    if (near) {
      parts.push(
        box(
          [x - 0.1, l.girderY1, -half - lw],
          [x + 0.1, l.girderY1 + RAIL_M, half + lw],
          RTG.frameDark,
        ),
      );
    }
  }
  // The engine house on the far sill, its inner side level with the legs'.
  const e = m.engine;
  const ez1 = -half + lw;
  const ez0 = ez1 - e.widthM;
  parts.push(
    box([-e.lengthM / 2, l.sillY1, ez0], [e.lengthM / 2, l.sillY1 + e.heightM, ez1], RTG.engine),
  );
  if (near) {
    // A radiator grille at its end and an exhaust on top.
    parts.push(
      box(
        [e.lengthM / 2, l.sillY1 + 0.4, ez0 + 0.3],
        [e.lengthM / 2 + 0.05, l.sillY1 + e.heightM - 0.4, ez1 - 0.3],
        RTG.sill,
      ),
    );
    parts.push(
      box(
        [e.lengthM / 2 - 1, l.sillY1 + e.heightM, ez0 + 0.4],
        [e.lengthM / 2 - 0.7, l.sillY1 + e.heightM + 0.8, ez0 + 0.7],
        RTG.rope,
      ),
    );
  }
  return merge(parts);
}

/** The trolley, its bottom at y = 0, with the cabin hanging beside the girder. */
function trolley(item: RtgItem, near: boolean): THREE.BufferGeometry {
  const m = item.rtgModel;
  const t = m.trolley;
  const c = m.cabin;
  const hl = t.lengthM / 2;
  const hw = t.widthM / 2;
  const parts: THREE.BufferGeometry[] = [];
  parts.push(box([-hl, 0.4, -hw], [hl, t.heightM, hw], RTG.trolley));
  // The cabin: beside the girder, under the rails, as wide as the cabin.
  const cx0 = m.girder.gapM / 2 + m.girder.widthM / 2 + 0.15;
  const cx1 = cx0 + c.lengthM;
  const cy1 = -(RAIL_M + m.girder.depthM + 0.3);
  const cy0 = cy1 - c.heightM;
  const cw = c.widthM / 2;
  parts.push(box([cx0, cy0, -cw], [cx1, cy1, cw], RTG.cabin));
  // Its hanger from the trolley.
  parts.push(box([hl - 0.4, 0, -0.3], [cx0 + c.lengthM * 0.6, 0.4, 0.3], RTG.trolley));
  parts.push(
    box([cx0 + c.lengthM * 0.3, cy1, -0.25], [cx0 + c.lengthM * 0.6, 0, 0.25], RTG.trolley),
  );
  if (near) {
    // Wheel frames on the rails, a machinery house on top.
    for (const gx of [-1, 1]) {
      const x = (gx * m.girder.gapM) / 2;
      parts.push(box([x - 0.35, 0, -hw], [x + 0.35, 0.4, hw], RTG.headblock));
    }
    parts.push(
      box([-hl + 0.6, t.heightM, -hw + 0.8], [hl - 1.4, t.heightM + 0.6, hw - 0.8], RTG.frameDark),
    );
    // Windows: the front, the sides, and the floor (the driver looks down).
    const wy0 = cy0 + c.heightM * 0.35;
    const wy1 = cy1 - 0.25;
    parts.push(box([cx1, wy0, -cw + 0.15], [cx1 + 0.05, wy1, cw - 0.15], RTG.window));
    for (const sz of [-1, 1]) {
      const z = sz * cw;
      parts.push(
        box(
          [cx0 + 0.25, wy0, Math.min(z, z + sz * 0.05)],
          [cx1 - 0.2, wy1, Math.max(z, z + sz * 0.05)],
          RTG.window,
        ),
      );
    }
    parts.push(box([cx0 + 0.3, cy0 - 0.05, -cw + 0.3], [cx1 - 0.3, cy0, cw - 0.3], RTG.window));
  }
  return merge(parts);
}

/** Ropes from 0 down to -1 (the part is scaled to their length). */
function ropes(near: boolean): THREE.BufferGeometry {
  const t = 0.1;
  const at: [number, number][] = near
    ? [
        [-0.6, -0.45],
        [-0.6, 0.45],
        [0.6, -0.45],
        [0.6, 0.45],
      ]
    : [[0, 0]];
  return merge(
    at.map(([x, z]) => box([x - t / 2, -1, z - t / 2], [x + t / 2, 0, z + t / 2], RTG.rope)),
  );
}

/** The RTG model of an item, for a span leg to leg (from its block). */
export function buildRtgModel(item: RtgItem, spanM: number): ModelLods & { layout: RtgLayout } {
  const layout = rtgLayout(item, spanM);
  const material = modelMaterial();
  const mesh = (g: THREE.BufferGeometry) => new THREE.Mesh(g, material);
  const trolleyPart = lodPair('trolley', mesh(trolley(item, true)), mesh(trolley(item, false)));
  const hoist = lodPair('hoist', mesh(ropes(true)), mesh(ropes(false)));
  const s = item.rtgModel.spreader;
  const spreader = buildSpreader(
    { heightM: s.heightM, headblockM: s.headblockM, color: RTG.spreader, headColor: RTG.headblock },
    material,
  );
  const lods = {
    lod0: gantry(item, layout, true),
    lod1: gantry(item, layout, false),
    parts: { trolley: trolleyPart, hoist, spreader } as Record<string, THREE.Object3D>,
    layout,
  };
  poseRtg(lods.parts, item, layout, {
    trolleyZ: 0,
    hookY: item.rtgModel.liftHeightM * 0.75,
    yaw: 0,
    size: 40,
  });
  return lods;
}

/** A pose of the RTG, relative to its own heading and ground. */
export interface RtgPose {
  trolleyZ: number; // the trolley (and the spreader) across, along the model's z, m
  hookY: number; // bottom of the spreader above the ground, m
  yaw: number; // the spreader's turn from the RTG's heading, radians
  size: ContainerSize; // the spreader's length
}

/** Sets the parts (from buildRtgModel, or a clone: looked up by name) to a pose. */
export function poseRtg(
  parts: Record<string, THREE.Object3D | undefined>,
  item: RtgItem,
  layout: RtgLayout,
  pose: RtgPose,
): void {
  const s = item.rtgModel.spreader;
  const { trolley: trolleyPart, hoist, spreader } = parts;
  trolleyPart?.position.set(0, layout.trolleyY, pose.trolleyZ);
  const top = pose.hookY + s.heightM + s.headblockM;
  if (hoist) {
    hoist.position.set(0, layout.trolleyY, pose.trolleyZ);
    hoist.scale.y = Math.max(0.05, layout.trolleyY - top);
  }
  if (spreader) {
    spreader.position.set(0, pose.hookY, pose.trolleyZ);
    spreader.rotation.y = pose.yaw;
    setSpreaderSize(spreader, pose.size);
  }
}
