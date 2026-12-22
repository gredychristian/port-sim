// Heights of the built structures (layers/structures.ts and the detailed
// structure models, models/quay.ts, yardBlock.ts, road.ts, gate.ts): one
// place, so the plain shapes of the design view, the detailed models of
// the 3D view, and what stands on them (containers, vehicles) agree. World
// heights (y, the sea at 0), meters.
import { LAND_HEIGHT_M } from '../layers/terrain';

export const STRUCTURE_LEVELS = {
  landY: LAND_HEIGHT_M,
  /** A quay's top: a little above the land, so it shows where it overlaps. */
  quayTopY: LAND_HEIGHT_M + 0.5,
  trestleTopY: LAND_HEIGHT_M + 0.4,
  trestleDeckM: 1.2, // deck thickness
  /** Quay walls and trestle piles reach this far down. */
  underwaterY: -4,
  /**
   * A yard block's top: a little above the city roads of the map (terrain.ts
   * lifts them 0.3 m), so a road under a block does not show through.
   */
  yardTopY: LAND_HEIGHT_M + 0.4,
  yardSlabM: 0.6,
  /** Roads: just above the city roads of the map, just below yard slabs. */
  roadTopY: LAND_HEIGHT_M + 0.35,
  roadSlabM: 0.3,
} as const;

export type StructureLevels = typeof STRUCTURE_LEVELS;
