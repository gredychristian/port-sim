// Smooth wheel zoom (no Three.js, no DOM, so it is easy to test).
//
// MapControls applies each wheel event at once, so a mouse wheel jumps in
// steps and a touchpad feels uneven. Here every wheel event only adds to a
// "pending" zoom, and each frame applies part of it (an ease-out), so both
// a mouse wheel notch and a stream of small touchpad events glide.
//
// Zoom is counted in log space: +x means "distance times e^x" (zoom out),
// -x means "distance divided by e^x" (zoom in). That way one notch feels
// the same at 20 m and at 10 km.

/** Log zoom per wheel pixel: one mouse notch (100 px) is about 14 %. */
export const ZOOM_PER_PX = 0.0013;
/** Largest wheel delta taken from one event, so fast spins do not leap. */
export const MAX_WHEEL_PX = 200;
/** Touchpad pinch (wheel event with ctrlKey) sends small deltas: scale them up. */
export const PINCH_FACTOR = 8;
/** Ease-out time constant: about 63 % of a zoom is done after this long. */
export const ZOOM_SMOOTH_SEC = 0.08;
/** Pending zoom below this is dropped (nothing visible left). */
const ZOOM_EPSILON = 1e-6;

/** WheelEvent.deltaMode values. */
const DOM_DELTA_LINE = 1;
const DOM_DELTA_PAGE = 2;

/**
 * Turns one wheel event into a log zoom amount. deltaY > 0 (scroll down,
 * or pinch in on a touchpad) zooms out.
 */
export function wheelToZoom(deltaY: number, deltaMode: number, ctrlKey: boolean): number {
  // Firefox mouse wheels report lines, some devices pages: turn into pixels.
  let px = deltaY;
  if (deltaMode === DOM_DELTA_LINE) px *= 16;
  else if (deltaMode === DOM_DELTA_PAGE) px *= 100;
  if (ctrlKey) px *= PINCH_FACTOR; // browsers report touchpad pinch as ctrl + wheel
  px = Math.max(-MAX_WHEEL_PX, Math.min(MAX_WHEEL_PX, px));
  return px * ZOOM_PER_PX;
}

export class SmoothZoom {
  private pending = 0;

  constructor(private readonly smoothSec = ZOOM_SMOOTH_SEC) {}

  /** Adds a zoom amount (from wheelToZoom) to do over the next frames. */
  add(amount: number): void {
    this.pending += amount;
  }

  /** Zoom still to do. */
  get remaining(): number {
    return this.pending;
  }

  /** Drops the rest, for example when the zoom hits its limit. */
  clear(): void {
    this.pending = 0;
  }

  /**
   * Takes the part of the pending zoom for a frame of dtSec seconds. The
   * part does not depend on the frame rate: two frames of 8 ms give the
   * same zoom as one of 16 ms.
   */
  step(dtSec: number): number {
    if (Math.abs(this.pending) < ZOOM_EPSILON) {
      this.pending = 0;
      return 0;
    }
    const part = this.pending * (1 - Math.exp(-Math.max(0, dtSec) / this.smoothSec));
    this.pending -= part;
    return part;
  }
}
