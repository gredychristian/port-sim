// Where containers stand on a truck's 40 ft chassis (GDD 7.1.5, Task 36).
// Shared by the render (the chassis model's twistlocks, the containers
// drawn on it) and the tests; the sim may use it when a truck carries two.
//
// Offsets are along the chassis deck, from the middle of its 40 ft slot,
// + toward the tractor. The deck's middle is where the HMC puts a
// container (sim/craneWork.ts truckTarget: the truck's position).
import { CONTAINER_LENGTH_M } from './geometry';
import type { ContainerSize } from './types';

/** The gap between two 20 ft containers end to end in one 40 ft slot (ISO 668: 76 mm). */
export const TWIN_GAP_M = CONTAINER_LENGTH_M[40] - 2 * CONTAINER_LENGTH_M[20];

/** One container on a chassis. */
export interface ChassisLoad {
  id: number;
  size: ContainerSize;
}

/**
 * The offset of each container's middle (by id):
 * - one container, a 40 ft or a lone 20 ft (on the middle twistlocks): 0;
 * - two 20 ft: one at each end of the 40 ft slot, the twin gap between them,
 *   the lower id at the front;
 * - anything else (the sim never plans it): end to end from the front.
 */
export function chassisLoadOffsets(loads: readonly ChassisLoad[]): Map<number, number> {
  const out = new Map<number, number>();
  if (loads.length === 1) {
    out.set(loads[0]!.id, 0);
    return out;
  }
  const sorted = [...loads].sort((a, b) => a.id - b.id);
  let front = CONTAINER_LENGTH_M[40] / 2;
  for (const l of sorted) {
    const len = CONTAINER_LENGTH_M[l.size];
    out.set(l.id, front - len / 2);
    front -= len + TWIN_GAP_M;
  }
  return out;
}

/**
 * Along-deck positions of the twistlock pairs, rear to front: the 40 ft
 * corners, a lone 20 ft's corners, and the inner ends of two 20 ft.
 */
export function chassisTwistlocksM(): number[] {
  const end = CONTAINER_LENGTH_M[40] / 2;
  const mid20 = CONTAINER_LENGTH_M[20] / 2;
  const twin = TWIN_GAP_M / 2;
  return [-end, -mid20, -twin, twin, mid20, end];
}
