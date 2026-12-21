// Where containers stand on a truck's 40 ft chassis (GDD 3.5 and 7.1.5,
// Tasks 36 and 39). Shared by the sim (where the HMC puts a container on a
// terminal truck, sim/craneWork.ts truckTarget) and the render (the
// chassis model's twistlocks, the containers drawn on it).
//
// Offsets are along the chassis deck, from the middle of its 40 ft slot,
// + toward the tractor. The deck's middle is the truck's position.
import { CONTAINER_LENGTH_M } from './geometry';
import type { ChassisSlot } from './types';

/** The gap between two 20 ft containers end to end in one 40 ft slot (ISO 668: 76 mm). */
export const TWIN_GAP_M = CONTAINER_LENGTH_M[40] - 2 * CONTAINER_LENGTH_M[20];

/**
 * The offset of a container's middle on the chassis: a 40 ft, or a lone
 * 20 ft on the middle twistlocks, has no slot (0); of two 20 ft, the fore
 * one stands at the front end of the 40 ft slot, the aft one at its rear
 * end, the twin gap between them.
 */
export function chassisSlotOffsetM(slot: ChassisSlot | undefined): number {
  if (!slot) return 0;
  const end = CONTAINER_LENGTH_M[40] / 2 - CONTAINER_LENGTH_M[20] / 2;
  return slot === 'fore' ? end : -end;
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
