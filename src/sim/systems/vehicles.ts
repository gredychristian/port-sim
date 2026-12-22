// System: vehicles driving on the road graph (GDD 3.6, docs/architecture.md
// section 8).
//
// A vehicle is always on one directed edge of the graph: `edge`, with its
// front `s` meters from the edge's start. `route` holds the edges still to
// drive after this one. On a two-way road each direction is its own edge,
// so the two lanes never meet.
//
// Each step (SIM_DT), every vehicle (in id order) drives as far as it may,
// up to its top speed:
// - never closer than rules.json traffic.safeGapM to the rear of the
//   vehicle in front: queues form by themselves;
// - never into a junction box without holding the node
//   (nav/reservations.ts). It asks just before the stop line for every
//   node up to the first edge with room for the whole vehicle, all at
//   once; otherwise it waits at the stop line holding nothing. So an edge
//   of any length can be driven: a short one is reserved together with
//   the edges after it. That keeps junctions clear and the traffic free of
//   deadlocks;
// - on a four-lane road (each lane its own edge, shared/roadGraph.ts), in
//   the lane with fewer vehicles, chosen when it reserves the node before
//   it (or when it comes onto the road): it keeps that lane to the next
//   node, so both lanes fill and queue side by side;
// - up to its goal: the stop line before the goal node, or, when the last
//   edge has no room for its body between the boxes, into the goal node
//   itself (reserved with the chain, held until the vehicle leaves the
//   road there). A vehicle driving through its goal (`through`, a cargo
//   owner's truck at the gate) stops instead at the end of the last edge
//   with room for it, before the short ones: it waits there holding
//   nothing, and drives the rest with its next route.
// The positions it checks are those from the start of the step. Vehicles
// only drive forward, so that is the safe side.
//
// A unit from the dealer (systems/gate.ts) comes along the city road
// instead (SpawnOptions.approach): its lead is that road, from far off to
// its lane at the start node, so it is seen arriving. Vehicles on the same
// approach keep the safe gap behind each other, and a new one comes on only
// when there is room at its start.
//
// A vehicle comes onto the road from where it stands (`lead`): straight
// from there to its lane at the start node, at its own speed. It waits
// before the start node's box, holding nothing, until it can reserve the
// node and the edges after it like any other junction. A vehicle with no
// place to come from (a truck in from the city) appears with its front at
// the start node, only when it can reserve it at once.
//
// A vehicle that has arrived may park (parkVehicle, the dev trucks): it
// leaves the road for its service spot, so it never blocks the lane while
// it is served. Land units (systems/units.ts, systems/jobs.ts) leave the
// road instead by driving straight to their spot themselves.
//
// Routes come from A* (nav/astar.ts), through a cache. A vehicle held up
// for rules.json traffic.rerouteAfterS looks for a new route with the
// traffic of that moment. When the graph changes (roads built or
// demolished), every vehicle on the road is put on the nearest edge of the
// new graph and finds its route again; one too far from any road, or not
// on the road yet, is taken away.
//
// Never saved. The player's land equipment (systems/units.ts) drives as a
// vehicle with the unit's id while it is on the road; the unit itself is
// saved, and after load it finds the road again from where it was. The
// dev debug trucks are vehicles only.
import { angleToDir } from '../../shared/geometry';
import { closestOnPath, cumulative, pointAlong } from '../../shared/road';
import { MOVER_STRIDE } from '../../shared/protocol';
import type { RoadEdge, RoadGraph } from '../../shared/roadGraph';
import type { RectShape, RulesData, Vec2 } from '../../shared/types';
import { kmhToMs } from '../../shared/units';
import rulesJson from '../../data/rules.json';
import { EXTERNAL_TRUCK_ID, equipmentItem, moverKindOf } from '../equipment';
import { RouteCache, findRoute, type Route } from '../nav/astar';
import { Reservations, type Movement } from '../nav/reservations';
import type { World } from '../world';
import { unitSpeedFactor } from '../upgrades';

const rules: RulesData = rulesJson;
const traffic = rules.traffic;

/** A vehicle farther than this from every road after the graph changed is taken away. */
const REMAP_REACH_M = 30;
/** Small distances below this count as zero (float rounding). */
const EPS = 1e-6;
/** A lead shorter than this has no direction of its own: the vehicle comes in along its first edge. */
const MIN_LEAD_M = 0.5;

/**
 * driving: on its way; arrived: stopped at its goal; parked: off the road
 * at a service spot; idle: no goal; noRoute: its goal cannot be reached
 * from where it is.
 */
export type VehicleState = 'driving' | 'arrived' | 'parked' | 'idle' | 'noRoute';

/** The line a vehicle drives off the road before its first edge: points and distances (cumulative). */
export interface Lead {
  pts: Vec2[];
  cum: number[];
}

export interface Vehicle {
  id: number;
  equipmentId: string; // item in equipment.json
  lengthM: number;
  topSpeedMs: number;
  edge: number; // index in the road graph's edges
  s: number; // front of the vehicle, meters from the start of edge; below 0 = still on `lead`
  route: number[]; // edges still to drive after `edge`
  goal: number | null; // node it drives to
  goalPos: Vec2 | null; // where that node is (to find it again in a new graph)
  through: boolean; // it drives on from its goal (stops before the short edges at the end)
  endInNode: boolean; // its last edge is too short for it: it drives into the goal node
  /** Coming onto the road: the line from where it stood to its lane at the start of `edge`. */
  lead: Lead | null;
  entering: boolean; // on `lead`, without the start node yet
  leadStopM: number; // entering: its front waits this far before the end of the lead
  enterWaitS: number; // entering: game seconds it has waited to come on (the longest goes first)
  approach: boolean; // came on along a city road (SpawnOptions.approach): queues behind the others there
  state: VehicleState;
  parkNode: number | null; // parked: the node it comes back on the road at
  parkNodePos: Vec2 | null; // where that node is (to find it again in a new graph)
  speedMs: number; // speed in the last step
  odoM: number; // meters driven in total
  holds: { node: number; releaseAt: number }[]; // nodes held, let go when odoM reaches releaseAt
  trail: number[]; // edges behind the front edge (newest first) that the vehicle still covers
  waitS: number; // game seconds held up in a row
  pos: Vec2; // middle between its rear and front on its path, in its lane (for drawing)
  heading: number; // from rear to front: radians, 0 = east, counter-clockwise seen from above
}

