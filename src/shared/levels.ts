// Heights of the built structures (GDD 4.1): the ground under them is
// flattened to GROUND_M, and each kind's top lies a little above it, so it
// shows where they overlap. One place for the sim (where a container
// stands on a truck or a stack, where a spreader goes) and the render (the
// structure models, and the wheels of what drives on them). World heights
// (y, the sea at 0), meters.
import { GROUND_M } from './terrain/heightmap';
import type { StructureType } from './types';

export const STRUCTURE_LEVELS = {
  landY: GROUND_M,
  /** A quay's top: a little above the land, so it shows where it overlaps. */
  quayTopY: GROUND_M + 0.5,
  trestleTopY: GROUND_M + 0.4,
  trestleDeckM: 1.2, // deck thickness
  /** Quay walls and trestle piles reach this far down. */
  underwaterY: -4,
  /**
   * A yard block's top: a little above the city roads of the map (they lie
   * 0.3 m above the ground), so a road under a block does not show through.
   */
  yardTopY: GROUND_M + 0.4,
  yardSlabM: 0.6,
  /** Roads: just above the city roads of the map, just below yard slabs. */
  roadTopY: GROUND_M + 0.35,
  roadSlabM: 0.3,
} as const;

export type StructureLevels = typeof STRUCTURE_LEVELS;

/** Where a quay's trucks, cranes, and hatch covers stand. */
export const QUAY_TOP_Y = STRUCTURE_LEVELS.quayTopY;

/** Where a yard block's stacks, machines, and trucks stand. */
export const YARD_TOP_Y = STRUCTURE_LEVELS.yardTopY;

/**
 * The top that vehicles and machines drive on, for each kind of structure:
 * null for one nothing drives on (the test box). A gate's lanes are road;
 * a truck pool is paved like a yard block.
 */
export function driveTopY(type: StructureType): number | null {
  switch (type) {
    case 'quay':
      return STRUCTURE_LEVELS.quayTopY;
    case 'trestle':
      return STRUCTURE_LEVELS.trestleTopY;
    case 'yardBlock':
    case 'truckPool':
      return STRUCTURE_LEVELS.yardTopY;
    case 'road':
    case 'gate':
      return STRUCTURE_LEVELS.roadTopY;
    case 'testBox':
      return null;
  }
}
