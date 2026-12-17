// Design mode state shared by render/ and ui/ (GDD 4.5).
//
// render/ and ui/ may not import each other, so they meet here, like the
// selection in selection.ts:
// - design mode on/off: set by ui/ (HUD button, key B), render/ swaps to
//   the 2D top-down view;
// - plan preview: ui/ owns the plan (Zustand store) and puts here what
//   render/ must draw;
// - pointer in the design view: render/ turns a click into a ground point,
//   ui/ decides what it means (place an object, select one).
import type { PlanItem } from '../shared/plan';
import type { Vec2 } from '../shared/types';

type Listener<T> = (value: T) => void;

/** A small value that others can watch. */
function watchable<T>(initial: T) {
  let value = initial;
  const listeners = new Set<Listener<T>>();
  return {
    get: () => value,
    set(next: T) {
      if (Object.is(next, value)) return;
      value = next;
      for (const listener of listeners) listener(next);
    },
    on(callback: Listener<T>): () => void {
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
  };
}

// ---- Design mode on/off ----

const mode = watchable(false);

export const isDesignMode = mode.get;
export const setDesignMode = mode.set;
/** Calls callback on every switch. Returns a function that stops it. */
export const onDesignMode = mode.on;

// ---- Plan preview (ui -> render) ----

/** What render/ draws over the design view. */
export interface PlanPreview {
  items: readonly PlanItem[];
  problemKeys: readonly number[]; // plan items with a problem (drawn red)
  selectedKey: number | null; // selected plan item
  selectedStructureId: number | null; // selected built structure
  guide: readonly [Vec2, Vec2] | null; // line being drawn (first side of a rectangle)
  snap: Vec2 | null; // point the road being drawn snapped to (road end, city road)
  /** Places no road would reach after the plan (shared/roadGraph.ts): warning marks. */
  pathWarnings: readonly Vec2[];
}

const EMPTY_PREVIEW: PlanPreview = {
  items: [],
  problemKeys: [],
  selectedKey: null,
  selectedStructureId: null,
  guide: null,
  snap: null,
  pathWarnings: [],
};

const preview = watchable<PlanPreview>(EMPTY_PREVIEW);

export const getPlanPreview = preview.get;
export const setPlanPreview = preview.set;
export const onPlanPreview = preview.on;

// ---- Pointer in the design view (render -> ui) ----

/**
 * Left click on the map (ground point in meters), the cursor moving over
 * the map (at most once per frame), or right click (cancel). mpp is the
 * zoom (meters per CSS pixel), so snapping can reach a fixed distance on
 * screen.
 */
export type DesignPointer =
  | { type: 'click'; at: Vec2; mpp: number }
  | { type: 'move'; at: Vec2; mpp: number }
  | { type: 'cancel' };

const pointerListeners = new Set<Listener<DesignPointer>>();

export function emitDesignPointer(event: DesignPointer): void {
  for (const listener of pointerListeners) listener(event);
}

export function onDesignPointer(callback: Listener<DesignPointer>): () => void {
  pointerListeners.add(callback);
  return () => pointerListeners.delete(callback);
}
