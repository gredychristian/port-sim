// Polygon and overlap checks, used by sim (validation) and render (build preview).
// The checks are filled in a later task.

/** Side of the square play area in meters (docs/architecture.md section 7). */
export const MAP_SIZE_M = 10000;

/**
 * Play area in world coordinates. (0, 0) is the south-west corner,
 * x goes east (0..10000), z goes south, so the area is z -10000..0.
 */
export const MAP_BOUNDS = { minX: 0, maxX: MAP_SIZE_M, minZ: -MAP_SIZE_M, maxZ: 0 } as const;
