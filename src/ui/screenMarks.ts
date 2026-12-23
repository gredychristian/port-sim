// Placing marks over the 3D view in screen pixels: the tutorial pointer
// (hud/TutorialPointer.tsx) and the mark over the selected object
// (hud/SelectionMarker.tsx). Pure functions, no DOM.

/** A rectangle in CSS pixels (as DOMRect). */
export interface ScreenRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The point of a rectangle nearest to (x, y); null when (x, y) is inside it. */
export function nearestOnRect(
  r: ScreenRect,
  x: number,
  y: number,
): { x: number; y: number } | null {
  if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return null;
  return { x: Math.min(Math.max(x, r.left), r.right), y: Math.min(Math.max(y, r.top), r.bottom) };
}

/**
 * Where the edge arrow of a point off screen goes: from the screen middle
 * toward it, `inset` pixels in from the edge; angle in radians (0 = right,
 * clockwise on screen).
 */
export function edgeSpot(
  p: { x: number; y: number },
  w: number,
  h: number,
  inset: number,
): { x: number; y: number; angle: number } {
  const cx = w / 2;
  const cy = h / 2;
  const dx = p.x - cx;
  const dy = p.y - cy;
  const k = Math.min(
    dx === 0 ? Infinity : (cx - inset) / Math.abs(dx),
    dy === 0 ? Infinity : (cy - inset) / Math.abs(dy),
  );
  return { x: cx + dx * k, y: cy + dy * k, angle: Math.atan2(dy, dx) };
}
