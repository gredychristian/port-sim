// System: ships sailing in, waiting at the anchorage, and leaving when
// they wait too long (GDD 3.4, docs/architecture.md section 8 point 10).
//
// A new ship (brought by an accepted contract, systems/contracts.ts)
// appears at the start of the map's shipping lane (the map edge) and sails along it at its service speed to a free anchor spot in
// the anchorage. There it waits (anchored) until a tugboat fetches it
// (systems/tugs.ts). A ship that waits longer than rules.json
// ships.maxAnchorWaitH, with no tugboat on its way, leaves for another
// port: it sails back out along the lane and is removed at the map edge.
// While a tugboat tows it (towing, or departing with tugId), the tugboat
// system moves it; once let go it sails out on its own like that. A
// carrier bringing bought equipment (cargo) waits at anchor without a
// limit, and moves to and from its berth on its own (systems/deliveries.ts).
// A departing ship still at its berth (berthId) is moved by those systems.
//
// Ships do not use A*: they sail straight from point to point of their
// route. No random numbers here, so the result only depends on the state.
import type { ShipView } from '../../shared/protocol';
import { SECONDS_PER_HOUR } from '../../shared/time';
import type {
  MapAnchorage,
  MapPreset,
  RulesData,
  Ship,
  ShipClass,
  ShipsData,
  Vec2,
} from '../../shared/types';
import { knotsToMs } from '../../shared/units';
import rulesJson from '../../data/rules.json';
import shipsJson from '../../data/ships.json';
import { craneRate } from '../kpi';
import type { World } from '../world';

const rules: RulesData = rulesJson;
const shipsData: ShipsData = shipsJson;

const CLASSES: ReadonlyMap<string, ShipClass> = new Map(
  [...shipsData.classes, shipsData.carrier].map((c) => [c.id, c]),
);

/** The carrier that brings big equipment (ships.json carrier). */
export const CARRIER_CLASS: ShipClass = shipsData.carrier;

/** The class of a ship (ships.json, the carrier too), or undefined for an unknown one. */
export function shipClassOf(classId: string): ShipClass | undefined {
  return CLASSES.get(classId);
}

/** Most ships in the game at once (the snapshot carries them as plain objects). */
export const MAX_SHIPS = 20;

/** Longest a ship waits at anchor before it leaves, game seconds. */
export const MAX_ANCHOR_WAIT_S = rules.ships.maxAnchorWaitH * SECONDS_PER_HOUR;

const dist = (a: Vec2, b: Vec2) => Math.hypot(b.x - a.x, b.z - a.z);

/** Heading from a to b: radians, 0 = east, counter-clockwise seen from above. */
const headingTo = (a: Vec2, b: Vec2) => Math.atan2(a.z - b.z, b.x - a.x);

const toVec = ([x, z]: [number, number]): Vec2 => ({ x, z });

/**
 * Anchor spots of one anchorage: a triangle grid spacingM apart, so each
 * ship has room to swing around its anchor. Only spots whose swing circle
 * (spacingM / 2) fits inside the anchorage. Nearest to the center first.
 * An anchorage too small for any spot has one: its center.
 */
export function anchorSpots(a: MapAnchorage, spacingM: number): Vec2[] {
  const center = toVec(a.center);
  const reach = a.radius - spacingM / 2;
  const rowStep = (spacingM * Math.sqrt(3)) / 2;
  const spots: Vec2[] = [];
  const n = Math.floor(reach / rowStep) + 1;
  for (let row = -n; row <= n; row++) {
    const shift = row % 2 === 0 ? 0 : spacingM / 2;
    for (let col = -n - 1; col <= n + 1; col++) {
      const p = { x: center.x + col * spacingM + shift, z: center.z + row * rowStep };
      if (dist(p, center) <= reach + 1e-6) spots.push(p);
    }
  }
  if (spots.length === 0) return [center];
  // Nearest first; ties by x then z, so the order never depends on the loop.
  return spots.sort((p, q) => dist(p, center) - dist(q, center) || p.x - q.x || p.z - q.z);
}

