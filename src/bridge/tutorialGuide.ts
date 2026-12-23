// The tutorial's pointer in the view (GDD 7.5.13), between ui/ and render/
// (which may not import each other):
// - targets (ui -> render): what the active card points at, an object by
//   id (a unit or a ship, which move) or a ground point;
// - screen points (render -> ui): where those are on screen, written by
//   render/ every frame but only when they moved, so ui/ can move its marks
//   in the DOM directly (no React state per frame);
// - look requests (ui -> render): slide the 3D camera to the targets, or
//   the design view to a box (with the screen edges the HUD covers).
import type { Vec2 } from '../shared/types';

type Listener<T> = (value: T) => void;

export type GuideTarget =
  { kind: 'object'; id: number; label?: string } | { kind: 'ground'; at: Vec2; label?: string };

/** A target on screen: CSS pixels from the window's top left; off screen: toward it, at the edge. */
export interface GuideScreenPoint {
  x: number;
  y: number;
  onScreen: boolean;
  label: string | null;
}

/** Screen edges the HUD covers (CSS pixels): a box is fitted inside the rest. */
export interface ScreenPads {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export type LookRequest =
  | { kind: 'targets'; targets: readonly GuideTarget[] }
  | { kind: 'box'; min: Vec2; max: Vec2; pads: ScreenPads };

function channel<T>() {
  const listeners = new Set<Listener<T>>();
  return {
    emit(value: T) {
      for (const l of listeners) l(value);
    },
    on(callback: Listener<T>): () => void {
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
  };
}

// ---- Targets (ui -> render) ----

let targets: readonly GuideTarget[] = [];
let targetsKey = '[]';
const targetsChannel = channel<readonly GuideTarget[]>();

/** Sets what the pointer shows; nothing happens when it is the same as now. */
export function setGuideTargets(next: readonly GuideTarget[]): void {
  const key = JSON.stringify(next);
  if (key === targetsKey) return;
  targetsKey = key;
  targets = next;
  targetsChannel.emit(next);
}

export const getGuideTargets = (): readonly GuideTarget[] => targets;
export const onGuideTargets = targetsChannel.on;

// ---- Screen points (render -> ui) ----

let screen: readonly GuideScreenPoint[] = [];
const screenChannel = channel<readonly GuideScreenPoint[]>();

export function setGuideScreen(points: readonly GuideScreenPoint[]): void {
  screen = points;
  screenChannel.emit(points);
}

export const getGuideScreen = (): readonly GuideScreenPoint[] => screen;
export const onGuideScreen = screenChannel.on;

// ---- Look requests (ui -> render) ----

const lookChannel = channel<LookRequest>();

/** Asks the view to slide to the targets (3D) or to a box (design view). */
export const requestLook = lookChannel.emit;
export const onLookRequest = lookChannel.on;
