// Model: reach stacker (GDD 3.5 and 7.1, Task 37).
//
// Built along +x (the machine's front, where the boom reaches), y up from
// the ground, z across; the pivot is the middle of the machine on the
// ground. Every size comes from src/data/equipment.json (the item's
// reachStackerModel), none is written here.
//
// The geometry (lod0 / lod1) is what never moves:
// - LOD0: the frame on two axles (twin tyres at the front, where the
//   load is), the deck, the counterweight at the rear, the engine hood,
//   the cab to one side with its windows, the brackets of the boom foot;
// - LOD1: the frame, deck, counterweight, hood, cab, and brackets as
//   boxes, the tyres with fewer sides.
//
// The moving parts (docs/architecture.md "Model 3D prosedural" 7), each
// a group with an 'lod0' and an 'lod1' child:
// - boom: pivots at its foot at the rear (rotation.z = luff), the outer
//   section;
//   - boomInner: the telescopic inner section, inside the boom
//     (position.x = how far it is out), its tip the pin the head hangs on;
// - cylinder: the two lift cylinders from the frame to under the boom
//   (posed between them, scale.x = their length);
// - head: hangs straight down from the tip, the rotator at its bottom;
// - spreader: under the head, turned to the load's yaw (across the
//   machine at work), telescoping to 20 ft or 40 ft (models/spreader.ts).
// poseReachStacker() sets them all from one pose: how far forward the
// spreader is, its height, yaw, and length. The boom luffs and extends to
// put the tip over it; it reaches past maxExtensionM when it must (a row
// deep in a block). The sim plans the pose (sim/yardWork.ts), the movers
// layer (layers/yardMachines.ts) and the gallery draw it.
import * as THREE from 'three';
import type { ContainerSize, EquipmentItem, ReachStackerModelSpec } from '../../shared/types';
import { REACH_STACKER as RS } from '../palette';
import {
  colorBox as box,
  lodPair,
  merge,
  modelMaterial,
  painted,
  tyre,
  type ModelLods,
} from './build';
import { buildSpreader, setSpreaderSize } from './spreader';

/** An item with what the model needs. */
export type ReachStackerItem = EquipmentItem & { reachStackerModel: ReachStackerModelSpec };

export function hasReachStackerModel(item: EquipmentItem): item is ReachStackerItem {
  return item.kind === 'reachStacker' && item.reachStackerModel !== undefined;
}

/** The rotator on top of the spreader, under the head. */
const ROTATOR_M = 0.5;
/** The two lift cylinders this far to each side of the middle (clear of the cab). */
const CYLINDER_Z_M = 0.24;

