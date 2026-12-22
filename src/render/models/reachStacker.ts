// Model: reach stacker (GDD 3.5 and 7.1, Task 37).
//
// Built along +x (the machine's front, where the boom reaches), y up from
// the ground, z across; the pivot is the middle of the machine on the
// ground. Every size comes from src/data/equipment.json (the item's
// reachStackerModel), none is written here.
//
// The geometry (lod0 / lod1) is what never moves:
// - LOD0: a low heavy frame on two axles (twin tyres on the drive axle at
//   the front, where the load is), fenders over them, the cab in the
//   middle on the left of the boom (on a pedestal, big windows, steps),
//   the engine housing behind it, the full-width counterweight closing
//   the rear, and the tall plates of the boom foot on the housing;
// - LOD1: the same as boxes, without windows, steps, and lamps, the
//   tyres with fewer sides.
//
// The moving parts (docs/architecture.md "Model 3D prosedural" 7), each
// a group with an 'lod0' and an 'lod1' child:
// - boom: pivots at its foot at the rear (rotation.z = luff), the outer
//   section, deeper at the foot than at the mouth;
//   - boomInner: the telescopic inner section, inside the boom
//     (position.x = how far it is out), its tip the pin the head hangs on;
// - cylinder: the two lift cylinders from the frame to under the boom
//   (posed between them, scale.x = their length);
// - head: a short yoke under the tip, the rotator at its bottom;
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
  Surface,
  tyre,
  type ModelLods,
  type Vec3,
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

