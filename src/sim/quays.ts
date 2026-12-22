// Where ships lie at a quay (GDD 3.4.7): the quay front as a frame, the
// berth point of a ship, and the approach point out at sea in front of it.
// Used by the tugboats (systems/tugs.ts), the carriers (systems/
// deliveries.ts), the cranes, and the sea routes (sim/sea.ts).
//
// Also the lanes of a quay (GDD 4.3, shared/quayLanes.ts): the HMCs stand
// in the lane along the front, the trucks under them in the truck lane
// and drive in the passing lane and the return lane (sim/quayTraffic.ts),
// the hatch covers lie in the cover row (sim/hatches.ts), away from the
// turns at the quay's ends.
import { quayFront } from '../shared/berth';
import { angleToDir } from '../shared/geometry';
import {
  quayLaneLayout,
  quayLanes,
  type QuayLaneLayout,
  type QuayLanes,
} from '../shared/quayLanes';
import type { GameMap, QuayShape, RulesData, ShipClass, Structure, Vec2 } from '../shared/types';
import rulesJson from '../data/rules.json';
import { EQUIPMENT } from './equipment';
import type { World } from './world';

const rules: RulesData = rulesJson;

/** Widest footprint (across) of the equipment of a kind, meters. */
function widestOf(kind: 'hmc' | 'terminalTruck'): number {
  return Math.max(0, ...EQUIPMENT.filter((i) => i.kind === kind).map((i) => i.footprint.widthM));
}

/** The lanes of every quay: for the widest HMC and the widest terminal truck. */
export const QUAY_LANES: QuayLanes = quayLanes(rules.quay, {
  craneWidthM: widestOf('hmc'),
  truckWidthM: widestOf('terminalTruck'),
});

/** The widest terminal truck, meters across (the truck lanes are made for it). */
export const TRUCK_WIDTH_M = widestOf('terminalTruck');

/** The longest terminal truck, meters (a truck pool slot is this long). */
export const TRUCK_LENGTH_M = Math.max(
  0,
  ...EQUIPMENT.filter((i) => i.kind === 'terminalTruck').map((i) => i.footprint.lengthM),
);

export type Quay = Structure & QuayShape;

/** The lanes of a quay (squeezed onto an old quay narrower than them). */
export function laneLayout(quay: QuayShape): QuayLaneLayout {
  return quayLaneLayout(QUAY_LANES, quay.widthM);
}

/** True when a quay is narrower than rules.json quay.minWidthM (an old one): no new ship berths there. */
export function quayTooNarrow(quay: QuayShape): boolean {
  return quay.widthM < QUAY_LANES.minWidthM - 1e-6;
}

/** Radius of the trucks' turns between the passing lane and the return lane, meters. */
export function turnRadiusM(quay: QuayShape): number {
  const l = laneLayout(quay);
  return Math.max(0.5, Math.min(rules.quay.turnRadiusM, (l.returnM - l.passM) / 2));
}

/**
 * Half the length of the straight part of the truck lanes, from the quay's
 * middle: past it, at each end, the trucks turn, and no cover lies there.
 */
export function straightHalfM(quay: QuayShape): number {
  const end = quay.lengthM / 2 - rules.quay.turnMarginM - TRUCK_WIDTH_M / 2;
  return Math.max(0, end - turnRadiusM(quay));
}

const dist = (a: Vec2, b: Vec2) => Math.hypot(b.x - a.x, b.z - a.z);
export const add = (p: Vec2, d: Vec2, k: number): Vec2 => ({ x: p.x + d.x * k, z: p.z + d.z * k });

/** The front edge of a quay as a frame: start point, along the edge, and out to sea. */
export function quayFrame(quay: Quay, map: GameMap): { start: Vec2; along: Vec2; out: Vec2 } {
  const [a, b] = quayFront(quay, map, rules.berth).edge;
  const len = dist(a, b) || 1;
  const along = { x: (b.x - a.x) / len, z: (b.z - a.z) / len };
  // Out = across the edge, away from the quay's center.
  const mid = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
  const side = (mid.x - quay.center.x) * -along.z + (mid.z - quay.center.z) * along.x;
  const out = side >= 0 ? { x: -along.z, z: along.x } : { x: along.z, z: -along.x };
  return { start: a, along, out };
}

/** Where the middle of a ship lies when berthed atM along the quay front. */
export function berthPoint(quay: Quay, map: GameMap, atM: number, cls: ShipClass): Vec2 {
  const f = quayFrame(quay, map);
  return add(add(f.start, f.along, atM), f.out, cls.beamM / 2 + rules.ships.berthGapM);
}

/**
 * The approach point of a berth: ships.approachOffsetM out to sea from
 * the berth point. Ships come here over the sea grid (sim/sea.ts), and are
 * pushed sideways onto the quay from it.
 */
export function approachPoint(quay: Quay, map: GameMap, atM: number, cls: ShipClass): Vec2 {
  return add(
    berthPoint(quay, map, atM, cls),
    quayFrame(quay, map).out,
    rules.ships.approachOffsetM,
  );
}

export function quayOf(w: World, id: number | undefined): Quay | undefined {
  const s = w.structures.find((x) => x.id === id);
  return s?.type === 'quay' ? s : undefined;
}

/** Direction from the quay out to sea, across its front (without a map: its left side). */
export function quayOut(w: World, quay: Quay): Vec2 {
  return w.map ? quayFrame(quay, w.map).out : angleToDir(quay.rotation + Math.PI / 2);
}

/** A point of a quay: `along` meters from its middle along its length, `fromFrontM` in from its front. */
export function quayPoint(w: World, quay: Quay, along: number, fromFrontM: number): Vec2 {
  const out = quayOut(w, quay);
  const d = angleToDir(quay.rotation);
  const k = quay.widthM / 2 - fromFrontM;
  return {
    x: quay.center.x + d.x * along + out.x * k,
    z: quay.center.z + d.z * along + out.z * k,
  };
}