/** The fixed part: frame, tyres, deck, counterweight, hood, cab, boom brackets. */
function body(item: ReachStackerItem, near: boolean): THREE.BufferGeometry {
  const m = item.reachStackerModel;
  const c = m.chassis;
  const w = m.wheel;
  const hw = c.widthM / 2;
  const back = -c.rearM;
  const front = m.frontM;
  const cw = m.counterweight;
  const parts: THREE.BufferGeometry[] = [];
  // The frame between the tyres, the deck over them.
  const frame = hw - 2 * w.widthM - 0.1;
  parts.push(
    box([back + cw.lengthM, c.clearanceM, -frame], [front, c.heightM - 0.3, frame], RS.frame),
  );
  parts.push(box([back + cw.lengthM, c.heightM - 0.3, -hw], [front - 0.2, c.heightM, hw], RS.body));
  // Twin tyres at the front, one at each side at the rear.
  for (const sz of [-1, 1]) {
    for (const k of [0.5, 1.55]) {
      parts.push(
        ...tyre(w.frontAxleM, sz * (hw - k * w.widthM), w.frontM, w.widthM, RS.tyre, RS.rim, near),
      );
    }
    parts.push(
      ...tyre(w.rearAxleM, sz * (hw - w.widthM / 2), w.rearM, w.widthM, RS.tyre, RS.rim, near),
    );
  }
  // The counterweight at the rear, lower and higher than the deck.
  const cy0 = c.heightM - cw.heightM * 0.6;
  parts.push(box([back, cy0, -hw], [back + cw.lengthM, cy0 + cw.heightM, hw], RS.counterweight));
  // The engine hood on the side away from the cab, under the boom.
  const hood = 1.1;
  parts.push(
    box(
      [back + cw.lengthM, c.heightM, 0.6],
      [m.cab.forwardM - m.cab.lengthM / 2 - 0.4, c.heightM + hood, hw - 0.1],
      RS.body,
    ),
  );
  // The cab, to one side of the boom.
  const cab = m.cab;
  const cz1 = -(m.boom.widthM / 2);
  const cz0 = cz1 - cab.widthM;
  const cx0 = cab.forwardM - cab.lengthM / 2;
  const cx1 = cab.forwardM + cab.lengthM / 2;
  const top = c.heightM + cab.heightM;
  parts.push(box([cx0, c.heightM, cz0], [cx1, top, cz1], RS.cab));
  // The boom foot: two brackets up to the pin.
  const b = m.boom;
  for (const sz of [-1, 1]) {
    const z0 = sz * (b.widthM / 2 + 0.05);
    const z1 = sz * (b.widthM / 2 + 0.3);
    parts.push(
      box(
        [b.pivotForwardM - 0.6, c.heightM, Math.min(z0, z1)],
        [b.pivotForwardM + 0.6, b.pivotHeightM + 0.4, Math.max(z0, z1)],
        RS.frame,
      ),
    );
  }
  if (near) {
    // Fenders over the front tyres, a front plate, the cylinders' feet.
    for (const sz of [-1, 1]) {
      const z0 = sz * hw;
      const z1 = sz * (hw - 2 * w.widthM - 0.05);
      parts.push(
        box(
          [w.frontAxleM - w.frontM / 2 - 0.1, w.frontM + 0.02, Math.min(z0, z1)],
          [w.frontAxleM + w.frontM / 2 + 0.1, w.frontM + 0.12, Math.max(z0, z1)],
          RS.bodyDark,
        ),
      );
    }
    parts.push(
      box(
        [front - 0.2, c.clearanceM + 0.2, -frame - 0.3],
        [front, c.heightM, frame + 0.3],
        RS.frame,
      ),
    );
    for (const sz of [-1, 1]) {
      const z = sz * CYLINDER_Z_M;
      parts.push(
        box(
          [m.cylinder.forwardM - 0.3, c.heightM, z - 0.25],
          [m.cylinder.forwardM + 0.3, m.cylinder.heightM + 0.25, z + 0.25],
          RS.frame,
        ),
      );
    }
    // Cab windows: front, back, the sides, and a roof edge.
    const wy0 = c.heightM + cab.heightM * 0.3;
    const wy1 = top - 0.2;
    parts.push(box([cx1, wy0, cz0 + 0.12], [cx1 + 0.05, wy1, cz1 - 0.12], RS.window));
    parts.push(box([cx0 - 0.05, wy0, cz0 + 0.12], [cx0, wy1, cz1 - 0.12], RS.window));
    parts.push(box([cx0 + 0.2, wy0, cz0 - 0.05], [cx1 - 0.2, wy1, cz0], RS.window));
    parts.push(box([cx0 - 0.1, top, cz0 - 0.1], [cx1 + 0.1, top + 0.08, cz1 + 0.1], RS.frame));
    // Grille on the hood's side and a step up to the cab.
    parts.push(
      box(
        [back + cw.lengthM + 0.3, c.heightM + 0.2, hw - 0.12],
        [back + cw.lengthM + 1.6, c.heightM + hood - 0.2, hw - 0.07],
        RS.counterweight,
      ),
    );
    parts.push(
      box(
        [cx0, c.heightM * 0.45, -hw - 0.05],
        [cx0 + 0.6, c.heightM * 0.45 + 0.1, -hw + 0.4],
        RS.frame,
      ),
    );
  }
  return merge(parts);
}