/** The fixed part: frame, tyres, fenders, cab, engine housing, counterweight, boom foot. */
function body(item: ReachStackerItem, near: boolean): THREE.BufferGeometry {
  const m = item.reachStackerModel;
  const c = m.chassis;
  const w = m.wheel;
  const hw = c.widthM / 2;
  const back = -c.rearM;
  const front = m.frontM;
  const cw = m.counterweight;
  const deck = c.heightM;
  const cab = m.cab;
  const b = m.boom;
  const parts: THREE.BufferGeometry[] = [];
  // The main frame between the tyres, low and heavy, the length of the machine.
  const frame = hw - 2 * w.widthM - 0.1;
  const frameTop = deck - 0.6;
  parts.push(box([back + 0.3, c.clearanceM, -frame], [front - 0.25, frameTop, frame], RS.frame));
  // Twin tyres on the drive axle at the front (under the load), one each side at the rear.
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
  // The drive axle across, and the front plate with its bumper.
  const axleY = w.frontM / 2;
  parts.push(
    box(
      [w.frontAxleM - 0.35, axleY - 0.3, -frame - 0.4],
      [w.frontAxleM + 0.35, axleY + 0.3, frame + 0.4],
      RS.frame,
    ),
  );
  parts.push(
    box(
      [front - 0.35, c.clearanceM + 0.15, -frame - 0.5],
      [front, frameTop + 0.1, frame + 0.5],
      RS.frame,
    ),
  );
  // Fenders over the front tyres: a top and a front lip.
  const fx0 = w.frontAxleM - w.frontM / 2 - 0.15;
  const fx1 = w.frontAxleM + w.frontM / 2 + 0.15;
  for (const sz of [-1, 1]) {
    const z0 = sz * hw;
    const z1 = sz * (hw - 2 * w.widthM - 0.05);
    const lo = Math.min(z0, z1);
    const hi = Math.max(z0, z1);
    parts.push(box([fx0, w.frontM + 0.05, lo], [fx1, w.frontM + 0.2, hi], RS.bodyDark));
    parts.push(box([fx1 - 0.15, w.frontM * 0.55, lo], [fx1, w.frontM + 0.2, hi], RS.bodyDark));
  }
  // The walkway between the fenders and the housing, at the frame's top.
  const walkX1 = fx0 - 0.05;
  parts.push(
    box(
      [back + cw.lengthM, frameTop, -hw + 0.05],
      [walkX1, frameTop + 0.2, hw - 0.05],
      RS.bodyDark,
    ),
  );
  // The cab: in the middle, on the left of the boom, on a pedestal, roof over its edges.
  const cz1 = -(b.widthM / 2) - 0.1;
  const cz0 = Math.max(-hw, cz1 - cab.widthM);
  const cx0 = cab.forwardM - cab.lengthM / 2;
  const cx1 = cab.forwardM + cab.lengthM / 2;
  const cabFloor = deck - 0.1;
  const top = deck + cab.heightM;
  parts.push(
    box([cx0 + 0.15, frameTop + 0.2, cz0 + 0.15], [cx1 - 0.15, cabFloor, cz1 - 0.15], RS.frame),
  );
  parts.push(box([cx0, cabFloor, cz0], [cx1, top, cz1], RS.cab));
  parts.push(box([cx0 - 0.12, top, cz0 - 0.12], [cx1 + 0.12, top + 0.12, cz1 + 0.12], RS.body));
  // The engine housing behind the cab, across the machine; higher on the right of the boom.
  const hx1 = cx0 - 0.25;
  const hx0 = back + cw.lengthM;
  const housingTop = deck + 0.9;
  parts.push(box([hx0, frameTop, -hw + 0.05], [hx1, deck + 0.35, hw - 0.05], RS.body));
  parts.push(box([hx0, deck + 0.35, b.widthM / 2 + 0.35], [hx1, housingTop, hw - 0.05], RS.body));
  parts.push(
    box([hx0, deck + 0.35, -hw + 0.05], [hx1, deck + 0.6, -(b.widthM / 2) - 0.35], RS.body),
  );
  // The counterweight closing the rear: full width, from low down to over the housing,
  // its top edge chamfered.
  const cy0 = deck - cw.heightM * 0.8;
  const cy1 = deck + cw.heightM * 0.45;
  parts.push(box([back, cy0, -hw], [back + cw.lengthM, cy1, hw], RS.counterweight));
  parts.push(
    box([back + 0.3, cy1, -hw + 0.2], [back + cw.lengthM, cy1 + 0.3, hw - 0.2], RS.counterweight),
  );
  // The boom foot: two tall plates up to the pin, on the housing, and a tube between them.
  for (const sz of [-1, 1]) {
    const z0 = sz * (b.widthM / 2 + 0.05);
    const z1 = sz * (b.widthM / 2 + 0.35);
    parts.push(
      box(
        [b.pivotForwardM - 0.8, deck + 0.35, Math.min(z0, z1)],
        [b.pivotForwardM + 0.8, b.pivotHeightM + 0.45, Math.max(z0, z1)],
        RS.frame,
      ),
    );
  }
  parts.push(
    box(
      [b.pivotForwardM - 0.5, deck + 0.35, -(b.widthM / 2)],
      [b.pivotForwardM + 0.5, deck + 0.9, b.widthM / 2],
      RS.frame,
    ),
  );
  // The lift cylinders' feet on the frame, in front of the cab.
  for (const sz of [-1, 1]) {
    const z = sz * CYLINDER_Z_M;
    parts.push(
      box(
        [m.cylinder.forwardM - 0.35, frameTop, z - 0.28],
        [m.cylinder.forwardM + 0.35, m.cylinder.heightM + 0.25, z + 0.28],
        RS.frame,
      ),
    );
  }
  if (near) {
    // Cab windows: big front and side panes, the back one, and the door side.
    const wy0 = cabFloor + cab.heightM * 0.3;
    const wy1 = top - 0.15;
    parts.push(box([cx1, wy0 - 0.4, cz0 + 0.1], [cx1 + 0.04, wy1, cz1 - 0.1], RS.window));
    parts.push(box([cx0 - 0.04, wy0, cz0 + 0.1], [cx0, wy1, cz1 - 0.1], RS.window));
    parts.push(box([cx0 + 0.15, wy0 - 0.2, cz0 - 0.04], [cx1 - 0.15, wy1, cz0], RS.window));
    parts.push(box([cx0 + 0.15, wy0, cz1], [cx1 - 0.15, wy1, cz1 + 0.04], RS.window));
    // A handrail beside the cab door, and the ladder up to it from the walkway.
    parts.push(
      box([cx0 - 0.05, frameTop + 0.2, cz0 - 0.08], [cx0 + 0.02, top - 0.3, cz0 - 0.02], RS.frame),
    );
    // A grille on the housing's side, the exhaust, a beacon on the cab.
    parts.push(
      box(
        [hx0 + 0.3, deck + 0.45, hw - 0.04],
        [hx1 - 0.3, housingTop - 0.15, hw + 0.01],
        RS.counterweight,
      ),
    );
    parts.push(
      box([hx0 + 0.4, housingTop, hw - 0.6], [hx0 + 0.6, housingTop + 0.9, hw - 0.4], RS.frame),
    );
    parts.push(
      box([cx0 + 0.9, top + 0.12, cz0 + 0.6], [cx0 + 1.2, top + 0.35, cz0 + 0.9], RS.beacon),
    );
    // Work lamps on the fenders.
    for (const sz of [-1, 1]) {
      const z = sz * (hw - w.widthM);
      parts.push(
        box(
          [fx1 - 0.3, w.frontM + 0.2, z - 0.15],
          [fx1 - 0.05, w.frontM + 0.42, z + 0.15],
          RS.lamp,
        ),
      );
    }
  }
  return merge(parts);
}