/** Traffic state for one road graph. Rebuilt with the graph; never saved. */
export interface TrafficState {
  graph: RoadGraph;
  boxM: number[]; // per node: vehicles without the node wait this far before it
  joint: boolean[]; // per node: exactly two neighbouring nodes
  laneM: number[]; // per node: how far right of the center line vehicles drive there (lanePoint)
  outerM: number[]; // per node: the same for the outer lane of a four-lane road (laneM where another road meets it)
  reservations: Reservations;
  routes: RouteCache;
}

export function createTraffic(graph: RoadGraph): TrafficState {
  const boxM: number[] = [];
  const joint: boolean[] = [];
  const laneM: number[] = [];
  const outerM: number[] = [];
  graph.nodes.forEach((_, node) => {
    let lane = Infinity;
    let outer = Infinity;
    let allFour = true; // only four-lane roads meet here: the two lanes stay apart
    for (const e of [...graph.out[node]!, ...graph.in[node]!]) {
      const edge = graph.edges[e]!;
      lane = Math.min(lane, laneBase(edge));
      if (edge.lane === undefined) allFour = false;
      else if (edge.lane === 1) outer = Math.min(outer, laneBase(edge));
    }
    laneM.push(Number.isFinite(lane) ? lane : 0);
    outerM.push(allFour && Number.isFinite(outer) ? outer : laneM[node]!);
    let half = traffic.minJunctionM;
    const neighbours = new Set<number>();
    for (const e of graph.out[node]!) {
      half = Math.max(half, graph.edges[e]!.widthM / 2);
      neighbours.add(graph.edges[e]!.to);
    }
    for (const e of graph.in[node]!) {
      half = Math.max(half, graph.edges[e]!.widthM / 2);
      neighbours.add(graph.edges[e]!.from);
    }
    const isJoint = neighbours.size === 2;
    // Vehicles turn off and onto the road at a service point: room for that too.
    const turn = !isJoint || graph.nodes[node]!.service;
    boxM.push(turn ? half + traffic.junctionClearM : half);
    joint.push(isJoint);
  });
  return {
    graph,
    boxM,
    joint,
    laneM,
    outerM,
    reservations: new Reservations((node) => joint[node] ?? false),
    routes: new RouteCache(traffic.routeCacheS),
  };
}

/** Length and top speed of a vehicle kind: from equipment.json, or rules.json gateTrucks. */
export function vehicleSpec(equipmentId: string): { lengthM: number; topSpeedMs: number } {
  if (equipmentId === EXTERNAL_TRUCK_ID) {
    const t = rules.gateTrucks;
    return { lengthM: t.lengthM, topSpeedMs: kmhToMs(t.maxSpeedKmh) };
  }
  const item = equipmentItem(equipmentId);
  const kmh = item?.specs.maxSpeedKmh;
  if (!item || !kmh) throw new Error(`equipment.json: no vehicle "${equipmentId}"`);
  return { lengthM: item.footprint.lengthM, topSpeedMs: kmhToMs(kmh) };
}

// ---- Routes ----

/** Vehicles whose front is on each edge (for the A* congestion penalty). */
function edgeCounts(w: World): Int32Array {
  const counts = new Int32Array(w.traffic.graph.edges.length);
  for (const v of w.vehicles) if (v.state !== 'parked') counts[v.edge]!++;
  return counts;
}

/**
 * A route from node start to node goal for a vehicle of this top speed:
 * from the cache, or found again (fresh) with the traffic of now.
 */
function findRouteFor(
  w: World,
  topSpeedMs: number,
  start: number,
  goal: number,
  fresh: boolean,
): Route | null {
  const g = w.traffic.graph;
  const counts = edgeCounts(w);
  const find = (): Route | null =>
    findRoute(
      g,
      start,
      goal,
      (e) => g.edges[e]!.lengthM / topSpeedMs + traffic.congestionPenaltyS * counts[e]!,
      1 / topSpeedMs,
    );
  // The cache is shared by all vehicles, whatever their speed: the cost is
  // mostly length / speed, so the fastest route is the same for all of
  // them, give or take the congestion penalty.
  const routes = w.traffic.routes;
  return fresh
    ? routes.put(start, goal, w.gameTime, find())
    : routes.get(start, goal, w.gameTime, find);
}

/** Room on an edge between the two junction boxes. */
function usableM(t: TrafficState, edge: number): number {
  const e = t.graph.edges[edge]!;
  return e.lengthM - t.boxM[e.from]! - t.boxM[e.to]!;
}

/**
 * Sets the edges a vehicle drives after `edge`. A vehicle driving through
 * its goal stops at the end of the last edge with room for it (the short
 * edges after it are driven with its next route); with no such edge it
 * drives into the goal node like the others.
 */
function setRoute(t: TrafficState, v: Vehicle, edges: number[]): void {
  let route = edges;
  if (v.through) {
    const path = [v.edge, ...edges];
    let last = path.length - 1;
    while (last >= 0 && usableM(t, path[last]!) < v.lengthM - EPS) last--;
    if (last >= 0) route = path.slice(1, last + 1);
  }
  v.route = route;
  const end = route.length > 0 ? route[route.length - 1]! : v.edge;
  v.endInNode = usableM(t, end) < v.lengthM - EPS;
}