/** The outer boom section along +x from its pin (0). */
function boomOuter(item: ReachStackerItem, near: boolean): THREE.BufferGeometry {
  const b = item.reachStackerModel.boom;
  const d = b.depthM / 2;
  const w = b.widthM / 2;
  const parts = [box([-0.6, -d, -w], [b.baseLengthM, d, w], RS.body)];
  if (near) {
    // The foot's pin, a collar at the mouth where the inner section slides out.
    parts.push(box([-0.25, -0.25, -w - 0.25], [0.25, 0.25, w + 0.25], RS.head));
    parts.push(
      box(
        [b.baseLengthM - 0.5, -d - 0.06, -w - 0.06],
        [b.baseLengthM, d + 0.06, w + 0.06],
        RS.bodyDark,
      ),
    );
  }
  return merge(parts);
}

/** The inner section: its tip pin at x = 0, the rest back inside the outer section. */
function boomInner(item: ReachStackerItem, near: boolean): THREE.BufferGeometry {
  const b = item.reachStackerModel.boom;
  const d = (b.depthM * 0.78) / 2;
  const w = (b.widthM * 0.74) / 2;
  const parts = [box([-(b.baseLengthM - 1), -d, -w], [0.3, d, w], RS.bodyDark)];
  // The tip: a block with the pin across.
  parts.push(box([-0.4, -d - 0.15, -w - 0.1], [0.5, d + 0.1, w + 0.1], RS.body));
  if (near) parts.push(box([-0.15, -0.15, -w - 0.25], [0.15, 0.15, w + 0.25], RS.head));
  return merge(parts);
}

/** Two cylinders side by side along +x from 0 to 1 (the part is scaled to their length). */
function cylinders(item: ReachStackerItem, near: boolean): THREE.BufferGeometry {
  const r = item.reachStackerModel.cylinder.diameterM / 2;
  const parts: THREE.BufferGeometry[] = [];
  for (const z of [-CYLINDER_Z_M, CYLINDER_Z_M]) {
    const g = new THREE.CylinderGeometry(r, r, 1, near ? 8 : 4, 1, false);
    g.rotateZ(-Math.PI / 2); // along +x
    g.translate(0.5, 0, z);
    parts.push(painted(g, RS.cylinder));
  }
  return merge(parts);
}

/** The head: from the tip pin (0) straight down to the rotator, whose bottom is at -dropM. */
function head(item: ReachStackerItem, near: boolean): THREE.BufferGeometry {
  const drop = item.reachStackerModel.head.dropM;
  const parts = [
    box([-0.3, -drop + ROTATOR_M, -0.35], [0.3, 0.2, 0.35], RS.head),
    box([-0.9, -drop, -0.7], [0.9, -drop + ROTATOR_M, 0.7], RS.head),
  ];
  if (near)
    parts.push(
      box([-0.5, -drop + ROTATOR_M, -0.5], [0.5, -drop + ROTATOR_M + 0.15, 0.5], RS.frame),
    );
  return merge(parts);
}

/** The reach stacker model of an item. */
export function buildReachStackerModel(item: ReachStackerItem): ModelLods {
  const m = item.reachStackerModel;
  const material = modelMaterial();
  const mesh = (g: THREE.BufferGeometry) => new THREE.Mesh(g, material);
  const boom = lodPair('boom', mesh(boomOuter(item, true)), mesh(boomOuter(item, false)));
  boom.position.set(m.boom.pivotForwardM, m.boom.pivotHeightM, 0);
  const inner = lodPair('boomInner', mesh(boomInner(item, true)), mesh(boomInner(item, false)));
  boom.add(inner);
  const cylinder = lodPair('cylinder', mesh(cylinders(item, true)), mesh(cylinders(item, false)));
  const headPart = lodPair('head', mesh(head(item, true)), mesh(head(item, false)));
  const spreader = buildSpreader(
    { heightM: m.spreader.heightM, headblockM: 0, color: RS.spreader, headColor: RS.head },
    material,
  );
  const lods = {
    lod0: body(item, true),
    lod1: body(item, false),
    parts: { boom, boomInner: inner, cylinder, head: headPart, spreader } as Record<
      string,
      THREE.Object3D
    >,
  };
  poseReachStacker(lods.parts, item, {
    reach: m.frontM + 1.5,
    hookY: 0.6,
    yaw: Math.PI / 2,
    size: 40,
  });
  return lods;
}

