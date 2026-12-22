// Where equipment unloaded from a carrier parks on a quay (GDD 3.5.4.2):
// off every lane trucks and HMCs use, never on another unit.
//
// In the quay's own frame (u along from its middle, f in from its front),
// the lanes are, from the front: the HMC lane, the truck lane, the passing
// lane, the cover row, and at the back the return lane (shared/quayLanes.ts).
// The parking zone is what lies between the cover row and the return lane,
// rules.json quay.parkGapM clear of both, and only along the straight part
// of the truck loop (sim/quays.ts straightHalfM): past it the trucks turn
// from the passing lane into the return lane.
//
// A unit parks facing along the quay when it fits across the zone so,
// else across it (an RTG is wider than it is long). Of the free spots,
// the one nearest (along) to where it comes from; rows from the cover row
// back when the zone is deep enough for more than one. Every land unit
// standing on the quay (or on its way to a spot) is kept parkGapM clear.
// null = no room: the unit waits on board (systems/deliveries.ts).
// No random numbers here.
import { angleToDir } from '../shared/geometry';
import type { RulesData, Unit, Vec2 } from '../shared/types';
import rulesJson from '../data/rules.json';
import { equipmentItem } from './equipment';
import { laneLayout, quayOut, quayPoint, straightHalfM, type Quay } from './quays';
import { isLandUnit } from './systems/units';
import type { World } from './world';

const rules: RulesData = rulesJson;

/** Spots tried along the quay this far apart, meters. */
const STEP_M = 1;
const EPS = 1e-6;

/** The parking zone of a quay, in its frame: |u| <= halfU, f0 <= f <= f1. */
export interface ParkZone {
  halfU: number;
  f0: number;
  f1: number;
}

export function parkZone(quay: Quay): ParkZone {
  const l = laneLayout(quay);
  const gap = rules.quay.parkGapM;
  return {
    halfU: straightHalfM(quay),
    f0: l.coverM + (rules.quay.coverRowM * l.squeeze) / 2 + gap,
    f1: l.returnM - (rules.quay.returnLaneM * l.squeeze) / 2 - gap,
  };
}

/** A point in the quay's frame. */
export function quayLocal(w: World, quay: Quay, p: Vec2): { u: number; f: number } {
  const d = angleToDir(quay.rotation);
  const out = quayOut(w, quay);
  const dx = p.x - quay.center.x;
  const dz = p.z - quay.center.z;
  return { u: dx * d.x + dz * d.z, f: quay.widthM / 2 - (dx * out.x + dz * out.z) };
}

/** Half the size of a unit's footprint along the quay (u) and across it (f). */
export function halfExtents(quay: Quay, u: Unit, heading = u.heading): { hu: number; hf: number } {
  const fp = equipmentItem(u.equipmentId)?.footprint ?? { lengthM: 0, widthM: 0 };
  const rel = heading - quay.rotation;
  const c = Math.abs(Math.cos(rel));
  const s = Math.abs(Math.sin(rel));
  return {
    hu: (c * fp.lengthM + s * fp.widthM) / 2,
    hf: (s * fp.lengthM + c * fp.widthM) / 2,
  };
}

export interface ParkSpot {
  pos: Vec2;
  heading: number;
}

/**
 * A free spot on the quay for unit u (see the top), nearest to `nearU`
 * meters along it; null when there is none.
 */
export function quayParkSpot(w: World, quay: Quay, u: Unit, nearU: number): ParkSpot | null {
  const zone = parkZone(quay);
  const gap = rules.quay.parkGapM;
  // Land units standing on or by the quay (a unit driving to its spot counts as there).
  const others = w.units
    .filter(
      (o) =>
        o !== u &&
        isLandUnit(o) &&
        (o.parkAt !== undefined || (o.state !== 'traveling' && o.state !== 'delivering')),
    )
    .map((o) => ({ ...quayLocal(w, quay, o.parkAt ?? o.pos), ...halfExtents(quay, o) }))
    .filter((o) => Math.abs(o.u) <= quay.lengthM / 2 + 50 && o.f > -50 && o.f < quay.widthM + 50);
  for (const rel of [0, Math.PI / 2]) {
    const heading = quay.rotation + rel;
    const { hu, hf } = halfExtents(quay, u, heading);
    const maxU = zone.halfU - hu;
    if (maxU < -EPS || zone.f1 - zone.f0 < 2 * hf - EPS) continue;
    const free = (cu: number, cf: number) =>
      others.every(
        (o) =>
          Math.abs(o.u - cu) >= o.hu + hu + gap - EPS ||
          Math.abs(o.f - cf) >= o.hf + hf + gap - EPS,
      );
    // Every spot along the straight part, nearest to nearU first (ties: the lower u).
    const n = Math.floor((2 * Math.max(maxU, 0)) / STEP_M + EPS);
    const along = Array.from({ length: n + 1 }, (_, i) => -Math.max(maxU, 0) + i * STEP_M).sort(
      (a, b) => Math.abs(a - nearU) - Math.abs(b - nearU) || a - b,
    );
    for (const cu of along) {
      for (let cf = zone.f0 + hf; cf <= zone.f1 - hf + EPS; cf += 2 * hf + gap) {
        if (free(cu, cf)) return { pos: quayPoint(w, quay, cu, cf), heading };
      }
    }
  }
  return null;
}