/**
 * The anchor spot for the next ship: the first spot (anchorages in map
 * order, nearest to the center first) that no other ship holds. When every
 * spot is held, the one held by the fewest ships. null = the map has no
 * anchorage.
 */
export function freeAnchorSpot(map: MapPreset, ships: readonly Ship[]): Vec2 | null {
  const spacing = rules.ships.anchorSpacingM;
  const spots = map.anchorage.flatMap((a) => anchorSpots(a, spacing));
  let best: Vec2 | null = null;
  let bestCount = Infinity;
  for (const spot of spots) {
    let count = 0;
    for (const s of ships) if (s.anchorSpot && dist(s.anchorSpot, spot) < spacing / 2) count++;
    if (count === 0) return spot;
    if (count < bestCount) {
      best = spot;
      bestCount = count;
    }
  }
  return best;
}

/**
 * The shipping lane without its last point when that point lies inside an
 * anchorage (it marks the anchorage, not a place to sail through): ships
 * sail from the lane straight to their own spot.
 */
export function laneOutside(map: MapPreset): Vec2[] {
  const lane = map.shippingLane.map(toVec);
  const last = lane[lane.length - 1];
  if (last && lane.length > 1) {
    const inside = map.anchorage.some((a) => dist(last, toVec(a.center)) <= a.radius);
    if (inside) lane.pop();
  }
  return lane;
}

export interface NewShip {
  /** The id kept for it (a contract's ship); none = a new id from world.nextId. */
  id?: number;
  classId: string;
  lineId: string;
  name: string;
  contractId: number; // 0 = none
}

/**
 * Puts a new ship at the start of the shipping lane, sailing in to a free
 * anchor spot. Returns the ship, or why it cannot come (shown to the player).
 */
export function spawnShip(w: World, opts: NewShip): Ship | string {
  if (!CLASSES.has(opts.classId)) return `Kelas kapal "${opts.classId}" tidak dikenal.`;
  const map = w.map;
  if (!map || map.shippingLane.length === 0 || map.anchorage.length === 0) {
    return 'Peta ini belum punya jalur kapal dan anchorage.';
  }
  const spot = freeAnchorSpot(map, w.ships)!;
  const lane = laneOutside(map);
  const start = lane[0]!;
  const route = [...lane.slice(1), spot];
  const ship: Ship = {
    id: opts.id ?? w.nextId++,
    classId: opts.classId,
    lineId: opts.lineId,
    contractId: opts.contractId,
    name: opts.name,
    state: 'approaching',
    pos: { ...start },
    heading: headingTo(start, route[0]!),
    route,
    anchorSpot: spot,
  };
  w.ships.push(ship);
  return ship;
}

/**
 * Moves a ship (or a tugboat) up to distM along its route. Each point
 * reached is taken off the route. It faces the point it sails to, unless
 * keepHeading (pushed sideways by a tugboat, into or out of a berth); it
 * keeps its last heading when the route ends.
 */
export function sail(
  mover: { pos: Vec2; heading: number; route?: Vec2[] },
  distM: number,
  keepHeading = false,
): void {
  const route = mover.route ?? [];
  let left = distM;
  while (left > 0 && route.length > 0) {
    const target = route[0]!;
    const d = dist(mover.pos, target);
    if (d > 0 && !keepHeading) mover.heading = headingTo(mover.pos, target);
    if (d <= left) {
      mover.pos = { ...target };
      route.shift();
      left -= d;
    } else {
      mover.pos = {
        x: mover.pos.x + ((target.x - mover.pos.x) / d) * left,
        z: mover.pos.z + ((target.z - mover.pos.z) / d) * left,
      };
      left = 0;
    }
  }
}

/** The anchored ship gives up: it sails back out along the lane to the map edge. */
function leaveAngry(w: World, ship: Ship): void {
  ship.state = 'departing';
  ship.leftAngry = true;
  // How long it waited before it gave up (its contract's SLA record).
  ship.waitedS = w.gameTime - (ship.anchoredSince ?? w.gameTime);
  delete ship.anchorSpot;
  delete ship.anchoredSince;
  ship.route = w.map ? laneOutside(w.map).reverse() : [];
  w.events.push({ type: 'shipLeftAngry', shipId: ship.id });
}