/** A point `arc` meters along a lead; before its start or past its end, on the line of its end piece. */
function leadPoint(lead: Lead, arc: number): Vec2 {
  const n = lead.pts.length;
  const total = lead.cum[n - 1]!;
  if (arc >= 0 && arc <= total) return pointAlong(lead.pts, lead.cum, arc).point;
  const [a, b] = arc < 0 ? [lead.pts[0]!, lead.pts[1]!] : [lead.pts[n - 2]!, lead.pts[n - 1]!];
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  const dir = len > 0 ? { x: (b.x - a.x) / len, z: (b.z - a.z) / len } : { x: 1, z: 0 };
  const from = arc < 0 ? a : b;
  const k = arc < 0 ? arc : arc - total;
  return { x: from.x + dir.x * k, z: from.z + dir.z * k };
}

function makeLead(pts: Vec2[]): Lead {
  return { pts, cum: cumulative(pts) };
}

const leadLength = (lead: Lead) => lead.cum[lead.cum.length - 1]!;

/** Where the vehicle's front is (on its edge, or on its lead). */
function frontPoint(t: TrafficState, v: Vehicle): Vec2 {
  if (v.s >= 0 || !v.lead) return lanePoint(t, v.edge, Math.max(0, v.s));
  return leadPoint(v.lead, leadLength(v.lead) + v.s);
}

/**
 * Sends a vehicle to a node. fresh = find the route again with the traffic
 * of now, instead of taking it from the cache. through = it will drive on
 * from there (kept as it was when not given).
 */
export function setVehicleGoal(
  w: World,
  v: Vehicle,
  goal: number,
  fresh = false,
  through?: boolean,
): void {
  const t = w.traffic;
  const g = t.graph;
  if (through !== undefined) v.through = through;
  v.goal = goal;
  v.goalPos = { ...g.nodes[goal]!.pos };
  v.waitS = 0;
  // A stop held in the old goal node stays until the vehicle drives on:
  // clearAhead checks the way out like a new reservation.
  const start = v.entering ? g.edges[v.edge]!.from : g.edges[v.edge]!.to;
  if (start === goal) {
    v.route = [];
    if (v.entering) {
      v.state = 'arrived'; // still off the road, where it should be
      return;
    }
    setRoute(t, v, []);
    v.state = 'driving';
    return;
  }
  const route = findRouteFor(w, v.topSpeedMs, start, goal, fresh);
  if (!route) {
    v.route = [];
    v.state = 'noRoute';
    // It may wait long: a stop held in its old goal node would block the junction.
    v.holds = v.holds.filter((h) => {
      if (h.releaseAt !== Infinity) return true;
      t.reservations.release(v.id, h.node);
      return false;
    });
    return;
  }
  if (v.entering) {
    // Not on the road yet: the lead now ends at the lane of the new first edge.
    // (Its lane on a four-lane road stays: the twin of the route's first edge.)
    const first = g.edges[route.edges[0]!]!.twin === v.edge ? v.edge : route.edges[0]!;
    if (first !== v.edge && v.lead) {
      const front = frontPoint(t, v);
      const arc = leadLength(v.lead) + v.s;
      const kept = v.lead.pts.filter((_, i) => v.lead!.cum[i]! < arc - EPS);
      const to = lanePoint(t, first, 0);
      v.edge = first;
      v.lead = makeLead([...kept, front, to]);
      v.s = -Math.hypot(to.x - front.x, to.z - front.z);
    }
    setRoute(t, v, route.edges.slice(1));
  } else {
    setRoute(t, v, route.edges);
  }
  v.state = 'driving';
}

// ---- Adding and removing ----

export interface SpawnOptions {
  /** The unit it carries (systems/units.ts); none = a new id. */
  id?: number;
  /**
   * Where its middle stands now, off the road: it drives from there onto
   * its lane at the start node, and waits for room before the node's box.
   * None = it appears with its front at the start node, only when it can
   * reserve the node now.
   */
  from?: Vec2;
  /** With `from`: the way it faces there (radians). */
  heading?: number;
  /** It drives on from its goal (see setRoute). */
  through?: boolean;
  /**
   * Instead of `from`: a path off the road network (a city road, toward
   * the start node) it drives first, its rear at the path's first point.
   * null from spawnVehicle when the start of the path is not clear yet.
   */
  approach?: readonly Vec2[];
}

/**
 * Starts a vehicle onto the road at the first of `edges` (the route from
 * its start node): on a lead from `from`, or with its front at the start
 * node. False when it has no `from` and cannot reserve the node now.
 */
