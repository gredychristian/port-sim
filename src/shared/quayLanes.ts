// The lanes of a quay (GDD 4.3), from the water inward:
// 1. the HMC lane, along the quay front: the cranes stand and move here;
// 2. the truck lane, under the crane: a truck stands here to hand a
//    container to the crane or take one from it;
// 3. the passing lane, beside it: trucks drive along the quay here, past
//    the ones standing under the cranes (and a second truck of a crane
//    waits here, still in its reach);
// 4. the cover row: hatch covers stacked on the quay; behind it, as far as
//    the quay is wide, a buffer;
// 5. the return lane, along the back of the quay: trucks drive back the
//    other way. Near each end of the quay a truck turns from the passing
//    lane into the return lane (and back), on rules.json quay.turnRadiusM;
//    no cover lies there.
// A quay is at least rules.json quay.minWidthM wide, and never narrower
// than all the lanes (shared/plan.ts), so every quay has room for the
// largest crane, its trucks, and the hatch covers of the ships at it.
//
// Each front lane is given as the distance from the quay front to its
// middle, meters; the return lane from the quay's back. No Three.js, no
// DOM: the sim, the design mode, and the render use it.
import type { QuayRules } from './types';

/** The sizes the lanes are made for: the widest HMC and the widest terminal truck. */
export interface QuayLaneSizes {
  craneWidthM: number;
  truckWidthM: number;
}

/** Distances from the quay front to the middle of each lane, and the narrowest quay. */
export interface QuayLanes {
  craneM: number;
  truckM: number;
  passM: number;
  coverM: number;
  /** The return lane's middle, from the quay's back. */
  returnFromBackM: number;
  /** Front gap, every lane, and the gaps between them. */
  lanesM: number;
  /** The narrowest quay that may be built: rules.json quay.minWidthM, or all the lanes. */
  minWidthM: number;
}

export function quayLanes(rules: QuayRules, sizes: QuayLaneSizes): QuayLanes {
  const craneFrom = rules.frontGapM;
  const truckFrom = craneFrom + sizes.craneWidthM + rules.laneGapM;
  const passFrom = truckFrom + sizes.truckWidthM + rules.laneGapM;
  const coverFrom = passFrom + sizes.truckWidthM + rules.laneGapM;
  const lanesM = coverFrom + rules.coverRowM + rules.returnLaneM;
  return {
    craneM: craneFrom + sizes.craneWidthM / 2,
    truckM: truckFrom + sizes.truckWidthM / 2,
    passM: passFrom + sizes.truckWidthM / 2,
    coverM: coverFrom + rules.coverRowM / 2,
    returnFromBackM: rules.returnLaneM / 2,
    lanesM,
    minWidthM: Math.max(rules.minWidthM, Math.ceil(lanesM - 1e-9)),
  };
}

/** The lanes of one quay, its return lane measured from its front. */
export interface QuayLaneLayout {
  craneM: number;
  truckM: number;
  passM: number;
  coverM: number;
  returnM: number;
  /** Scale of the front lanes: 1, less on an old quay narrower than the lanes (squeezed onto it). */
  squeeze: number;
}

/** Where the lanes lie on a quay widthM wide. */
export function quayLaneLayout(lanes: QuayLanes, widthM: number): QuayLaneLayout {
  const k = Math.min(1, widthM / lanes.lanesM);
  return {
    craneM: lanes.craneM * k,
    truckM: lanes.truckM * k,
    passM: lanes.passM * k,
    coverM: lanes.coverM * k,
    returnM: widthM - lanes.returnFromBackM * k,
    squeeze: k,
  };
}
