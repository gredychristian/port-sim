// Numbers for the 2D design view: zoom limits, which meter grids show,
// and the scale bar (no Three.js, no DOM, so it is easy to test).
//
// The design view is a top-down orthographic view with north up. Its zoom
// is counted in meters per CSS pixel (mpp): small = zoomed in.
import type { Vec2 } from '../shared/types';

/** Closest zoom: 1 m is 20 pixels. */
export const MIN_MPP = 0.05;
/** Farthest zoom: the whole 15 x 15 km map fits on a small screen. */
export const MAX_MPP = 25;

/** Meter grids, from fine to coarse. Each one shows only when its lines are far enough apart. */
export const GRID_STEPS_M = [10, 100, 1000] as const;

/** Grid lines closer than this on screen are hidden. */
const GRID_HIDE_PX = 6;
/** Grid lines this far apart on screen or more are fully shown. */
const GRID_FULL_PX = 40;

/** 0..1: how strongly to draw a grid with this step at this zoom. */
export function gridOpacity(stepM: number, mpp: number): number {
  const px = stepM / mpp;
  const t = (px - GRID_HIDE_PX) / (GRID_FULL_PX - GRID_HIDE_PX);
  return Math.min(1, Math.max(0, t));
}

/** The finest grid step that is fully shown, for the label next to the scale bar. */
export function finestGridStep(mpp: number): number {
  return GRID_STEPS_M.find((s) => gridOpacity(s, mpp) >= 1) ?? GRID_STEPS_M[2];
}

/**
 * Length of the scale bar in meters: the longest "round" length
 * (1, 2, or 5 times a power of ten) that fits in maxPx pixels.
 */
export function scaleBarLengthM(mpp: number, maxPx: number): number {
  const maxM = mpp * maxPx;
  const power = 10 ** Math.floor(Math.log10(maxM));
  for (const f of [5, 2, 1]) {
    if (f * power <= maxM) return f * power;
  }
  return power;
}

/** "500 m", "2 km", "1,5 km". */
export function formatDistance(m: number): string {
  if (m < 1000) return `${Math.round(m)} m`;
  return `${String(Math.round(m / 100) / 10).replace('.', ',')} km`;
}

/**
 * Ground point under a screen point. x is CSS pixels from the left, y from
 * the top; width and height are the canvas size. North (-z) is up.
 */
export function screenToGround(
  x: number,
  y: number,
  width: number,
  height: number,
  center: Vec2,
  mpp: number,
): Vec2 {
  return {
    x: center.x + (x - width / 2) * mpp,
    z: center.z + (y - height / 2) * mpp,
  };
}