/** One step of the ship system. */
export function ships(w: World, dt: number): void {
  let gone = false;
  for (const ship of w.ships) {
    const cls = CLASSES.get(ship.classId);
    const speed = cls ? knotsToMs(cls.serviceSpeedKn) : 0;
    switch (ship.state) {
      case 'approaching':
        sail(ship, speed * dt);
        if (ship.route.length === 0) {
          ship.state = 'anchored';
          ship.anchoredSince = w.gameTime;
          w.events.push({ type: 'shipArrivedAnchorage', shipId: ship.id });
        }
        break;
      case 'anchored':
        // More than the limit: exactly 24 hours of waiting is still fine.
        // A ship a tugboat is coming for waits for it. A carrier waits
        // for a free berth as long as it takes.
        if (
          ship.tugId === undefined &&
          !ship.cargo &&
          w.gameTime - (ship.anchoredSince ?? w.gameTime) > MAX_ANCHOR_WAIT_S
        ) {
          leaveAngry(w, ship);
        }
        break;
      case 'departing':
        // Still towed out (systems/tugs.ts), or a carrier still leaving its berth (deliveries.ts).
        if (ship.tugId !== undefined || ship.berthId !== undefined) break;
        sail(ship, speed * dt);
        if (ship.route.length === 0) {
          ship.state = 'left';
          gone = true;
        }
        break;
      default:
        // towing and berthed belong to the tugboat system (systems/tugs.ts).
        break;
    }
  }
  // A ship that reached the map edge has left the game.
  if (gone) w.ships = w.ships.filter((s) => s.state !== 'left');
}

/**
 * The work of the ships (systems/jobs.ts shipWork): import containers on
 * board each ship, export containers still to go on board, and why a
 * berthed ship's work is held up.
 */
export interface ShipWork {
  onBoard: ReadonlyMap<number, number>;
  exports: ReadonlyMap<number, number>;
  held(ship: Ship): string | null;
}

/** KPI of a ship's visit so far (GDD 5.4), or null before it berthed. */
function visitKpi(w: World, s: Ship): ShipView['kpi'] {
  if (!s.tally) return null;
  const visit = s.berthedSince === undefined ? w.visits.find((v) => v.shipId === s.id) : undefined;
  return {
    berthS: visit ? visit.berthS : w.gameTime - (s.berthedSince ?? w.gameTime),
    discharged: s.tally.discharged,
    loaded: s.tally.loaded,
    craneRate: craneRate(s.tally.cranes),
  };
}

/** Ships for the snapshot and FullState. */
export function shipViews(w: World, work: ShipWork): ShipView[] {
  const { onBoard, exports } = work;
  return w.ships.map((s) => {
    const contract = s.contractId
      ? w.contracts.active.find((c) => c.id === s.contractId)
      : undefined;
    return {
      id: s.id,
      classId: s.classId,
      lineId: s.lineId,
      name: s.name,
      state: s.state,
      pos: { ...s.pos },
      heading: s.heading,
      anchoredSince: s.state === 'anchored' ? (s.anchoredSince ?? null) : null,
      // A ship a tugboat is coming for does not leave; a carrier never does.
      leaveAt:
        s.state === 'anchored' && s.anchoredSince !== undefined && s.tugId === undefined && !s.cargo
          ? s.anchoredSince + MAX_ANCHOR_WAIT_S
          : null,
      leftAngry: s.leftAngry ?? false,
      tugComing: s.tugId !== undefined,
      waitedS: s.waitedS ?? null,
      weatherS: s.weatherS ?? 0,
      berthId: s.berthId ?? null,
      imports: onBoard.get(s.id) ?? 0,
      exports: exports.get(s.id) ?? 0,
      workHeld:
        s.state === 'berthed' && (onBoard.get(s.id) ?? 0) + (exports.get(s.id) ?? 0) > 0
          ? work.held(s)
          : null,
      cargo: s.cargo ? { equipmentId: s.cargo.equipmentId, count: s.cargo.count } : null,
      kpi: visitKpi(w, s),
      contractId: s.contractId,
      sla: contract ? { ...contract.sla } : null,
    };
  });
}