function beginEntry(
  w: World,
  v: Vehicle,
  edges: number[],
  from: Vec2 | undefined,
  approach?: readonly Vec2[],
): boolean {
  const t = w.traffic;
  const first = pickLane(w, edges[0]!, v.id);
  const e = t.graph.edges[first]!;
  const start = e.from;
  const to = lanePoint(t, first, 0);
  const ahead = lanePoint(t, first, Math.min(1, e.lengthM));
  const len0 = Math.hypot(ahead.x - to.x, ahead.z - to.z);
  const along = len0 > 0 ? { x: (ahead.x - to.x) / len0, z: (ahead.z - to.z) / len0 } : null;
  v.edge = first;
  v.trail = [];
  v.holds = [];
  v.waitS = 0;
  v.parkNode = null;
  v.parkNodePos = null;
  v.leadStopM = t.boxM[start]!;
  v.enterWaitS = 0;
  // Which side of the road it stands on (left > 0), and how far.
  const dx = from ? from.x - to.x : 0;
  const dz = from ? from.z - to.z : 0;
  const side = along ? along.z * dx - along.x * dz : 0;
  if (approach) {
    // Along the city road to its lane, its rear at the far end.
    v.approach = true;
    // Cut where the approach comes closest to its lane point: it turns in there.
    const pts = approach.map((p) => ({ ...p }));
    const near = closestOnPath(to, pts);
    const cum = cumulative(pts);
    const kept = pts.filter((_, i) => cum[i]! < near.s - EPS);
    v.lead = makeLead([...kept, near.point, to]);
    v.s = -Math.max(0, leadLength(v.lead) - v.lengthM);
  } else if (from) {
    let pts: Vec2[] = [{ ...from }, to];
    if (along && Math.abs(side) >= MIN_LEAD_M) {
      // Like out of a driveway: to the road's edge level with its lane at
      // the start node (where it waits, off the lanes), then straight
      // across onto its lane.
      const left = side > 0;
      const n = left ? { x: along.z, z: -along.x } : { x: -along.z, z: along.x };
      // From its lane to the road's edge on that side, and a meter more.
      const offset = laneBase(e);
      const edgeM = e.widthM / 2 + (left ? offset : -offset) + 1;
      v.leadStopM = Math.max(t.boxM[start]!, edgeM);
      const wait = { x: to.x + n.x * v.leadStopM, z: to.z + n.z * v.leadStopM };
      if (Math.abs(side) > v.leadStopM + MIN_LEAD_M) pts = [{ ...from }, wait, to];
    }
    if (leadLength(makeLead(pts)) < v.lengthM / 2) {
      // It stands (almost) at its lane already: the lead starts at its
      // rear, the way it faces, so it turns onto the lane where it stands.
      const h = angleToDir(v.heading);
      const half = v.lengthM / 2;
      pts = [{ x: from.x - h.x * half, z: from.z - h.z * half }, to];
    }
    // Its middle stays (about) where it stood: its front starts half its length on.
    v.lead = makeLead(pts);
    v.s = -Math.max(0, leadLength(v.lead) - v.lengthM / 2);
  } else {
    // Straight in along the first edge, its front at the start node.
    const back = along ?? angleToDir(v.heading);
    v.lead = makeLead([{ x: to.x - back.x * v.lengthM, z: to.z - back.z * v.lengthM }, to]);
    v.s = 0;
  }
  v.entering = true;
  setRoute(t, v, edges.slice(1));
  v.state = 'driving';
  if (!from && !approach) {
    if (!reserveAhead(w, v, -1, 0, 0, occupancy(w))) return false;
    v.entering = false;
  }
  placeVehicle(t, v);
  return true;
}

/** Meters along its lead to a vehicle's front (past the lead's end once on the road). */
function leadArc(v: Vehicle): number {
  return v.lead ? leadLength(v.lead) + v.s : Infinity;
}

/**
 * Of the other vehicles on an approach (from the same start node), how
 * far along it the rear of the nearest one ahead of `front` is; Infinity
 * when none is ahead.
 */
function approachRearAhead(w: World, self: Vehicle, node: number, front: number): number {
  const g = w.traffic.graph;
  let rear = Infinity;
  for (const o of w.vehicles) {
    if (o === self || !o.approach || !o.lead || g.edges[o.edge]!.from !== node) continue;
    const of = leadArc(o);
    if (of <= front + EPS) continue; // behind
    rear = Math.min(rear, of - o.lengthM);
  }
  return rear;
}

/**
 * Puts a new vehicle on its way from node start to node goal (see
 * SpawnOptions.from). null when there is no route, or (without `from`)
 * no room at the start node right now.
 */
export function spawnVehicle(
  w: World,
  equipmentId: string,
  start: number,
  goal: number,
  opts: SpawnOptions = {},
): Vehicle | null {
  if (start === goal) return null;
  const spec = vehicleSpec(equipmentId);
  const route = findRouteFor(w, spec.topSpeedMs, start, goal, false);
  if (!route || route.edges.length === 0) return null;
  // A unit's upgrade (sim/upgrades.ts) makes it drive faster.
  const unit = opts.id !== undefined ? w.units.find((u) => u.id === opts.id) : undefined;
  const v: Vehicle = {
    id: opts.id ?? w.nextId,
    equipmentId,
    ...spec,
    topSpeedMs: spec.topSpeedMs * (unit ? unitSpeedFactor(unit) : 1),
    edge: route.edges[0]!,
    s: 0,
    route: [],
    goal,
    goalPos: { ...w.traffic.graph.nodes[goal]!.pos },
    through: opts.through ?? false,
    endInNode: false,
    lead: null,
    entering: false,
    leadStopM: 0,
    enterWaitS: 0,
    state: 'driving',
    parkNode: null,
    parkNodePos: null,
    speedMs: 0,
    odoM: 0,
    holds: [],
    trail: [],
    waitS: 0,
    pos: opts.from ? { ...opts.from } : { x: 0, z: 0 },
    heading: opts.heading ?? unit?.heading ?? 0,
    approach: false,
  };
  if (!beginEntry(w, v, route.edges, opts.from, opts.approach)) return null;
  if (v.approach) {
    // Its body covers the first lengthM of the approach: only with room there.
    const node = w.traffic.graph.edges[v.edge]!.from;
    if (approachRearAhead(w, v, node, leadArc(v)) < v.lengthM + traffic.safeGapM) return null;
  }
  if (opts.id === undefined) w.nextId++;
  w.vehicles.push(v);
  return v;
}

/** Room kept between a parked vehicle's middle and the area's edge, past half its length (meters). */
const PARK_MARGIN_M = 2;

/**
 * Where a vehicle that stopped at `from` parks in an area (a yard block,
 * a quay, a gate): the nearest point to `from` that keeps the whole
 * vehicle (any way round) inside the area, PARK_MARGIN_M from its edges.
 * The middle of an area too small.
 */
