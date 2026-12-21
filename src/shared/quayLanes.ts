// The lanes of a quay (GDD 4.3), from the water inward:
// 1. the HMC lane, along the quay front: the cranes stand and move here;
// 2. the truck lane, under the crane: trucks stand here to hand a
//    container to the crane or take one from it;
// 3. the cover row: hatch covers stacked on the quay, and a buffer;
// 4. the return road: trucks drive back the other way.
// A quay is at least as wide as all of them (shared/plan.ts), so every quay
// has room for the hatch covers of the ships at it.
//
// Each lane is given as the distance from the quay front to its middle,
// meters. No Three.js, no DOM: the sim, the design mode, and the render
// use it.
import type { QuayRules } from './types';

/** The sizes the lanes are made for: the widest HMC and the widest terminal truck. */
export interface QuayLaneSizes {
  craneWidthM: number;
  truckWidthM: number;
}

/** Distances from the quay front to the middle of each lane, and the width of them all. */
export interface QuayLanes {
  craneM: number;
  truckM: number;
  coverM: number;
  returnM: number;
  /** The narrowest quay: front gap, every lane, and the gaps between them. */
  widthM: number;
}

export function quayLanes(rules: QuayRules, sizes: QuayLaneSizes): QuayLanes {
  const craneFrom = rules.frontGapM;
  const truckFrom = craneFrom + sizes.craneWidthM + rules.laneGapM;
  const coverFrom = truckFrom + sizes.truckWidthM + rules.laneGapM;
  const returnFrom = coverFrom + rules.coverRowM;
  return {
    craneM: craneFrom + sizes.craneWidthM / 2,
    truckM: truckFrom + sizes.truckWidthM / 2,
    coverM: coverFrom + rules.coverRowM / 2,
    returnM: returnFrom + rules.returnLaneM / 2,
    widthM: returnFrom + rules.returnLaneM,
  };
}
