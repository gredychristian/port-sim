// Yard machines in a block (GDD 3.5 and 4.3, Task 37): where the truck,
// the RTG, and the reach stacker stand across a yard block, and the
// spreader's pose over time (systems/yard.ts plans it, the render draws
// it). No Three.js, no DOM: the sim and the render both use this.
//
// Across a block (measured from its center toward its left, where the
// rows lie), from the drive lane's outer edge inward:
//
//   lane edge | reach stacker | truck | (rows edge) row 0, row 1, ... | block edge
//             |   RTG near leg ^         RTG far leg after the last row ^
//
// - A served truck stands with its middle rules.json yard.truckLineM from
//   the first row's outer edge, parallel to the block, and its outer side
//   at yard.truckSideM.
// - An RTG straddles the truck and all the rows: its near leg stands
//   rtgModel.legClearM beyond the truck's outer side, its far leg as far
//   beyond the last row. So its span follows the rows of its block.
// - A reach stacker works from the lane beside the truck, facing the rows:
//   its front reachStackerModel.truckClearM from the truck's outer side.
//   It lifts over the truck to the rows.
//
// A motion (YardMotion) is a list of key poses (YardKey). Between two keys
// every number goes in a straight line (the headings the short way), so
// the spreader moves straight, and straight up and down when only y
// changes.
import { linear, turnToward } from './craneMotion';
import { YARD_ROW_WIDTH_M, angleToDir } from './geometry';
import type {
  RectShape,
  ReachStackerModelSpec,
  RtgModelSpec,
  Vec2,
  YardBlock,
  YardKey,
  YardMotion,
  YardRules,
} from './types';

/** Where p lies across an area: meters from its center toward its left. */
export function acrossOf(area: RectShape, p: Vec2): number {
  const l = angleToDir(area.rotation + Math.PI / 2);
  return (p.x - area.center.x) * l.x + (p.z - area.center.z) * l.z;
}

/** The point `along` meters along and `across` meters to the left of an area's center. */
export function areaPoint(area: RectShape, along: number, across: number): Vec2 {
  const a = angleToDir(area.rotation);
  const l = angleToDir(area.rotation + Math.PI / 2);
  return {
    x: area.center.x + a.x * along + l.x * across,
    z: area.center.z + a.z * along + l.z * across,
  };
}

/** The rows of a block across it: the first row's outer edge and the last row's far edge. */
export function rowsAcross(
  shape: RectShape,
  block: Pick<YardBlock, 'origin' | 'rows'>,
): { start: number; end: number } {
  const start = acrossOf(shape, block.origin);
  return { start, end: start + block.rows * YARD_ROW_WIDTH_M };
}

/** Across a block: the served truck's middle line and its outer side. */
export function truckAcross(
  shape: RectShape,
  block: Pick<YardBlock, 'origin' | 'rows'>,
  rules: YardRules,
): { line: number; side: number } {
  const { start } = rowsAcross(shape, block);
  return { line: start - rules.truckLineM, side: start - rules.truckSideM };
}

/** An RTG across a block: its legs (their middles), its middle, and its span (leg to leg). */
export interface RtgFrame {
  near: number;
  far: number;
  center: number;
  spanM: number;
}

/** A stretch across a block, meters outward from an edge of its rows. */
export interface AcrossSpan {
  from: number;
  to: number;
}

/**
 * Where an RTG's wheels run across a block (GDD 4.3.3), rules.json
 * yard.wheelTrackM wide and centered under its legs (rtgFrame): `near`
 * measured outward from the first row's outer edge (beyond the truck
 * lane), `far` outward from the last row's far edge. With the catalog's
 * RTG 6+1: 4.1 to 5.7 m and 0.5 to 2.1 m.
 */
export function wheelTracks(
  rules: Pick<YardRules, 'truckSideM' | 'wheelTrackM'>,
  spec: Pick<RtgModelSpec, 'legClearM' | 'leg'>,
): { near: AcrossSpan; far: AcrossSpan } {
  const half = rules.wheelTrackM / 2;
  const far = spec.legClearM + spec.leg.widthM / 2;
  const near = rules.truckSideM + far;
  return {
    near: { from: near - half, to: near + half },
    far: { from: far - half, to: far + half },
  };
}

