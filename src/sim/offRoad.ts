// Driving off the road (docs/architecture.md section 8): a land unit or a
// cargo owner's truck that has come by road drives the last bit to its
// service spot (into a yard block's drive lane, onto its line in a block,
// into a quay's HMC lane, into the gate) straight, at its own speed. The
// way back onto the road is the vehicle's lead (systems/vehicles.ts).
//
// The progress is the body's position itself, and the spot it drives to is
// saved with it (Unit.parkAt, Job.truckTo), so a save in the middle goes on
// from there. No random numbers here.
import type { Unit, Vec2 } from '../shared/types';
import { vehicleSpec } from './systems/vehicles';
import { unitSpeedFactor } from './upgrades';

/** Something that stands somewhere, facing some way. */
export interface Body {
  pos: Vec2;
  heading: number;
}

/**
 * Moves a body at most stepM meters straight toward `to`, facing the way it
 * moves. True once it is there.
 */
export function moveToward(body: Body, to: Vec2, stepM: number): boolean {
  const dx = to.x - body.pos.x;
  const dz = to.z - body.pos.z;
  const d = Math.hypot(dx, dz);
  if (d <= stepM + 1e-9) {
    body.pos = { x: to.x, z: to.z };
    return true;
  }
  const k = stepM / d;
  body.pos = { x: body.pos.x + dx * k, z: body.pos.z + dz * k };
  body.heading = Math.atan2(-dz, dx);
  return false;
}

/** A land unit's top speed off the road, m/s: as on the road, with its upgrade. */
export function unitSpeedMs(u: Unit): number {
  return vehicleSpec(u.equipmentId).topSpeedMs * unitSpeedFactor(u);
}
