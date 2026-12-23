// Soft starts and stops between the key poses of a hook or spreader
// motion (docs/architecture.md section 6, "Kehalusan gerak di layar").
//
// The sim moves in straight lines between keys (shared/craneMotion.ts
// poseAt, shared/yardMachines.ts yardPoseAt): the hook starts and stops at
// full speed. Only the render eases each segment: it speeds up over the
// first EASE_SHARE of the segment, keeps a steady speed in the middle,
// and slows down over the last EASE_SHARE (a trapezoid speed profile).
// The time and the pose at every key stay exactly the same, and the
// motion never goes back.
//
// No Three.js, no DOM.

/** The part of each segment spent speeding up, and again slowing down. */
export const EASE_SHARE = 0.15;

/**
 * How far along a segment the motion is (0..1) at fraction f of its time
 * (0..1). 0 at 0, 1 at 1, never going back.
 */
export function easeSegment(f: number, share = EASE_SHARE): number {
  if (f <= 0) return 0;
  if (f >= 1) return 1;
  // Top speed (in segments per segment time) so the trapezoid covers 1.
  const v = 1 / (1 - share);
  if (f < share) return (0.5 * v * f * f) / share;
  if (f > 1 - share) {
    const r = 1 - f;
    return 1 - (0.5 * v * r * r) / share;
  }
  return v * (f - share / 2);
}