/** Leg to leg over a truck and `rows` rows (shared by the sim and the gallery). */
export function rtgSpanM(rows: number, rules: YardRules, spec: RtgModelSpec): number {
  const legs = 2 * (spec.legClearM + spec.leg.widthM / 2);
  return rules.truckSideM + rows * YARD_ROW_WIDTH_M + legs;
}

export function rtgFrame(
  shape: RectShape,
  block: Pick<YardBlock, 'origin' | 'rows'>,
  rules: YardRules,
  spec: RtgModelSpec,
): RtgFrame {
  const rows = rowsAcross(shape, block);
  const near = rows.start - rules.truckSideM - spec.legClearM - spec.leg.widthM / 2;
  const far = rows.end + spec.legClearM + spec.leg.widthM / 2;
  return { near, far, center: (near + far) / 2, spanM: far - near };
}

/** Across a block: the middle of a reach stacker working from the lane (facing the rows). */
export function reachStackerAcross(
  shape: RectShape,
  block: Pick<YardBlock, 'origin' | 'rows'>,
  rules: YardRules,
  spec: ReachStackerModelSpec,
): number {
  return truckAcross(shape, block, rules).side - spec.truckClearM - spec.frontM;
}

// ---- Motions ----

/** The pose between two keys, t of the way (0..1). */
export function blendYardKeys(a: YardKey, b: YardKey, t: number): YardKey {
  const lerp = (p: number, q: number) => p + (q - p) * t;
  return {
    t: lerp(a.t, b.t),
    body: lerp(a.body, b.body),
    heading: turnToward(a.heading, b.heading, t),
    x: lerp(a.x, b.x),
    z: lerp(a.z, b.z),
    y: lerp(a.y, b.y),
    yaw: turnToward(a.yaw, b.yaw, t),
  };
}

/**
 * The pose at game time t: before the first key the first, after the last
 * key the last. ease as in craneMotion.ts poseAt (the sim keeps it linear).
 */
export function yardPoseAt(
  m: Pick<YardMotion, 'keys'>,
  t: number,
  ease: (f: number) => number = linear,
): YardKey {
  const keys = m.keys;
  const first = keys[0]!;
  if (t <= first.t) return { ...first, t };
  for (let i = 1; i < keys.length; i++) {
    const b = keys[i]!;
    if (t > b.t) continue;
    const a = keys[i - 1]!;
    const span = b.t - a.t;
    return { ...blendYardKeys(a, b, span > 0 ? ease((t - a.t) / span) : 1), t };
  }
  return { ...keys[keys.length - 1]!, t };
}

/** Where the machine's middle stands at a key of a motion. */
export function bodyAt(m: Pick<YardMotion, 'center' | 'along'>, k: YardKey): Vec2 {
  const d = angleToDir(m.along);
  return { x: m.center.x + d.x * k.body, z: m.center.z + d.z * k.body };
}

/** The spreader's bottom middle on the ground at a key, from the machine's middle. */
export function spreaderAt(body: Vec2, k: Pick<YardKey, 'heading' | 'x' | 'z'>): Vec2 {
  const f = angleToDir(k.heading);
  const l = angleToDir(k.heading + Math.PI / 2);
  return { x: body.x + f.x * k.x + l.x * k.z, z: body.z + f.z * k.x + l.z * k.z };
}

/** The spreader's offset in a machine's frame (x forward, z left) for a point on the ground. */
export function localOf(body: Vec2, heading: number, p: Vec2): { x: number; z: number } {
  const f = angleToDir(heading);
  const l = angleToDir(heading + Math.PI / 2);
  const dx = p.x - body.x;
  const dz = p.z - body.z;
  return { x: dx * f.x + dz * f.z, z: dx * l.x + dz * l.z };
}
