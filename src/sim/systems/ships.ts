// System: ships sailing in, waiting at the anchorage, and leaving when
// they wait too long (GDD 3.4, docs/architecture.md section 8 point 10).
//
// A new ship (brought by an accepted contract, systems/contracts.ts)
// appears at the sea's entry on the map edge (sim/sea.ts) and sails at its
// service speed over the sea grid to a free anchor spot in the anchorage.
// There it waits (anchored) until a tugboat fetches it
// (systems/tugs.ts). A ship that waits longer than rules.json
// ships.maxAnchorWaitH, with no tugboat on its way, leaves for another
// port: it sails back to the entry and is removed at the map edge.
// While a tugboat tows it (towing, or departing with tugId), the tugboat
// system moves it; once let go it sails out on its own like that. A
// carrier bringing bought equipment (cargo) waits at anchor without a
// limit, and moves to and from its berth on its own (systems/deliveries.ts).
// A departing ship still at its berth (berthId) is moved by those systems.
//
// Routes come from the sea grid (sim/sea.ts seaRoute: A* over water wide
// enough for the hull, never over land); ships sail straight from point to
// point of their route. No random numbers here, so the result only
// depends on the state.
import type { ShipView } from '../../shared/protocol';
import { SECONDS_PER_HOUR } from '../../shared/time';
import type { MapAnchorage, RulesData, Ship, ShipClass, ShipsData, Vec2 } from '../../shared/types';
import { knotsToMs } from '../../shared/units';
import { stowageTeu } from '../../shared/shipStowage';
import rulesJson from '../../data/rules.json';
import shipsJson from '../../data/ships.json';
import { removeContainer } from '../cargo';
import { newHatches } from '../hatches';
import { craneRate } from '../kpi';
import { defaultShipName } from '../naming';
import { onOpenWater, seaOf, seaRoute, seaRouteOrStraight } from '../sea';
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
 * The anchor spot for the next ship: the first spot of the world's
 * anchorage (nearest to its center first, only spots on open water) that
 * no other ship holds. When every spot is held, the one held by the
 * fewest ships. null = the map has no anchorage.
 */
export function freeAnchorSpot(w: World): Vec2 | null {
  const anchorage = seaOf(w)?.anchorage;
  if (!anchorage) return null;
  const spacing = rules.ships.anchorSpacingM;
  const all = anchorSpots(anchorage, spacing);
  const open = all.filter((p) => onOpenWater(w, p, CARRIER_AND_SHIPS_BEAM_M));
  const spots = open.length > 0 ? open : [toVec(anchorage.center)];
  let best: Vec2 | null = null;
  let bestCount = Infinity;
  for (const spot of spots) {
    let count = 0;
    for (const s of w.ships) if (s.anchorSpot && dist(s.anchorSpot, spot) < spacing / 2) count++;
    if (count === 0) return spot;
    if (count < bestCount) {
      best = spot;
      bestCount = count;
    }
  }
  return best;
}

/** The widest hull that anchors (ships.json classes and the carrier): anchor spots must fit it. */
const CARRIER_AND_SHIPS_BEAM_M = Math.max(
  shipsData.carrier.beamM,
  ...shipsData.classes.filter((c) => c.id === rules.contracts.shipClassId).map((c) => c.beamM),
);

/**
 * The route of a ship leaving the map: over the sea to the entry on the
 * map edge, where it is removed. Empty when the map has no sea entry.
 */
export function routeOut(w: World, ship: Ship): Vec2[] {
  const exit = seaOf(w)?.entry;
  if (!exit) return [];
  const beam = CLASSES.get(ship.classId)?.beamM ?? 0;
  return seaRouteOrStraight(w, ship.pos, exit, beam);
}

export interface NewShip {
  /** The id kept for it (a contract's ship); none = a new id from world.nextId. */
  id?: number;
  classId: string;
  lineId: string;
  /** Its name (a contract's ship: given at acceptance); none = the next default name of its class. */
  name?: string;
  contractId: number; // 0 = none
}

/**
 * Puts a new ship at the sea's entry on the map edge, sailing in over the
 * sea to a free anchor spot. Returns the ship, or why it cannot come
 * (shown to the player).
 */