export function parkSpotIn(area: RectShape, from: Vec2, lengthM: number): Vec2 {
  const along = angleToDir(area.rotation);
  const left = angleToDir(area.rotation + Math.PI / 2);
  const dx = from.x - area.center.x;
  const dz = from.z - area.center.z;
  const inset = lengthM / 2 + PARK_MARGIN_M;
  const clamp = (v: number, half: number) => Math.max(-half, Math.min(half, v));
  const u = clamp(dx * along.x + dz * along.z, Math.max(0, area.lengthM / 2 - inset));
  const v = clamp(dx * left.x + dz * left.z, Math.max(0, area.widthM / 2 - inset));
  return {
    x: area.center.x + along.x * u + left.x * v,
    z: area.center.z + along.z * u + left.z * v,
  };
}

/**
 * An arrived vehicle leaves the road for its service spot (drawn at
 * `spot`). It comes back at the node it arrived at (unparkVehicle).
 */
export function parkVehicle(w: World, v: Vehicle, spot: Vec2): void {
  if (v.state !== 'arrived') return;
  const node = w.traffic.graph.edges[v.edge]!.to;
  w.traffic.reservations.releaseAll(v.id);
  v.holds = [];
  v.trail = [];
  v.route = [];
  v.lead = null;
  v.entering = false;
  v.state = 'parked';
  v.parkNode = node;
  v.parkNodePos = { ...w.traffic.graph.nodes[node]!.pos };
  v.speedMs = 0;
  v.pos = { ...spot };
}

/**
 * A parked vehicle sets off again, heading for goal: from its spot onto
 * the road at the node it parked at, waiting there for room. False (and
 * still parked) when there is no route.
 */
export function unparkVehicle(w: World, v: Vehicle, goal: number): boolean {
  if (v.state !== 'parked' || v.parkNode === null || v.parkNode === goal) return false;
  const route = findRouteFor(w, v.topSpeedMs, v.parkNode, goal, false);
  if (!route || route.edges.length === 0) return false;
  v.goal = goal;
  v.goalPos = { ...w.traffic.graph.nodes[goal]!.pos };
  beginEntry(w, v, route.edges, v.pos);
  return true;
}

export function removeVehicle(w: World, id: number): void {
  w.traffic.reservations.releaseAll(id);
  w.vehicles = w.vehicles.filter((v) => v.id !== id);
}

// ---- Where vehicles are ----

/** A stretch of an edge covered by a vehicle: from its rear (a) to its front (b), meters. */
interface Span {
  id: number;
  a: number;
  b: number;
}

/** What every vehicle covers, per edge: its front edge, and back along its trail. */
function occupancy(w: World): Map<number, Span[]> {
  const g = w.traffic.graph;
  const occ = new Map<number, Span[]>();
  const add = (edge: number, span: Span) => {
    const list = occ.get(edge);
    if (list) list.push(span);
    else occ.set(edge, [span]);
  };
  for (const v of w.vehicles) {
    if (v.state === 'parked' || v.s <= 0) continue; // not on the road (yet)
    add(v.edge, { id: v.id, a: Math.max(0, v.s - v.lengthM), b: v.s });
    let left = v.lengthM - v.s;
    for (const e of v.trail) {
      if (left <= 0) break;
      const len = g.edges[e]!.lengthM;
      add(e, { id: v.id, a: Math.max(0, len - left), b: len });
      left -= len;
    }
  }
  return occ;
}

/**
 * Meters right of the center line vehicles drive on an edge: its right-hand
 * lane, the middle of a one-way road, or on a four-lane road the middle of
 * its own lane (the road cut into four lanes of equal width).
 */
function laneBase(e: RoadEdge): number {
  if (e.lane !== undefined) return (e.widthM * (e.lane === 0 ? 1 : 3)) / 8;
  return e.oneWay ? 0 : e.widthM / 4;
}

/** The lane offset at a node for an edge that starts or ends there (see laneOffset). */
function nodeLane(t: TrafficState, e: RoadEdge, node: number): number {
  return e.lane === 1 ? t.outerM[node]! : t.laneM[node]!;
}

/**
 * Of an edge and its twin lane (a four-lane road), the one to drive: the
 * lane with fewer vehicles on it or about to come onto it; on a tie, the
 * one with more room at its start, then the outer lane.
 */
function pickLane(w: World, edge: number, self: number): number {
  const g = w.traffic.graph;
  const twin = g.edges[edge]!.twin;
  if (twin === undefined) return edge;
  const score = (e: number) => {
    let count = 0;
    let room = Infinity;
    for (const o of w.vehicles) {
      if (o.id === self || o.state === 'parked') continue;
      if (o.edge === e || (o.route[0] === e && !o.entering)) count++;
      if (o.edge === e) room = Math.min(room, o.s - o.lengthM);
    }
    return { count, room };
  };
  const a = score(edge);
  const b = score(twin);
  if (a.count !== b.count) return a.count < b.count ? edge : twin;
  if (a.room !== b.room) return a.room > b.room ? edge : twin;
  return g.edges[edge]!.lane === 1 ? edge : twin;
}

/** Over this many meters (at most half the edge) from a node, the lane moves over to the edge's own. */
const LANE_RAMP_M = 15;

/**
 * Meters right of the center line at s along an edge: at a node, the
 * narrowest lane there (TrafficState.laneM), moving over to the edge's own
 * lane within LANE_RAMP_M. So a vehicle never jumps sideways where a
 * narrow road joins a wide one or a gate.
 */
function laneOffset(t: TrafficState, edge: number, s: number): number {
  const e = t.graph.edges[edge]!;
  const base = laneBase(e);
  const r = Math.min(LANE_RAMP_M, e.lengthM / 2);
  if (r <= 0) return base;
  const at = Math.min(e.lengthM, Math.max(0, s));
  const from = nodeLane(t, e, e.from);
  const to = nodeLane(t, e, e.to);
  if (at < r) return from + ((base - from) * at) / r;
  if (at > e.lengthM - r) return to + ((base - to) * (e.lengthM - at)) / r;
  return base;
}

