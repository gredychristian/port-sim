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
import type { Junction } from '../shared/roadGraph';
import type { StructureShape, Vec2 } from '../shared/types';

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

/**
 * The tutorial's example for the active build step (GDD 7.5.12,
 * ui/tutorialLayout.ts): shapes still to draw (dashed, accent fill),
 * numbered click points (the next one pulses), one-way road arrows.
 */
export interface ExampleView {
  shapes: readonly StructureShape[];
  points: readonly { at: Vec2; n: number; next: boolean }[];
  arrows: readonly (readonly [Vec2, Vec2])[];
}

/**
 * What render/ draws over the design view. A resize is sent as a build
 * item of the new shape (same key); the structure it changes is listed in
 * resizedIds, so the structures layer hides it in the design view.
 */
export interface PlanPreview {
  items: readonly PlanItem[];
  problemKeys: readonly number[]; // plan items with a problem (drawn red)
  selectedKey: number | null; // selected plan item
  selectedStructureId: number | null; // selected built structure
  resizedIds: readonly number[]; // built structures the plan gives a new size
  guide: readonly Vec2[] | null; // line being drawn (a rectangle's first side, a road's bend)
  guides: readonly (readonly [Vec2, Vec2])[]; // dashed lines a side lined up with
  dashM: number; // dash length of those lines, meters (a few pixels at this zoom)
  snap: Vec2 | null; // point the road being drawn snapped to (road end, city road)
  handles: readonly Vec2[]; // where the sides of the selected quay or yard can be grabbed
  /** Junctions of the roads after the plan: road markings stop there. */
  junctions: readonly Junction[];
  /** Places no road would reach after the plan (shared/roadGraph.ts): warning marks. */
  pathWarnings: readonly Vec2[];
  /** Planned yard blocks (by item key): the way their trucks drive, after the plan (yardLane). */
  yardDirs: readonly (readonly [number, 1 | -1])[];
  /** The tutorial's example (null: none). */
  example: ExampleView | null;
}

const EMPTY_PREVIEW: PlanPreview = {
  items: [],
  problemKeys: [],
  selectedKey: null,
  selectedStructureId: null,
  resizedIds: [],
  guide: null,
  guides: [],
  dashM: 4,
  snap: null,
  handles: [],
  junctions: [],
  pathWarnings: [],
  yardDirs: [],
  example: null,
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
