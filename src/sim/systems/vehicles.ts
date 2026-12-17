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
//   once; otherwise it waits at the stop line holding nothing. That keeps
//   junctions clear and the traffic free of deadlocks;
// - up to the stop line before its goal node, where it has arrived.
// The positions it checks are those from the start of the step. Vehicles
// only drive forward, so that is the safe side.
//
// A vehicle that has arrived may park (parkVehicle): it leaves the road
// for its service spot (into a yard block's drive lane, under a crane,
// through the gate), so it never blocks the lane while it is served. It
// comes back on the road (unparkVehicle) only where there is room.
//
// Routes come from A* (nav/astar.ts), through a cache. A vehicle held up
// for rules.json traffic.rerouteAfterS looks for a new route with the
// traffic of that moment. When the graph changes (roads built or
// demolished), every vehicle is put on the nearest edge of the new graph
// and finds its route again; one too far from any road is taken away.
//
// Never saved. The player's land equipment (systems/units.ts) drives as a
// vehicle with the unit's id while it is on the road; the unit itself is
// saved, and after load it finds the road again from where it was (the
// whole vehicle state joins the save in Task 27). The dev debug trucks
// are vehicles only.
import { angleToDir } from '../../shared/geometry';
import { closestOnPath, pointAlong } from '../../shared/road';
import { MOVER_STRIDE } from '../../shared/protocol';
import type { RoadGraph } from '../../shared/roadGraph';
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

/**
 * driving: on its way; arrived: stopped at its goal; parked: off the road
 * at a service spot; idle: no goal; noRoute: its goal cannot be reached
 * from where it is.
 */
export type VehicleState = 'driving' | 'arrived' | 'parked' | 'idle' | 'noRoute';

export interface Vehicle {
  id: number;
  equipmentId: string; // item in equipment.json
  lengthM: number;
  topSpeedMs: number;
  edge: number; // index in the road graph's edges
  s: number; // front of the vehicle, meters from the start of edge
  route: number[]; // edges still to drive after `edge`
  goal: number | null; // node it drives to
  goalPos: Vec2 | null; // where that node is (to find it again in a new graph)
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
  reservations: Reservations;
  routes: RouteCache;
}