/**
 * A point s meters along an edge, in its right-hand lane when the road is
 * two-way (laneOffset). Along a curve (edge.path) it follows the curve's points.
 */
function lanePoint(t: TrafficState, edge: number, s: number): Vec2 {
  const e = t.graph.edges[edge]!;
  const offset = laneOffset(t, edge, s);
  if (e.path && e.cum) {
    const { point, dir } = pointAlong(e.path, e.cum, s);
    // Right of a direction (x, z) seen from above (north = -z) is (-z, x).
    return { x: point.x - dir.z * offset, z: point.z + dir.x * offset };
  }
  const a = t.graph.nodes[e.from]!.pos;
  const b = t.graph.nodes[e.to]!.pos;
  const f = e.lengthM > 0 ? Math.min(1, Math.max(0, s / e.lengthM)) : 0;
  const right = angleToDir(Math.atan2(a.z - b.z, b.x - a.x) - Math.PI / 2);
  return {
    x: a.x + (b.x - a.x) * f + right.x * offset,
    z: a.z + (b.z - a.z) * f + right.z * offset,
  };
}

/**
 * Position and heading for drawing: the middle of the line from the rear
 * to the front, both on the path the vehicle drives (its lead too). So a
 * vehicle in a turn is drawn turning across the corner, not sticking
 * straight out.
 */
function placeVehicle(t: TrafficState, v: Vehicle): void {
  const front = frontPoint(t, v);
  let edge = v.edge;
  let s = v.s - v.lengthM;
  for (const back of v.trail) {
    if (s >= 0) break;
    edge = back;
    s += t.graph.edges[back]!.lengthM;
  }
  const rear = s < 0 && v.lead ? leadPoint(v.lead, leadLength(v.lead) + s) : lanePoint(t, edge, s);
  v.pos = { x: (front.x + rear.x) / 2, z: (front.z + rear.z) / 2 };
  if (Math.hypot(front.x - rear.x, front.z - rear.z) > EPS) {
    v.heading = Math.atan2(rear.z - front.z, front.x - rear.x);
  }
}

// ---- Driving ----

/** The system: every vehicle drives one step of dt game seconds. */
export function vehicles(w: World, dt: number): void {
  if (w.traffic.graph !== w.roadGraph) remapVehicles(w);
  if (w.vehicles.length === 0) return;
  const occ = occupancy(w);
  const turns = enterTurns(w, dt);
  for (const v of w.vehicles) {
    if (v.state !== 'driving') {
      v.speedMs = 0;
      continue;
    }
    if (v.waitS >= traffic.rerouteAfterS && v.holds.length === 0 && v.goal !== null) {
      setVehicleGoal(w, v, v.goal, true); // held up too long: try another way
      if (v.state !== 'driving') continue;
    }
    const want = v.topSpeedMs * dt;
    const ahead = clearAhead(w, v, want, occ, turns);
    if (v.entering && ahead < want / 2) v.enterWaitS += dt;
    const d = drive(w.traffic, v, ahead, want);
    v.speedMs = d / dt;
    if (v.route.length === 0 && !v.entering && v.s >= endOf(w.traffic, v) - EPS) {
      v.state = 'arrived';
      v.waitS = 0;
    } else if (d < want / 2) {
      v.waitS += dt;
    } else {
      v.waitS = 0;
    }
  }
}

/**
 * Per start node, the vehicle coming onto the road there whose turn it is:
 * of those at their stop, the one that has waited longest (ties: the lower id). Only it may try to
 * reserve the node, so none waits for ever behind the others.
 */
function enterTurns(w: World, dt: number): Map<number, number> {
  const g = w.traffic.graph;
  const best = new Map<number, Vehicle>();
  for (const v of w.vehicles) {
    if (!v.entering || v.state !== 'driving') continue;
    // Only one that reaches its stop this step needs a turn (one queued
    // behind another on a city road must not take the turn from it).
    if (-v.s - v.leadStopM >= v.topSpeedMs * dt) continue;
    const node = g.edges[v.edge]!.from;
    const o = best.get(node);
    if (!o || v.enterWaitS > o.enterWaitS || (v.enterWaitS === o.enterWaitS && v.id < o.id)) {
      best.set(node, v);
    }
  }
  return new Map([...best].map(([node, v]) => [node, v.id]));
}

/** Where a vehicle without the edge's end node stops: before its junction box. */
function stopLine(t: TrafficState, edge: number): number {
  const e = t.graph.edges[edge]!;
  return e.lengthM - t.boxM[e.to]!;
}

/** Where a vehicle on its last edge stops: the stop line, or the goal node itself (endInNode). */
function endOf(t: TrafficState, v: Vehicle): number {
  return v.endInNode ? t.graph.edges[v.edge]!.lengthM : stopLine(t, v.edge);
}

/**
 * How far the vehicle may drive now, at most `want` meters: up to the
 * vehicle in front (minus the safe gap), a stop line it cannot pass, or
 * its goal. Reserves the junctions it reaches on the way, when it can.
 */
