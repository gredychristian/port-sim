// Between ui/ and render/ for the equipment screen (GDD 3.5 and 7.3): the
// UI asks for a still picture of an item's 3D model, or for the model drawn
// live in a canvas it owns (orbit camera, the model at work). render/
// provides the viewer when it starts (render/equipmentViewer.ts); ui/ and
// render/ may not import each other.
import type { EquipmentItem } from '../shared/types';

export interface ModelViewer {
  /** Draws the item's model live into canvas, until the returned function is called. */
  mount(canvas: HTMLCanvasElement, item: EquipmentItem): () => void;
  /** A still picture of the item's model (a data URL, kept once made), or null without a model. */
  thumbnail(item: EquipmentItem): string | null;
}

let viewer: ModelViewer | null = null;

/** render/ hands its viewer over (null when it is disposed). */
export function provideModelViewer(v: ModelViewer | null): void {
  viewer = v;
}

/** The viewer, or null before the renderer started (and in tests). */
export function getModelViewer(): ModelViewer | null {
  return viewer;
}
