// The hook of a harbour mobile crane over time (systems/cranes.ts plans
// it, render/layers/movers.ts draws it, docs/architecture.md "Model 3D
// prosedural").
//
// A motion is a list of key poses (CraneKey) of the spreader, around the
// crane's slewing center. Between two keys the hook turns round the center
// (angle the short way, radius in a straight line), and moves up or down
// (y), while the spreader turns (yaw the short way). So a slew is an arc
// round the crane, never a straight line through its tower, and the hook
// goes straight up and down when only y changes.
//
// The sim sends the whole motion of a half cycle ahead (all its keys), so
// the render can draw the hook at any moment in between, at any game speed,
// without cutting corners through a ship.
//
// No Three.js, no DOM: the sim and the render both use this.
import { angleToDir } from './geometry';
import type { CraneCycle, CraneKey, CraneMotion, HmcModelSpec, Vec2 } from './types';

/** The fraction of a segment's way at fraction f of its time, in a straight line. */
export const linear = (f: number): number => f;

/** An angle turned into -pi..pi. */
export function wrapAngle(a: number): number {
  let d = a % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d <= -Math.PI) d += 2 * Math.PI;
  return d;
}

/** From angle a toward b the short way, t of the way (0..1). */
export function turnToward(a: number, b: number, t: number): number {
  return a + wrapAngle(b - a) * t;
}

/** Where a point is round a center: its angle (0 = east, counter-clockwise from above) and distance. */
export function polarOf(center: Vec2, p: Vec2): { angle: number; radius: number } {
  const dx = p.x - center.x;
  const dz = p.z - center.z;
  // + 0: never -0 (a save writes it as 0, and loads back as 0).
  return { angle: Math.atan2(-dz, dx) + 0, radius: Math.hypot(dx, dz) };
}

/** The ground point at an angle and a distance from a center. */
export function hookPoint(center: Vec2, angle: number, radius: number): Vec2 {
  const d = angleToDir(angle);
  return { x: center.x + d.x * radius, z: center.z + d.z * radius };
}

/** The pose between two keys, t of the way (0..1). */
export function blendKeys(a: CraneKey, b: CraneKey, t: number): CraneKey {
  return {
    t: a.t + (b.t - a.t) * t,
    angle: turnToward(a.angle, b.angle, t),
    radius: a.radius + (b.radius - a.radius) * t,
    y: a.y + (b.y - a.y) * t,
    yaw: turnToward(a.yaw, b.yaw, t),
  };
}

/**
 * The hook's pose at game time t: before the first key the first, after
 * the last key the last. ease turns the fraction of a segment's time into
 * the fraction of its way: the sim keeps it linear; the render passes
 * shared/easing.ts easeSegment for soft starts and stops (the keys stay
 * the same).
 */
export function poseAt(
  m: Pick<CraneMotion, 'keys'>,
  t: number,
  ease: (f: number) => number = linear,
): CraneKey {
  const keys = m.keys;
  const first = keys[0]!;
  if (t <= first.t) return { ...first, t };
  for (let i = 1; i < keys.length; i++) {
    const b = keys[i]!;
    if (t > b.t) continue;
    const a = keys[i - 1]!;
    const span = b.t - a.t;
    return { ...blendKeys(a, b, span > 0 ? ease((t - a.t) / span) : 1), t };
  }
  return { ...keys[keys.length - 1]!, t };
}

/** Whole game seconds of each part of a half cycle of halfS seconds; they add up to halfS. */
export function halfPhases(
  halfS: number,
  cycle: CraneCycle,
): { slew: number; lower: number; latch: number; hoist: number } {
  const total = cycle.slew + cycle.lower + cycle.latch + cycle.hoist;
  const at = (share: number) => Math.round((halfS * share) / total);
  const slew = at(cycle.slew);
  const lower = at(cycle.slew + cycle.lower) - slew;
  const latch = at(cycle.slew + cycle.lower + cycle.latch) - slew - lower;
  return { slew, lower, latch, hoist: halfS - slew - lower - latch };
}

// ---- The boom of an HMC (equipment.json modelSpec) ----

const DEG = Math.PI / 180;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Length of the boom: at its lowest (luff 0) the hook would be outreachM from the slewing axis. */
export function boomLengthM(spec: HmcModelSpec, outreachM: number): number {
  return outreachM - spec.boom.pivotForwardM;
}

/** The boom when the hook hangs `radius` m from the slewing axis. */
export interface BoomPose {
  luff: number; // radians above the horizontal
  tipX: number; // the tip, forward of the slewing axis
  tipY: number; // the tip, above the ground the crane stands on
}

/** The boom holding the hook `radius` m out (kept within its luff limits). */
export function boomFor(spec: HmcModelSpec, outreachM: number, radius: number): BoomPose {
  const b = spec.boom;
  const len = boomLengthM(spec, outreachM);
  const c = clamp(
    (radius - b.pivotForwardM) / len,
    Math.cos(b.maxLuffDeg * DEG),
    Math.cos(b.minLuffDeg * DEG),
  );
  const luff = Math.acos(c);
  return { luff, tipX: b.pivotForwardM + len * c, tipY: b.pivotHeightM + len * Math.sin(luff) };
}

/** The nearest the hook comes to the slewing axis (the boom at its steepest). */
export function minHookRadiusM(spec: HmcModelSpec, outreachM: number): number {
  return boomFor(spec, outreachM, 0).tipX;
}

/**
 * The farthest the hook reaches with its spreader `hookHeight` m above the
 * crane's ground: the boom tip stays at least boom.minRopeM above it.
 */
export function maxHookRadiusM(spec: HmcModelSpec, outreachM: number, hookHeight: number): number {
  const b = spec.boom;
  const len = boomLengthM(spec, outreachM);
  const need = (hookHeight + b.minRopeM - b.pivotHeightM) / len;
  if (need > Math.sin(b.maxLuffDeg * DEG)) return 0; // too high for any luff
  const luff = Math.asin(clamp(need, Math.sin(b.minLuffDeg * DEG), 1));
  return b.pivotForwardM + len * Math.cos(luff);
}