function clearAhead(
  w: World,
  v: Vehicle,
  want: number,
  occ: Map<number, Span[]>,
  turns: ReadonlyMap<number, number>,
): number {
  const t = w.traffic;
  const g = t.graph;
  const clamp = (limit: number, to: number) => Math.max(0, Math.min(limit, to));
  let limit = want;
  if (v.entering) {
    // Off the road: it waits before the start node's box until it holds it.
    const toNode = Math.max(0, -v.s);
    const toStop = toNode - v.leadStopM;
    if (v.approach) {
      // Behind the one ahead on the same approach, the safe gap back.
      const front = leadArc(v);
      const rear = approachRearAhead(w, v, g.edges[v.edge]!.from, front);
      limit = Math.min(limit, Math.max(0, rear - front - traffic.safeGapM));
    }
    if (toStop >= limit) return limit;
    const yours = turns.get(g.edges[v.edge]!.from) === v.id;
    if (!yours || !reserveAhead(w, v, -1, 0, toNode, occ)) return clamp(limit, toStop);
    v.entering = false;
  }
  let base = Math.max(0, -v.s); // meters from the vehicle's front to `from`
  let from = Math.max(0, v.s); // the point on `edge` the scan starts from
  if (base >= limit) return limit;
  let edge = v.edge;
  for (let k = 0; ; k++) {
    const e = g.edges[edge]!;
    for (const o of occ.get(edge) ?? []) {
      if (o.id === v.id || o.b <= from + EPS) continue; // itself, or behind
      limit = Math.min(limit, Math.max(0, base + o.a - from - traffic.safeGapM));
    }
    const toStop = base + stopLine(t, edge) - from;
    const next = v.route[k];
    const last = next === undefined;
    if (last && !v.endInNode) return clamp(limit, toStop); // the goal, before its box
    // A stop held in its old goal node: checked again like a new reservation.
    const stop = last
      ? undefined
      : v.holds.find((h) => h.node === e.to && h.releaseAt === Infinity);
    if (!t.reservations.holds(v.id, e.to) || stop) {
      if (toStop >= limit) return limit; // does not reach the stop line this step
      if (!reserveAhead(w, v, k, from, base + e.lengthM - from, occ)) return clamp(limit, toStop);
      if (stop) v.holds = v.holds.filter((h) => h !== stop);
    }
    if (last) return clamp(limit, base + e.lengthM - from); // into the goal node
    base += e.lengthM - from;
    if (base >= limit) return limit;
    from = 0;
    edge = next;
  }
}

/**
 * Tries to reserve the node at the end of path edge k (0 = the current
 * edge, then the route; -1 = the start node, for a vehicle coming onto the
 * road), and the nodes after it up to the first edge with room for the
 * whole vehicle behind the traffic there: all or nothing. When the chain
 * reaches the last edge of a vehicle that ends in its goal node, the goal
 * node comes too, and the last edge must be empty. fromS = where the scan
 * is on edge k; distM = meters from the vehicle's front to that node.
 */
function reserveAhead(
  w: World,
  v: Vehicle,
  k: number,
  fromS: number,
  distM: number,
  occ: Map<number, Span[]>,
): boolean {
  const t = w.traffic;
  const g = t.graph;
  const path = [v.edge, ...v.route];
  const moves: Movement[] = [];
  const holds: { node: number; releaseAt: number }[] = [];
  const othersOn = (edge: number) => (occ.get(edge) ?? []).filter((o) => o.id !== v.id);
  let d = distM;
  for (let j = k; ; j++) {
    if (j === path.length - 1) {
      // Into the goal node, where it stops: alone, until it leaves the road.
      const inEdge = g.edges[path[j]!]!;
      if (j === k && othersOn(path[j]!).some((o) => o.b > fromS + EPS)) return false;
      moves.push({ node: inEdge.to, from: inEdge.from, to: inEdge.from });
      holds.push({ node: inEdge.to, releaseAt: Infinity });
      break;
    }
    if (j >= 0 && g.edges[path[j + 1]!]!.twin !== undefined) {
      // A four-lane road: on from another four-lane road in the same lane
      // (no lane change in a box), else the lane with fewer vehicles. The
      // route is shared with the cache: changed on a copy.
      const inLane = g.edges[path[j]!]!.lane;
      const next = g.edges[path[j + 1]!]!;
      const lane =
        inLane === undefined
          ? pickLane(w, path[j + 1]!, v.id)
          : next.lane === inLane
            ? path[j + 1]!
            : next.twin!;
      if (lane !== path[j + 1]) {
        path[j + 1] = lane;
        v.route = [...v.route];
        v.route[j] = lane;
      }
    }
    const outIndex = path[j + 1]!;
    const outEdge = g.edges[outIndex]!;
    const node = outEdge.from;
    // Coming onto the road counts as a U-turn: alone in the box.
    const back = j < 0 ? outEdge.to : g.edges[path[j]!]!.from;
    // Straight on in its own lane where both lanes stay apart: side by side with the other lane.
    const inLane = j < 0 ? undefined : g.edges[path[j]!]!.lane;
    const apart = t.outerM[node] !== t.laneM[node];
    moves.push(
      inLane !== undefined && outEdge.lane === inLane && apart && back !== outEdge.to
        ? { node, from: back, to: outEdge.to, lane: inLane }
        : { node, from: back, to: outEdge.to },
    );
    // Let go once the rear is out of the box on the other side.
    holds.push({ node, releaseAt: v.odoM + d + t.boxM[node]! + v.lengthM });
    const others = othersOn(outIndex);
    const last = j + 1 === path.length - 1;
    if (last && v.endInNode) {
      if (others.length > 0) return false;
      d += outEdge.lengthM;
      continue;
    }
    if (last || usableM(t, outIndex) >= v.lengthM + traffic.safeGapM) {
      const need = t.boxM[node]! + v.lengthM + traffic.safeGapM;
      if (others.some((o) => o.a < need)) return false;
      break;
    }
    // Too short to stop on: it must be empty, and the next node comes too.
    if (others.length > 0) return false;
    d += outEdge.lengthM;
  }
  if (!t.reservations.tryReserve(v.id, moves)) return false;
  v.holds.push(...holds);
  return true;
}

/** Halvings to find the longest step under the top speed, when the full one is too long. */
const STEP_TRIES = 12;