/** A pose of the reach stacker, relative to its own heading and ground. */
export interface ReachStackerPose {
  reach: number; // the spreader's middle forward of the machine's middle, m
  hookY: number; // bottom of the spreader above the ground, m
  yaw: number; // the spreader's turn from the machine's heading, radians
  size: ContainerSize; // the spreader's length
}

/** The boom of a pose: its luff, how far the inner section is out, and the tip. */
export interface ReachStackerBoom {
  luff: number; // radians above the horizontal
  extension: number; // m past the outer section's length (0 = in)
  tipX: number;
  tipY: number;
}

/** The boom that puts the head over the spreader of a pose (never shorter than all in). */
export function reachStackerBoom(
  spec: ReachStackerModelSpec,
  pose: ReachStackerPose,
): ReachStackerBoom {
  const b = spec.boom;
  const tipY = pose.hookY + spec.spreader.heightM + spec.head.dropM;
  const dx = pose.reach - b.pivotForwardM;
  const dy = tipY - b.pivotHeightM;
  const luff = Math.atan2(dy, dx);
  const len = Math.max(b.baseLengthM, Math.hypot(dx, dy));
  return {
    luff,
    extension: len - b.baseLengthM,
    tipX: b.pivotForwardM + len * Math.cos(luff),
    tipY: b.pivotHeightM + len * Math.sin(luff),
  };
}

/**
 * Sets the parts (from buildReachStackerModel, or a clone: looked up by
 * name) to a pose. Returns the boom (its tip: the spreader hangs under it).
 */
export function poseReachStacker(
  parts: Record<string, THREE.Object3D | undefined>,
  item: ReachStackerItem,
  pose: ReachStackerPose,
): ReachStackerBoom {
  const m = item.reachStackerModel;
  const b = reachStackerBoom(m, pose);
  const { boom, boomInner: inner, cylinder, head: headPart, spreader } = parts;
  if (boom) boom.rotation.z = b.luff;
  if (inner) inner.position.x = m.boom.baseLengthM + b.extension;
  if (cylinder) {
    // From its foot on the frame to under the boom, boomAtM from the pin.
    const fx = m.cylinder.forwardM;
    const fy = m.cylinder.heightM;
    const under = m.boom.depthM / 2;
    const ax =
      m.boom.pivotForwardM + m.cylinder.boomAtM * Math.cos(b.luff) + under * Math.sin(b.luff);
    const ay =
      m.boom.pivotHeightM + m.cylinder.boomAtM * Math.sin(b.luff) - under * Math.cos(b.luff);
    cylinder.position.set(fx, fy, 0);
    cylinder.rotation.z = Math.atan2(ay - fy, ax - fx);
    cylinder.scale.x = Math.max(0.1, Math.hypot(ax - fx, ay - fy));
  }
  headPart?.position.set(b.tipX, b.tipY, 0);
  if (spreader) {
    spreader.position.set(b.tipX, b.tipY - m.head.dropM - m.spreader.heightM, 0);
    spreader.rotation.y = pose.yaw;
    setSpreaderSize(spreader, pose.size);
  }
  return b;
}

/** Height of the model with the boom down: the cab or the boom foot, whichever is higher. */
export function reachStackerHeightM(item: ReachStackerItem): number {
  const m = item.reachStackerModel;
  return Math.max(m.chassis.heightM + m.cab.heightM, m.boom.pivotHeightM + m.boom.depthM / 2 + 0.4);
}
