// Choosing a model's LOD by its distance to the camera (docs/architecture.md,
// "Model 3D prosedural"). No Three.js and no DOM, so Vitest can test it.
//
// LOD0 shows the details (corrugation, doors, castings), which only read
// on screen up close: at 150 m a 28 cm corrugation pitch is about two
// pixels on a 1080p screen. Farther away LOD1 (the silhouette) looks the
// same and costs a fraction of the triangles. The switch has a small
// margin (hysteresis), so a model right at the limit does not flicker
// between the two while the camera moves a little.

export type Lod = 0 | 1;

/** Closer than this, a model is drawn in LOD0. */
export const LOD0_MAX_DISTANCE_M = 150;
/** A model in LOD0 goes back to LOD1 only this much farther away. */
export const LOD_MARGIN_M = 15;

/** The LOD for a model at this distance, given the one it has now. */
export function chooseLod(distanceM: number, current: Lod): Lod {
  const limit = current === 0 ? LOD0_MAX_DISTANCE_M + LOD_MARGIN_M : LOD0_MAX_DISTANCE_M;
  return distanceM < limit ? 0 : 1;
}

/** Axis-aligned box, for distances to a group of models. */
export interface Box3Like {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

/** Distance from a point to the nearest point of a box (0 inside it). */
export function distanceToBox(x: number, y: number, z: number, b: Box3Like): number {
  const dx = Math.max(b.minX - x, 0, x - b.maxX);
  const dy = Math.max(b.minY - y, 0, y - b.maxY);
  const dz = Math.max(b.minZ - z, 0, z - b.maxZ);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}
