// Tells a click from a drag (no Three.js, no DOM, so it is easy to test).
//
// A press that moves less than CLICK_THRESHOLD_PX before it is released is
// a click (select). Once it has moved that far it is a drag (the camera
// pans) and stays a drag, even if the pointer comes back to where it began.

/** How far (in CSS pixels) a press may move and still count as a click. */
export const CLICK_THRESHOLD_PX = 5;

export type PressResult = 'click' | 'drag';

interface Press {
  pointerId: number;
  button: number;
  x: number;
  y: number;
  dragging: boolean;
}

export class ClickTracker {
  private press: Press | null = null;

  constructor(private readonly thresholdPx = CLICK_THRESHOLD_PX) {}

  /** A button went down. A second pointer while one is down is ignored. */
  down(pointerId: number, button: number, x: number, y: number): void {
    if (this.press) return;
    this.press = { pointerId, button, x, y, dragging: false };
  }

  /** The pointer moved. Returns true while the current press is a drag. */
  move(pointerId: number, x: number, y: number): boolean {
    const p = this.press;
    if (!p || p.pointerId !== pointerId) return false;
    if (!p.dragging && Math.hypot(x - p.x, y - p.y) >= this.thresholdPx) p.dragging = true;
    return p.dragging;
  }

  /**
   * The button went up. Returns what the press was, with the button that
   * started it, or null if this pointer had no press.
   */
  up(pointerId: number, x: number, y: number): { result: PressResult; button: number } | null {
    const p = this.press;
    if (!p || p.pointerId !== pointerId) return null;
    this.move(pointerId, x, y);
    this.press = null;
    return { result: p.dragging ? 'drag' : 'click', button: p.button };
  }

  /** Forget the press (pointer cancelled or window lost focus). */
  cancel(): void {
    this.press = null;
  }
}
