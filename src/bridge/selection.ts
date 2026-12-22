// Which object the player has selected (id from world.nextId, or null).
//
// render/ finds the object under the cursor and sets it here; ui/ (the
// Zustand store) and render/ (highlight) listen. It lives in bridge/
// because render/ and ui/ may not import each other.

type Listener = (id: number | null) => void;

let selectedId: number | null = null;
const listeners = new Set<Listener>();

export function getSelectedId(): number | null {
  return selectedId;
}

/** Selects an object, or clears the selection with null. */
export function setSelectedId(id: number | null): void {
  if (id === selectedId) return;
  selectedId = id;
  for (const listener of listeners) listener(id);
}

const focusListeners = new Set<(id: number) => void>();

/** Selects an object and asks the 3D view to center the camera on it (a notice click). */
export function focusObject(id: number): void {
  setSelectedId(id);
  for (const listener of focusListeners) listener(id);
}

/** Calls callback whenever an object is to be centered in view. Returns a function that stops it. */
export function onFocus(callback: (id: number) => void): () => void {
  focusListeners.add(callback);
  return () => focusListeners.delete(callback);
}

/** Calls callback on every change of the selection. Returns a function that stops it. */
export function onSelection(callback: Listener): () => void {
  listeners.add(callback);
  return () => listeners.delete(callback);
}