export function createTraffic(graph: RoadGraph): TrafficState {
  const boxM: number[] = [];
  const joint: boolean[] = [];
  graph.nodes.forEach((_, node) => {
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
    boxM.push(isJoint ? half : half + traffic.junctionClearM);
    joint.push(isJoint);
  });
  return {
    graph,
    boxM,
    joint,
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
 * Drops edges from the end of a route that are too short for the vehicle
 * between their junction boxes: it then stops before the last box that
 * fits, and never waits inside a junction.
 */
function trimRoute(t: TrafficState, edges: number[], lengthM: number): number[] {
  const out = [...edges];
  while (out.length > 0 && usableM(t, out[out.length - 1]!) < lengthM) out.pop();
  return out;
}

/**
 * Sends a vehicle to a node. fresh = find the route again with the traffic
 * of now, instead of taking it from the cache.
 */
export function setVehicleGoal(w: World, v: Vehicle, goal: number, fresh = false): void {
  const g = w.traffic.graph;
  v.goal = goal;
  v.goalPos = { ...g.nodes[goal]!.pos };
  v.waitS = 0;
  const start = g.edges[v.edge]!.to;
  const route =
    start === goal ? { edges: [], cost: 0 } : findRouteFor(w, v.topSpeedMs, start, goal, fresh);
  if (!route) {
    v.route = [];
    v.state = 'noRoute';
    return;
  }
  v.route = trimRoute(w.traffic, route.edges, v.lengthM);
  v.state = 'driving';
}

// ---- Adding and removing ----

/** Where a vehicle comes on the road at node start for a goal: its edge, front, and route. */
interface Entry {
  edge: number;
  s: number;
  route: number[];
}

/**
 * Where a vehicle can come on the road at node start, heading for goal:
 * on the first edge of its route with room for it, just past the junction
 * box. null when there is no route, or no room right now.
 */
function findEntry(
  w: World,
  spec: { lengthM: number; topSpeedMs: number },
  start: number,
  goal: number,
): Entry | null {
  const t = w.traffic;
  const g = t.graph;
  const route = start === goal ? null : findRouteFor(w, spec.topSpeedMs, start, goal, false);
  if (!route) return null;
  const i = route.edges.findIndex((e) => usableM(t, e) >= spec.lengthM);
  if (i < 0) return null;
  const edge = route.edges[i]!;
  const from = g.edges[edge]!.from;
  const s = t.boxM[from]! + spec.lengthM;
  // Nobody in the box behind it, nobody where it comes on.
  if (t.reservations.holdersOf(from).length > 0) return null;
  const occ = occupancy(w).get(edge) ?? [];
  if (occ.some((o) => o.b > s - spec.lengthM - traffic.safeGapM && o.a < s + traffic.safeGapM)) {
    return null;
  }
  return { edge, s, route: trimRoute(t, route.edges.slice(i + 1), spec.lengthM) };
}

/** Puts the vehicle on the road at an entry, driving to goal. */
function enterRoad(w: World, v: Vehicle, entry: Entry, goal: number): void {
  v.edge = entry.edge;
  v.s = entry.s;
  v.route = entry.route;
  v.goal = goal;
  v.goalPos = { ...w.traffic.graph.nodes[goal]!.pos };
  v.state = 'driving';
  v.parkNode = null;
  v.parkNodePos = null;
  v.trail = [];
  v.holds = [];
  v.waitS = 0;
  placeVehicle(w.traffic, v);
}

/**
 * Puts a new vehicle on the road at node start, heading for node goal
 * (see findEntry). null when there is no route, or no room right now.
 * id: the unit it carries (systems/units.ts); none = a new id.
 */
export function spawnVehicle(
  w: World,
  equipmentId: string,
  start: number,
  goal: number,
  id?: number,
): Vehicle | null {
  const spec = vehicleSpec(equipmentId);
  const entry = findEntry(w, spec, start, goal);
  if (!entry) return null;
  // A unit's upgrade (sim/upgrades.ts) makes it drive faster.
  const unit = id !== undefined ? w.units.find((u) => u.id === id) : undefined;
  const v: Vehicle = {
    id: id ?? w.nextId++,
    equipmentId,
    ...spec,
    topSpeedMs: spec.topSpeedMs * (unit ? unitSpeedFactor(unit) : 1),
    edge: entry.edge,
    s: entry.s,
    route: [],
    goal,
    goalPos: null,
    state: 'driving',
    parkNode: null,
    parkNodePos: null,
    speedMs: 0,
    odoM: 0,
    holds: [],
    trail: [],
    waitS: 0,
    pos: { x: 0, z: 0 },
    heading: 0,
  };
  enterRoad(w, v, entry, goal);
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
  v.state = 'parked';
  v.parkNode = node;
  v.parkNodePos = { ...w.traffic.graph.nodes[node]!.pos };
  v.speedMs = 0;
  v.pos = { ...spot };
}

/**
 * A parked vehicle comes back on the road, heading for goal. False (and
 * still parked) when there is no route or no room right now.
 */
export function unparkVehicle(w: World, v: Vehicle, goal: number): boolean {
  if (v.state !== 'parked' || v.parkNode === null) return false;
  const entry = findEntry(w, v, v.parkNode, goal);
  if (!entry) return false;
  enterRoad(w, v, entry, goal);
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
    if (v.state === 'parked') continue;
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
 * A point s meters along an edge, in its right-hand lane when the road is
 * two-way. Along a curve (edge.path) it follows the curve's points.
 */
function lanePoint(t: TrafficState, edge: number, s: number): Vec2 {
  const e = t.graph.edges[edge]!;
  const offset = e.oneWay ? 0 : e.widthM / 4;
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
 * to the front, both on the path the vehicle drives. So a vehicle in a
 * turn is drawn turning across the corner, not sticking straight out.
 */
function placeVehicle(t: TrafficState, v: Vehicle): void {
  const front = lanePoint(t, v.edge, v.s);
  let edge = v.edge;
  let s = v.s - v.lengthM;
  for (const back of v.trail) {
    if (s >= 0) break;
    edge = back;
    s += t.graph.edges[back]!.lengthM;
  }
  const rear = lanePoint(t, edge, s);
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
    const d = clearAhead(w, v, want, occ);
    drive(w.traffic, v, d);
    v.speedMs = d / dt;
    if (v.route.length === 0 && v.s >= stopLine(w.traffic, v.edge) - EPS) {
      v.state = 'arrived';
      v.waitS = 0;
    } else if (d < want / 2) {
      v.waitS += dt;
    } else {
      v.waitS = 0;
    }
  }
}

/** Where a vehicle without the edge's end node stops: before its junction box. */
function stopLine(t: TrafficState, edge: number): number {
  const e = t.graph.edges[edge]!;
  return e.lengthM - t.boxM[e.to]!;
}

/**
 * How far the vehicle may drive now, at most `want` meters: up to the
 * vehicle in front (minus the safe gap), a stop line it cannot pass, or
 * its goal. Reserves the junctions it reaches on the way, when it can.
 */
function clearAhead(w: World, v: Vehicle, want: number, occ: Map<number, Span[]>): number {
  const t = w.traffic;
  const g = t.graph;
  let limit = want;
  let edge = v.edge;
  let from = v.s; // the point on `edge` the scan starts from
  let base = 0; // meters from the vehicle's front to `from`
  for (let k = 0; ; k++) {
    const e = g.edges[edge]!;
    for (const o of occ.get(edge) ?? []) {
      if (o.id === v.id || o.b <= from + EPS) continue; // itself, or behind
      limit = Math.min(limit, Math.max(0, base + o.a - from - traffic.safeGapM));
    }
    const toStop = base + stopLine(t, edge) - from;
    const next = v.route[k];
    if (next === undefined) return Math.max(0, Math.min(limit, toStop)); // the goal
    if (!t.reservations.holds(v.id, e.to)) {
      if (toStop >= limit) return limit; // does not reach the stop line this step
      if (!reserveAhead(w, v, k, base + e.lengthM - from, occ)) {
        return Math.max(0, Math.min(limit, toStop));
      }
    }
    base += e.lengthM - from;
    if (base >= limit) return limit;
    from = 0;
    edge = next;
  }
}

/**
 * Tries to reserve the node at the end of path edge k (0 = the current
 * edge, then the route), and the nodes after it up to the first edge with
 * room for the whole vehicle behind the traffic there: all or nothing.
 * distM = meters from the vehicle's front to that node.
 */
function reserveAhead(
  w: World,
  v: Vehicle,
  k: number,
  distM: number,
  occ: Map<number, Span[]>,
): boolean {
  const t = w.traffic;
  const g = t.graph;
  const path = [v.edge, ...v.route];
  const moves: Movement[] = [];
  const holds: { node: number; releaseAt: number }[] = [];
  let d = distM;
  for (let j = k; ; j++) {
    const inEdge = g.edges[path[j]!]!;
    const outIndex = path[j + 1]!;
    const outEdge = g.edges[outIndex]!;
    const node = inEdge.to;
    moves.push({ node, from: inEdge.from, to: outEdge.to });
    // Let go once the rear is out of the box on the other side.
    holds.push({ node, releaseAt: v.odoM + d + t.boxM[node]! + v.lengthM });
    const others = (occ.get(outIndex) ?? []).filter((o) => o.id !== v.id);
    const last = j + 1 === path.length - 1;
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

/** Moves the vehicle d meters along its path and lets go of the boxes it left. */
function drive(t: TrafficState, v: Vehicle, d: number): void {
  const g = t.graph;
  v.odoM += d;
  v.s += d;
  while (v.route.length > 0 && v.s > g.edges[v.edge]!.lengthM + EPS) {
    v.s -= g.edges[v.edge]!.lengthM;
    v.trail.unshift(v.edge);
    v.edge = v.route.shift()!;
  }
  v.s = Math.min(v.s, g.edges[v.edge]!.lengthM);
  v.holds = v.holds.filter((h) => {
    if (v.odoM < h.releaseAt - EPS) return true;
    t.reservations.release(v.id, h.node);
    return false;
  });
  // Keep only the edges the rear still covers.
  let back = v.s;
  const trail: number[] = [];
  for (const e of v.trail) {
    if (back >= v.lengthM) break;
    trail.push(e);
    back += g.edges[e]!.lengthM;
  }
  v.trail = trail;
  placeVehicle(t, v);
}

// ---- A new road graph ----

/**
 * The roads changed: new traffic state, every vehicle on the nearest edge
 * (going its way if there is one), and its route found again.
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
