// Where ships lie at a quay (GDD 3.4.7): the quay front as a frame, the
// berth point of a ship, and the approach point out at sea in front of it.
// Used by the tugboats (systems/tugs.ts), the carriers (systems/
// deliveries.ts), the cranes, and the sea routes (sim/sea.ts).
import { quayFront } from '../shared/berth';
import type { GameMap, QuayShape, RulesData, ShipClass, Structure, Vec2 } from '../shared/types';
import rulesJson from '../data/rules.json';
import type { World } from './world';

const rules: RulesData = rulesJson;

export type Quay = Structure & QuayShape;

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