/**
 * The outer boom section along +x from its pin (0): a box with a flat top,
 * deeper at the foot (where the cylinders push) than at the mouth.
 */
function boomOuter(item: ReachStackerItem, near: boolean): THREE.BufferGeometry {
  const b = item.reachStackerModel.boom;
  const d = b.depthM / 2;
  const w = b.widthM / 2;
  const x0 = -0.9;
  const x1 = b.baseLengthM;
  const deep = b.depthM * 1.35; // at the foot
  const s = new Surface(RS.body);
  const lo0 = d - deep; // bottom at the foot
  const lo1 = -d; // bottom at the mouth
  const corners = (z: number): [Vec3, Vec3, Vec3, Vec3] => [
    [x0, lo0, z],
    [x1, lo1, z],
    [x1, d, z],
    [x0, d, z],
  ];
  const [a0, a1, a2, a3] = corners(-w);
  const [b0, b1, b2, b3] = corners(w);
  s.quad(a0, a1, a2, a3, [0, 0, -1]);
  s.quad(b0, b1, b2, b3, [0, 0, 1]);
  s.quad(a3, a2, b2, b3, [0, 1, 0]); // top
  s.quad(a0, a1, b1, b0, [0, -1, -0.05]); // bottom, sloping up to the mouth
  s.quad(a0, a3, b3, b0, [-1, 0, 0]); // the foot's end
  s.quad(a1, a2, b2, b1, [1, 0, 0]); // the mouth (the inner section covers it)
  const parts = [s.geometry()];
  if (near) {
    // The foot's pin, a collar at the mouth, and the cylinders' lugs under the boom.
    parts.push(box([-0.3, -0.3, -w - 0.3], [0.3, 0.3, w + 0.3], RS.head));
    parts.push(box([x1 - 0.5, -d - 0.06, -w - 0.06], [x1, d + 0.06, w + 0.06], RS.bodyDark));
    const at = item.reachStackerModel.cylinder.boomAtM;
    const under = lo0 + ((lo1 - lo0) * (at - x0)) / (x1 - x0);
    parts.push(
      box([at - 0.4, under - 0.35, -w - 0.05], [at + 0.4, under + 0.05, w + 0.05], RS.frame),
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

/**
 * The head: a short yoke from the tip pin (0) down to the rotator, whose
 * bottom is at -dropM; the spreader hangs right under it, as on a real
 * reach stacker (no ropes).
 */
function head(item: ReachStackerItem, near: boolean): THREE.BufferGeometry {
  const drop = item.reachStackerModel.head.dropM;
  const parts = [
    // The yoke's two plates round the boom tip, and the block under them.
    box([-0.35, -drop + ROTATOR_M, -0.55], [0.35, -drop + ROTATOR_M + 0.3, 0.55], RS.head),
    box([-0.3, -drop + ROTATOR_M + 0.3, -0.55], [0.3, 0.25, -0.4], RS.head),
    box([-0.3, -drop + ROTATOR_M + 0.3, 0.4], [0.3, 0.25, 0.55], RS.head),
    // The rotator: wide and flat, on top of the spreader.
    box([-1.1, -drop, -0.8], [1.1, -drop + ROTATOR_M, 0.8], RS.head),
  ];
  if (near) {
    parts.push(
      box([-0.6, -drop + ROTATOR_M, -0.6], [0.6, -drop + ROTATOR_M + 0.12, 0.6], RS.frame),
    );
    parts.push(box([-0.12, -0.12, -0.7], [0.12, 0.12, 0.7], RS.frame)); // the pin
  }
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
