// Polygon and overlap checks, used by sim (validation) and render (build preview).
// The polygon checks are filled in a later task.
import type { ContainerSize, Vec2, YardBlock, YardSlotSize } from './types';

/** Side of the square play area in meters (docs/architecture.md section 7). */
export const MAP_SIZE_M = 10000;

/**
 * Play area in world coordinates. (0, 0) is the south-west corner,
 * x goes east (0..10000), z goes south, so the area is z -10000..0.
 */
export const MAP_BOUNDS = { minX: 0, maxX: MAP_SIZE_M, minZ: -MAP_SIZE_M, maxZ: 0 } as const;

// ISO container outside sizes in meters (a fixed standard, not a game rule).
export const CONTAINER_LENGTH_M: Record<ContainerSize, number> = { 20: 6.058, 40: 12.192 };
export const CONTAINER_WIDTH_M = 2.438;
export const CONTAINER_HEIGHT_M = 2.59;
export const HIGH_CUBE_HEIGHT_M = 2.9;

/**
 * Unit vector for an angle. 0 = east (+x), counter-clockwise seen from
 * above, so 90 degrees = north (-z).
 */
export function angleToDir(angle: number): Vec2 {
  return { x: Math.cos(angle), z: -Math.sin(angle) };
}

/**
 * Ground position of the middle of a container in a yard block.
 * A 40 ft container uses two bays (bay and bay + 1).
 */
export function yardSlotCenter(
  block: YardBlock,
  slot: YardSlotSize,
  bay: number,
  row: number,
  size: ContainerSize,
): Vec2 {
  const along = angleToDir(block.rotation);
  const across = angleToDir(block.rotation + Math.PI / 2);
  const a = (bay + (size === 40 ? 1 : 0.5)) * slot.slotLengthM;
  const b = (row + 0.5) * slot.rowWidthM;
  return {
    x: block.origin.x + along.x * a + across.x * b,
    z: block.origin.z + along.z * a + across.z * b,
  };
}
