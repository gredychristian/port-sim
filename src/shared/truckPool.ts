// The parking of a truck pool (GDD 3.5.1, TruckPoolShape): the lot is cut
// into lanes along its length (rules.json truckPool.laneM wide, edgeM kept
// clear at the sides), and each lane into slots one behind another, a
// truck long with gapM between them. Every truck faces the same way, the
// pool's rotation (+ along its length): it drives out forward, at the
// front end. Slots are numbered lane by lane, from the front of each lane,
// so the trucks queue toward the exit.
//
// Computed from the shape each time (only the shape is saved). Used by the
// sim (where a truck parks: systems/jobs.ts) and the render (the lane
// lines, render/models/truckPool.ts).
import { angleToDir } from './geometry';
import type { RectShape, TruckPoolRules, Vec2 } from './types';

/** One parking slot: where the truck's middle stands, and the way it faces. */
export interface PoolSlot {
  pos: Vec2;
  heading: number;
  lane: number;
  place: number; // 0 = the front of its lane
}

/** How the lot is cut: lanes across, slots along each lane, and the leftover room. */
export interface PoolLayout {
  lanes: number;
  perLane: number;
  laneM: number; // the lanes share the width left after the edges
}

export function poolLayout(
  shape: Pick<RectShape, 'lengthM' | 'widthM'>,
  rules: TruckPoolRules,
  truckLengthM: number,
): PoolLayout {
  const across = shape.widthM - 2 * rules.edgeM;
  const along = shape.lengthM - 2 * rules.edgeM;
  const lanes = Math.max(0, Math.floor(across / rules.laneM + 1e-9));
  const perLane = Math.max(
    0,
    Math.floor((along + rules.gapM) / (truckLengthM + rules.gapM) + 1e-9),
  );
  return { lanes, perLane, laneM: lanes > 0 ? across / lanes : 0 };
}

/** The slots of a pool, lane by lane from the front (see the top of this file). */
export function poolSlots(
  shape: RectShape,
  rules: TruckPoolRules,
  truckLengthM: number,
): PoolSlot[] {
  const { lanes, perLane, laneM } = poolLayout(shape, rules, truckLengthM);
  const d = angleToDir(shape.rotation);
  const left = { x: d.z, z: -d.x };
  const front = shape.lengthM / 2 - rules.edgeM - truckLengthM / 2;
  const out: PoolSlot[] = [];
  for (let lane = 0; lane < lanes; lane++) {
    const across = -shape.widthM / 2 + rules.edgeM + (lane + 0.5) * laneM;
    for (let place = 0; place < perLane; place++) {
      const along = front - place * (truckLengthM + rules.gapM);
      out.push({
        pos: {
          x: shape.center.x + d.x * along + left.x * across,
          z: shape.center.z + d.z * along + left.z * across,
        },
        heading: shape.rotation,
        lane,
        place,
      });
    }
  }
  return out;
}
