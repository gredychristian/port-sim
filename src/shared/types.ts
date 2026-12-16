// Shared data types (docs/architecture.md sections 7 and 9).
// Used by both the sim worker and the main thread, so this file must not
// import Three.js, React, or touch the DOM.
// All numbers are SI units: meters, seconds, m/s, tons.
import type { GameStartDate } from './time';

/** A point on the flat ground. x = east, z = south (Three.js axes), in meters. */
export interface Vec2 {
  x: number;
  z: number;
}

export type GameMode = 'sandbox' | 'career';

export type ContainerSize = 20 | 40;

export type ContainerFlow = 'import' | 'export';

/**
 * Where a container is right now.
 * bay is counted in 20 ft slots: a 40 ft container uses two bays in a row,
 * and bay points to the first one. tier 1 = bottom.
 */
export type ContainerLoc =
  | { at: 'ship'; shipId: number; bay: number; row: number; tier: number }
  | { at: 'yard'; blockId: number; bay: number; row: number; tier: number }
  | { at: 'unit'; unitId: number } // being lifted by a crane or carried by a truck
  | { at: 'gateTruck'; truckId: number } // external truck of the cargo owner
  | { at: 'gone' }; // has left the terminal (removed on cleanup)

export interface Container {
  id: number; // internal ID, from world.nextId
  code: string; // display code in ISO 6346 style, e.g. "LMBU 123456 7"
  size: ContainerSize;
  highCube: boolean; // 2.90 m tall if true, 2.59 m if false
  weightT: number;
  flow: ContainerFlow;
  lineId: string; // shipping line, see shipping-lines.json
  contractId: number;
  loc: ContainerLoc;
  arrivedAt?: number; // gameTime it entered the yard (storage fee, dwell time)
}

export type ShipState = 'approaching' | 'anchored' | 'towing' | 'berthed' | 'departing' | 'left';

/** A ship currently in the game (runtime state, saved). */
export interface Ship {
  id: number;
  classId: string; // ship class in ships.json
  lineId: string; // shipping line
  contractId: number;
  name: string; // e.g. "MV Lembayung"
  state: ShipState;
  pos: Vec2;
  heading: number; // radians, 0 = east, counter-clockwise seen from above
  anchoredSince?: number; // gameTime; used for the 24 hour wait limit
  berthId?: number;
  tugId?: number;
}

export type EquipmentKind = 'hmc' | 'rtg' | 'reachStacker' | 'terminalTruck' | 'tug';

export type UnitState =
  'onOrder' | 'delivering' | 'idle' | 'working' | 'traveling' | 'inService' | 'broken';

/** One piece of equipment the player owns (runtime state, saved). */
export interface Unit {
  id: number;
  equipmentId: string; // item id in equipment.json
  state: UnitState;
  pos: Vec2;
  heading: number; // radians
  condition: number; // 0..1, drops with use
  hoursUsed: number;
  boughtAt: number; // gameTime
  jobId?: number;
}

export type WeatherState = 'calm' | 'rain' | 'storm';

/** src/data/rules.json. More rule numbers are added as their systems are built. */
export interface RulesData {
  version: number;
  startDate: GameStartDate;
}
