// The mark over the selected object (GDD 7.3.11), between render/ and ui/
// (which may not import each other): render/ writes where the selected
// object (a unit, a ship, or a structure) is on screen every frame it
// moves; ui/ moves its icon and line in the DOM directly (no React state
// per frame). null: nothing selected, or nothing to mark (a container, or
// an object not drawn).

/** The selected object on screen: CSS pixels from the window's top left; off screen: toward it. */
export interface SelectionScreenPoint {
  x: number;
  y: number;
  onScreen: boolean;
}

type Listener = (point: SelectionScreenPoint | null) => void;

let point: SelectionScreenPoint | null = null;
const listeners = new Set<Listener>();

export function setSelectionScreen(next: SelectionScreenPoint | null): void {
  point = next;
  for (const l of listeners) l(next);
}

export const getSelectionScreen = (): SelectionScreenPoint | null => point;

/** Calls callback on every new screen point. Returns a function that stops it. */
export function onSelectionScreen(callback: Listener): () => void {
  listeners.add(callback);
  return () => listeners.delete(callback);
}