export function spawnShip(w: World, opts: NewShip): Ship | string {
  const cls = CLASSES.get(opts.classId);
  if (!cls) return `Kelas kapal "${opts.classId}" tidak dikenal.`;
  const nav = seaOf(w);
  const spot = freeAnchorSpot(w);
  if (!nav?.entry || !spot) return NO_SEA;
  const start = nav.entry;
  const route = seaRoute(w, start, spot, cls.beamM);
  if (!route) return NO_SEA;
  const ship: Ship = {
    id: opts.id ?? w.nextId++,
    classId: opts.classId,
    lineId: opts.lineId,
    contractId: opts.contractId,
    kind: 'ship',
    name: opts.name ?? defaultShipName(w.nameCounters, opts.classId),
    state: 'approaching',
    pos: { ...start },
    heading: headingTo(start, route[0]!),
    route,
    anchorSpot: spot,
  };
  const hatches = newHatches(cls);
  if (hatches) ship.hatches = hatches;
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

/**
 * True for a ship at anchor that a tugboat fetched before: towed back from
 * a quay with no HMC (systems/tugs.ts sendBack). Its first wait is in
 * waitedS. It never leaves for another port.
 */
export function wasFetched(ship: Ship): boolean {
  return ship.state === 'anchored' && ship.waitedS !== undefined && !ship.leftAngry;
}

/** Why no ship can come: the map has no open water reachable from its edge. */
export const NO_SEA = 'Peta ini belum punya laut terbuka yang tersambung ke tepi peta.';

/** The anchored ship gives up: it sails back out over the sea to the map edge. */
function leaveAngry(w: World, ship: Ship): void {
  ship.state = 'departing';
  ship.leftAngry = true;
  // How long it waited before it gave up (its contract's SLA record).
  ship.waitedS = w.gameTime - (ship.anchoredSince ?? w.gameTime);
  delete ship.anchorSpot;
  delete ship.anchoredSince;
  ship.route = routeOut(w, ship);
  w.events.push({ type: 'shipLeftAngry', shipId: ship.id });
}

const WAIT_WARN_S = rules.ships.waitWarnH * SECONDS_PER_HOUR;

/**
 * An anchored ship no tugboat is coming for, WAIT_WARN_S before its
 * contract's SLA wait runs out (the late penalty starts) and before it
 * leaves for another port: a shipWaitWarning, once each (at that second).
 */
function warnWaiting(w: World, ship: Ship): void {
  if (ship.tugId !== undefined || ship.cargo || ship.anchoredSince === undefined) return;
  const waited = w.gameTime - ship.anchoredSince;
  const sla = w.contracts.active.find((c) => c.shipId === ship.id)?.sla.maxWaitS;
  if (sla !== undefined && sla > WAIT_WARN_S && waited === sla - WAIT_WARN_S) {
    w.events.push({
      type: 'shipWaitWarning',
      shipId: ship.id,
      kind: 'sla',
      inS: WAIT_WARN_S,
    });
  }
  if (waited === MAX_ANCHOR_WAIT_S - WAIT_WARN_S) {
    w.events.push({
      type: 'shipWaitWarning',
      shipId: ship.id,
      kind: 'leave',
      inS: WAIT_WARN_S,
    });
  }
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
        // for a free berth as long as it takes, and so does a ship towed
        // back from the quay (GDD 3.4.5.3: once fetched, it never leaves).
        if (wasFetched(ship)) break;
        if (
          ship.tugId === undefined &&
          !ship.cargo &&
          w.gameTime - (ship.anchoredSince ?? w.gameTime) > MAX_ANCHOR_WAIT_S
        ) {
          leaveAngry(w, ship);
        }
        warnWaiting(w, ship);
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
  // A ship that reached the map edge has left the game, with the containers on board.
  if (gone) {
    const left = new Set(w.ships.filter((s) => s.state === 'left').map((s) => s.id));
    for (const c of [...w.containers.values()]) {
      if (c.loc.at === 'ship' && left.has(c.loc.shipId)) removeContainer(w, c);
    }
    w.ships = w.ships.filter((s) => s.state !== 'left');
  }
}

/**
 * The work of the ships (systems/jobs.ts shipWork): import containers on
 * board each ship, export containers still to go on board, and why a
 * berthed ship's work is held up.
 */
export interface ShipWork {
  onBoard: ReadonlyMap<number, number>;
  /** What each ship carries (ships with containers on board only). */
  load: ReadonlyMap<number, ShipView['load']>;
  exports: ReadonlyMap<number, number>;
  /** Why a berthed ship's work, or the fetching of a ship at anchor, is held (ShipView.workHeld). */
  held(ship: Ship): string | null;
  /** A carrier: when its next unit comes off, and why it cannot now (systems/deliveries.ts). */
  cargo(ship: Ship): { nextAt: number | null; held: string | null };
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
  const hasWork = (s: Ship) =>
    s.state === 'berthed' && (onBoard.get(s.id) ?? 0) + (exports.get(s.id) ?? 0) > 0;
  return w.ships.map((s) => {
    const contract = s.contractId
      ? w.contracts.active.find((c) => c.id === s.contractId)
      : undefined;
    const kpi = visitKpi(w, s);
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
        s.state === 'anchored' &&
        s.anchoredSince !== undefined &&
        s.tugId === undefined &&
        !s.cargo &&
        !wasFetched(s)
          ? s.anchoredSince + MAX_ANCHOR_WAIT_S
          : null,
      leftAngry: s.leftAngry ?? false,
      tugComing: s.tugId !== undefined,
      towedBack:
        s.tugId !== undefined && w.units.find((u) => u.id === s.tugId)?.tugTask?.kind === 'return',
      waitedS: s.waitedS ?? null,
      weatherS: s.weatherS ?? 0,
      berthId: s.berthId ?? null,
      imports: onBoard.get(s.id) ?? 0,
      exports: exports.get(s.id) ?? 0,
      workHeld: hasWork(s) || s.state === 'anchored' ? work.held(s) : null,
      stalled:
        hasWork(s) &&
        w.gameTime - (s.tally?.movedAt ?? s.berthedSince ?? w.gameTime) >= rules.jobs.stalledAfterS,
      cargo: s.cargo
        ? {
            equipmentId: s.cargo.equipmentId,
            count: s.cargo.count,
            total: s.cargo.count + s.cargo.unloaded,
            ...work.cargo(s),
          }
        : null,
      kpi,
      berthS: s.berthedSince !== undefined ? w.gameTime - s.berthedSince : (kpi?.berthS ?? null),
      contractId: s.contractId,
      sla: contract ? { ...contract.sla } : null,
      load: work.load.get(s.id) ?? {
        deck: 0,
        hold: 0,
        teu: 0,
        capacityTeu: stowageTeu(CLASSES.get(s.classId)?.stowage ?? CARRIER_CLASS.stowage),
      },
      hatches: (s.hatches ?? []).map((h) => ({
        state: h.state,
        pos: h.pos ? { ...h.pos } : null,
        heading: h.heading ?? null,
        level: h.level ?? 0,
        craneId: h.craneId ?? null,
      })),
    };
  });
}