/**
 * Moves the vehicle up to d meters along its path and lets go of the boxes
 * it left. Where its lane shifts sideways (a wider road, a gate) or its
 * body swings through a turn, its middle may move more than its path: then
 * it moves less, so it is never drawn faster than maxStepM in a step.
 * Returns the meters it moved along its path.
 */
function drive(t: TrafficState, v: Vehicle, d: number, maxStepM: number): number {
  const from = { ...v.pos };
  const before = {
    s: v.s,
    edge: v.edge,
    route: v.route,
    trail: v.trail,
    lead: v.lead,
    heading: v.heading,
  };
  const tryStep = (m: number): boolean => {
    Object.assign(v, before, { pos: { ...from } });
    advance(t, v, m);
    return Math.hypot(v.pos.x - from.x, v.pos.z - from.z) <= maxStepM + EPS;
  };
  let step = d;
  if (!tryStep(step)) {
    let lo = 0;
    let hi = step;
    for (let i = 0; i < STEP_TRIES; i++) {
      const mid = (lo + hi) / 2;
      if (tryStep(mid)) lo = mid;
      else hi = mid;
    }
    // Even the smallest step is too long (a corner it cannot round more
    // smoothly): it takes the whole step rather than stand still.
    if (lo > 0) step = lo;
    tryStep(step);
  }
  v.odoM += step;
  v.holds = v.holds.filter((h) => {
    if (v.odoM < h.releaseAt - EPS) return true;
    t.reservations.release(v.id, h.node);
    return false;
  });
  return step;
}

/** Moves the front d meters along the path, and drops the edges (and the lead) the rear left. */
function advance(t: TrafficState, v: Vehicle, d: number): void {
  const g = t.graph;
  v.s += d;
  v.route = [...v.route];
  v.trail = [...v.trail];
  while (v.route.length > 0 && v.s > g.edges[v.edge]!.lengthM + EPS) {
    v.s -= g.edges[v.edge]!.lengthM;
    v.trail.unshift(v.edge);
    v.edge = v.route.shift()!;
  }
  v.s = Math.min(v.s, g.edges[v.edge]!.lengthM);
  // Keep only the edges (and the lead) the rear still covers.
  let back = v.s;
  const trail: number[] = [];
  for (const e of v.trail) {
    if (back >= v.lengthM) break;
    trail.push(e);
    back += g.edges[e]!.lengthM;
  }
  v.trail = trail;
  if (v.lead && back >= v.lengthM - EPS) v.lead = null;
  placeVehicle(t, v);
}

// ---- A new road graph ----

/**
 * The roads changed: new traffic state, every vehicle on the road on the
 * nearest edge (going its way if there is one), and its route found
 * again. A vehicle still coming onto the road is taken away: a unit sets
 * off again from where it stands.
 */
function remapVehicles(w: World): void {
  const t = createTraffic(w.roadGraph);
  w.traffic = t;
  const g = t.graph;
  const kept: Vehicle[] = [];
  for (const v of w.vehicles) {
    if (v.state === 'parked') {
      v.parkNode = v.parkNodePos ? nearestNode(g, v.parkNodePos) : null;
      if (v.parkNode !== null) {
        v.parkNodePos = { ...g.nodes[v.parkNode]!.pos };
        kept.push(v);
      }
      continue;
    }
    if (v.entering || v.s < 0) continue;
    const dir = angleToDir(v.heading);
    let best: { edge: number; s: number; score: number } | null = null;
    for (let i = 0; i < g.edges.length; i++) {
      const e = g.edges[i]!;
      const c = closestOnPath(v.pos, e.path ?? [g.nodes[e.from]!.pos, g.nodes[e.to]!.pos]);
      if (c.dist > REMAP_REACH_M) continue;
      const along = c.dir.x * dir.x + c.dir.z * dir.z > 0;
      const score = c.dist + (along ? 0 : REMAP_REACH_M);
      if (!best || score < best.score) best = { edge: i, s: c.s, score };
    }
    if (!best) continue;
    v.edge = best.edge;
    v.s = best.s;
    v.route = [];
    v.holds = [];
    v.trail = [];
    v.lead = null;
    v.waitS = 0;
    placeVehicle(t, v);
    kept.push(v);
  }
  w.vehicles = kept;
  for (const v of kept) {
    if (v.state === 'parked') continue;
    const goal = v.goalPos ? nearestNode(g, v.goalPos) : null;
    if (goal === null) {
      v.goal = null;
      v.state = 'idle';
    } else {
      setVehicleGoal(w, v, goal);
    }
  }
}

function nearestNode(g: RoadGraph, p: Vec2): number | null {
  let best: number | null = null;
  let bestDist = REMAP_REACH_M;
  for (let i = 0; i < g.nodes.length; i++) {
    const n = g.nodes[i]!;
    const d = Math.hypot(n.pos.x - p.x, n.pos.z - p.z);
    if (d <= bestDist) {
      bestDist = d;
      best = i;
    }
  }
  return best;
}

// ---- For the snapshot ----

/**
 * Vehicles for Snapshot.movers: [id, kind, x, z, heading, load] each,
 * load = the size of the container a truck carries (TruckLoad), 0 = none.
 */
export function vehicleMovers(w: World, loads: ReadonlyMap<number, number>): Float32Array {
  const out = new Float32Array(w.vehicles.length * MOVER_STRIDE);
  w.vehicles.forEach((v, i) => {
    const o = i * MOVER_STRIDE;
    out[o] = v.id;
    out[o + 1] = moverKindOf(v.equipmentId);
    out[o + 2] = v.pos.x;
    out[o + 3] = v.pos.z;
    out[o + 4] = v.heading;
    out[o + 5] = loads.get(v.id) ?? 0;
  });
  return out;
}
