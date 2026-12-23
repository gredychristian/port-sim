// Trucks in the truck lane of a container yard (GDD 4.3.3): orderly, in
// one lane, one way. Only for the yards sized in slots and rows (save
// version 31); an old yard (YardBlockShape.legacyLane) keeps its old way:
// trucks drive straight off the road to their spot (systems/jobs.ts
// laneArrive).
//
// Each yard has one path (yardPath), worked out from the road graph
// (shared/roadGraph.ts yardLane): from the road node where trucks come
// (arrive) round the yard outside its rows if need be (aroundRows), onto
// the truck line at the entry end (a yard with end buffers: at its edge,
// the trucks turning in within the buffer, never over the rows; without:
// RUN_IN_M before it), straight along the truck lane the way of its
// arrows (dir), out at the other end (the same way), and
// round to the road node where trucks leave (leave). So a truck never
// crosses the container rows.
//
// A truck (a terminal truck, or a cargo owner's truck: both by their
// vehicle id) that came by road to the arrive node waits there on the road
// until the start of the path is free (yardEntryFree), then drives along
// the path, never closer than rules.json traffic.safeGapM to the one in
// front, never passing it, and stops level with its slot (its stop). Held
// up beside the yard by a truck standing in front, within EARLY_STOP_M of
// its stop, it stops where it is: the yard machine carries the container
// that little way along (so the queue moves on). Once served it
// drives on to the end of the path, with its front at the leave node
// (done), and goes on by road from that node (exitNode): until it has
// driven off, it still stands there for the trucks behind it. A free
// terminal truck goes on to the node itself and waits there, as on a quay.
//
// The trips (YardTrip) are never saved, like the vehicles: after load the
// trucks in a yard find their place on its path again from where they
// stand (findTrips). No random numbers here.
import { yardLane } from '../shared/roadGraph';
import type { RulesData, Structure, Vec2, YardBlockShape } from '../shared/types';
import { hasEndBuffer, isLegacyYard, yardEndBufferM, yardLayout } from '../shared/yard';
import { acrossOf, areaPoint, rowsAcross, truckAcross } from '../shared/yardMachines';
import rulesJson from '../data/rules.json';
import { alongOf } from './rail';
import type { World } from './world';

const rules: RulesData = rulesJson;

export type YardShape = Structure & YardBlockShape;

/** Meters of straight truck line before the entry end and after the exit end (no end buffers). */
export const RUN_IN_M = 8;

/**
 * Half the straight truck line's length, from the yard's middle: to its
 * edge with end buffers (the trucks turn in within the buffer, GDD
 * 4.3.3), else RUN_IN_M past it.
 */
export function laneEndM(shape: YardShape): number {
  return shape.lengthM / 2 + (hasEndBuffer(shape) ? 0 : RUN_IN_M);
}

/** Half the length of a yard's stacks, from its middle: up to the end buffers. */
function rowsHalfM(shape: YardShape): number {
  return shape.lengthM / 2 - yardEndBufferM(shape, rules.yard);
}
/** Meters the path keeps from the rows at the ends and on the far side (truck half width and more). */
export const PATH_CLEAR_M = 2.5;
/** Meters the path keeps from the first row on the truck lane side (the truck line is 2.2 m away). */
const NEAR_CLEAR_M = 1.5;
/** A truck held up this close to its stop (meters along) stops where it is. */
export const EARLY_STOP_M = 2 * 12.92;
const EPS = 1e-6;

/** One truck's drive on a yard's path. Never saved. */
export interface YardTrip {
  blockId: number;
  s: number; // where the truck's middle is: meters along the path
  lengthM: number;
  entered: boolean; // on the path (else waiting at the arrive node)
  stop: number | null; // s of its stop; null = leaving
  parked: boolean; // standing at its stop
  done: boolean; // at the end of the path, about to drive off by road from the leave node
  /**
   * Where it stood on the road when it set off onto the path: it drives
   * straight from there to the path's start first (s < 0 on that piece).
   */
  joinFrom?: Vec2;
}

/** The path of a yard's trucks (see the top of this file). */
export interface YardPath {
  pts: Vec2[];
  cum: number[]; // cum[i]: meters from pts[0] to pts[i]
  total: number;
  laneFrom: number; // s where the straight truck line starts (laneEndM before the middle)
  laneTo: number; // s where it ends
  dir: 1 | -1; // along the yard's rotation (1) or against it
  arrive: number | null; // road nodes
  leave: number | null;
}

/** A point in a yard's frame: along its length, across toward its left (shared/yardMachines.ts). */
interface Local {
  a: number;
  c: number;
}

const local = (shape: YardShape, p: Vec2): Local => ({
  a: alongOf(shape, p),
  c: acrossOf(shape, p),
});

/** The rows of a yard as the path keeps away from them: a rectangle in its frame. */
function rowsBox(shape: YardShape): { a0: number; a1: number; c0: number; c1: number } {
  const layout = yardLayout(shape, rules.yard);
  const rows = rowsAcross(shape, layout);
  return {
    a0: -rowsHalfM(shape) - PATH_CLEAR_M,
    a1: rowsHalfM(shape) + PATH_CLEAR_M,
    c0: rows.start - NEAR_CLEAR_M,
    c1: shape.widthM / 2 + PATH_CLEAR_M,
  };
}

type Box = ReturnType<typeof rowsBox>;

const inBox = (b: Box, p: Local) =>
  p.a > b.a0 + EPS && p.a < b.a1 - EPS && p.c > b.c0 + EPS && p.c < b.c1 - EPS;

/** True when the segment p-q runs through the inside of the box (Liang-Barsky). */
function crossesBox(b: Box, p: Local, q: Local): boolean {
  let t0 = 0;
  let t1 = 1;
  const da = q.a - p.a;
  const dc = q.c - p.c;
  const sides: [number, number][] = [
    [-da, p.a - (b.a0 + EPS)],
    [da, b.a1 - EPS - p.a],
    [-dc, p.c - (b.c0 + EPS)],
    [dc, b.c1 - EPS - p.c],
  ];
  for (const [pp, qq] of sides) {
    if (Math.abs(pp) < 1e-12) {
      if (qq < 0) return false;
      continue;
    }
    const r = qq / pp;
    if (pp < 0) t0 = Math.max(t0, r);
    else t1 = Math.min(t1, r);
    if (t0 > t1) return false;
  }
  return t1 - t0 > 1e-9;
}

/** A point inside the box moved out onto its nearest side. */
function pushOut(b: Box, p: Local): Local {
  const options: [number, Local][] = [
    [p.a - b.a0, { a: b.a0, c: p.c }],
    [b.a1 - p.a, { a: b.a1, c: p.c }],
    [p.c - b.c0, { a: p.a, c: b.c0 }],
    [b.c1 - p.c, { a: p.a, c: b.c1 }],
  ];
  options.sort((x, y) => x[0] - y[0]);
  return options[0]![1];
}

/**
 * The shortest way from p to q outside the rows (both outside them): the
 * points between, round the corners of the box.
 */
function aroundRows(b: Box, p: Local, q: Local): Local[] {
  if (!crossesBox(b, p, q)) return [];
  const corners: Local[] = [
    { a: b.a0, c: b.c0 },
    { a: b.a1, c: b.c0 },
    { a: b.a1, c: b.c1 },
    { a: b.a0, c: b.c1 },
  ];
  const nodes = [p, q, ...corners];
  const n = nodes.length;
  const distTo = new Array<number>(n).fill(Infinity);
  const prev = new Array<number>(n).fill(-1);
  const done = new Array<boolean>(n).fill(false);
  distTo[0] = 0;
  for (;;) {
    let u = -1;
    for (let i = 0; i < n; i++) if (!done[i] && (u < 0 || distTo[i]! < distTo[u]!)) u = i;
    if (u < 0 || distTo[u] === Infinity || u === 1) break;
    done[u] = true;
    for (let v = 0; v < n; v++) {
      if (done[v] || crossesBox(b, nodes[u]!, nodes[v]!)) continue;
      const d = distTo[u]! + Math.hypot(nodes[v]!.a - nodes[u]!.a, nodes[v]!.c - nodes[u]!.c);
      if (d < distTo[v]!) {
        distTo[v] = d;
        prev[v] = u;
      }
    }
  }
  const out: Local[] = [];
  for (let v = prev[1]!; v > 0; v = prev[v]!) out.unshift(nodes[v]!);
  return out;
}

const pathCache = new WeakMap<object, Map<string, YardPath>>();

/** The path of a yard's trucks on the world's roads now (cached per road graph). */
export function yardPath(w: World, shape: YardShape): YardPath {
  let byGraph = pathCache.get(w.roadGraph);
  if (!byGraph) {
    byGraph = new Map();
    pathCache.set(w.roadGraph, byGraph);
  }
  const k = `${shape.id}:${shape.center.x}:${shape.center.z}:${shape.rotation}:${shape.lengthM}:${shape.widthM}`;
  let path = byGraph.get(k);
  if (!path) {
    path = buildPath(w, shape);
    byGraph.set(k, path);
  }
  return path;
}

function buildPath(w: World, shape: YardShape): YardPath {
  const lane = yardLane(w.roadGraph, shape, rules.road.joinToleranceM);
  const layout = yardLayout(shape, rules.yard);
  const line = truckAcross(shape, layout, rules.yard).line;
  const box = rowsBox(shape);
  const end = laneEndM(shape);
  const runIn: Local = { a: -lane.dir * end, c: line };
  const runOut: Local = { a: lane.dir * end, c: line };
  const pts: Local[] = [];
  const nodePos = (n: number | null) => (n === null ? null : w.roadGraph.nodes[n]!.pos);
  const arriveAt = nodePos(lane.arrive);
  if (arriveAt) {
    const p = local(shape, arriveAt);
    pts.push(p);
    const out = inBox(box, p) ? pushOut(box, p) : p;
    if (out !== p) pts.push(out);
    pts.push(...aroundRows(box, out, runIn));
  }
  pts.push(runIn);
  pts.push(runOut);
  const leaveAt = nodePos(lane.leave);
  if (leaveAt) {
    const p = local(shape, leaveAt);
    const out = inBox(box, p) ? pushOut(box, p) : p;
    pts.push(...aroundRows(box, runOut, out));
    if (out !== p) pts.push(out);
    pts.push(p);
  }
  // Points that fall together are dropped (a node right at the run-in point).
  const world: Vec2[] = [];
  for (const p of pts) {
    const at = areaPoint(shape, p.a, p.c);
    const last = world[world.length - 1];
    if (!last || Math.hypot(last.x - at.x, last.z - at.z) > 0.01) world.push(at);
  }
  const cum = [0];
  for (let i = 1; i < world.length; i++) {
    cum.push(
      cum[i - 1]! + Math.hypot(world[i]!.x - world[i - 1]!.x, world[i]!.z - world[i - 1]!.z),
    );
  }
  const runInAt = areaPoint(shape, runIn.a, runIn.c);
  let laneFrom = 0;
  for (let i = 0; i < world.length; i++) {
    if (Math.hypot(world[i]!.x - runInAt.x, world[i]!.z - runInAt.z) <= 0.01) laneFrom = cum[i]!;
  }
  return {
    pts: world,
    cum,
    total: cum[cum.length - 1]!,
    laneFrom,
    laneTo: laneFrom + 2 * end,
    dir: lane.dir,
    arrive: lane.arrive,
    leave: lane.leave,
  };
}

/** The point at s along a path and the way it runs there (a heading). */
export function pathAt(path: YardPath, s: number): { p: Vec2; heading: number } {
  const n = path.pts.length;
  if (n === 1) return { p: { ...path.pts[0]! }, heading: 0 };
  const t = Math.max(0, Math.min(path.total, s));
  let i = 0;
  while (i < n - 2 && path.cum[i + 1]! <= t) i++;
  const a = path.pts[i]!;
  const b = path.pts[i + 1]!;
  const len = path.cum[i + 1]! - path.cum[i]!;
  const k = len > 0 ? (t - path.cum[i]!) / len : 0;
  return {
    p: { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k },
    heading: Math.atan2(a.z - b.z, b.x - a.x),
  };
}

/** The nearest s on a path to a point. */
function nearestS(path: YardPath, p: Vec2): number {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i + 1 < path.pts.length; i++) {
    const a = path.pts[i]!;
    const b = path.pts[i + 1]!;
    const len = path.cum[i + 1]! - path.cum[i]!;
    const k =
      len > 0
        ? Math.max(
            0,
            Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.z - a.z) * (b.z - a.z)) / len ** 2),
          )
        : 0;
    const d = Math.hypot(a.x + (b.x - a.x) * k - p.x, a.z + (b.z - a.z) * k - p.z);
    if (d < bestD - EPS) {
      bestD = d;
      best = path.cum[i]! + k * len;
    }
  }
  return best;
}

/** s on the truck line level with a point of the yard (its place along the yard). */
function laneS(shape: YardShape, path: YardPath, p: Vec2): number {
  const s = path.laneFrom + (alongOf(shape, p) * path.dir + laneEndM(shape));
  return Math.max(path.laneFrom, Math.min(path.laneTo, s));
}

/** The heading of trucks standing in a yard's truck lane: the way of its arrows. */
export function laneHeading(w: World, shape: YardShape): number {
  return yardPath(w, shape).dir === 1 ? shape.rotation : shape.rotation + Math.PI;
}

/** Where a busy truck's middle ends on the path: its front at the leave node. */
function endS(path: YardPath, t: YardTrip): number {
  return Math.max(path.laneTo, path.total - t.lengthM / 2);
}

/** True when p lies in a new yard (a little beyond its edges too). */
function inNewYard(shape: YardShape, p: Vec2): boolean {
  if (isLegacyYard(shape)) return false;
  const l = local(shape, p);
  return Math.abs(l.a) <= shape.lengthM / 2 + 1 && Math.abs(l.c) <= shape.widthM / 2 + 1;
}

/** The new yard a point lies in, if any. */
function newYardAt(w: World, p: Vec2): YardShape | undefined {
  return w.structures.find((s): s is YardShape => s.type === 'yardBlock' && inNewYard(s, p));
}

function yardById(w: World, id: number): YardShape | undefined {
  const s = w.structures.find((x) => x.id === id);
  return s?.type === 'yardBlock' ? s : undefined;
}

/** Something that drives on a yard's path: a terminal truck, or a cargo owner's truck. */
export interface YardDriver {
  id: number;
  pos: Vec2;
  heading: number;
}

/** A truck's size and speed on the path. */
export interface YardDrive {
  lengthM: number;
  speedMs: number;
}

/** Meters from where a trip set off onto the path to the path's start. */
function joinLength(path: YardPath, t: YardTrip): number {
  const a = t.joinFrom;
  const b = path.pts[0]!;
  return a ? Math.hypot(b.x - a.x, b.z - a.z) : 0;
}

/** Puts the driver where its trip is. */
function place(path: YardPath, d: YardDriver, t: YardTrip): void {
  const len = joinLength(path, t);
  if (t.s < 0 && t.joinFrom && len > EPS) {
    // On its way from the road onto the path's start.
    const a = t.joinFrom;
    const b = path.pts[0]!;
    const k = Math.max(0, 1 + t.s / len);
    d.pos = { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k };
    d.heading = Math.atan2(a.z - b.z, b.x - a.x);
    return;
  }
  const at = pathAt(path, t.s);
  d.pos = at.p;
  d.heading = at.heading;
}

/** A trip for a truck already in a yard (after load, or left over): where it stands on the path. */
function tripHere(path: YardPath, shape: YardShape, d: YardDriver, lengthM: number): YardTrip {
  return {
    blockId: shape.id,
    s: nearestS(path, d.pos),
    lengthM,
    entered: true,
    stop: null,
    parked: false,
    done: false,
  };
}

/** The others on a yard's path (on it, or standing at its end about to leave). */
function othersOn(w: World, blockId: number, id: number): [number, YardTrip][] {
  return [...w.yardTrips].filter(([k, t]) => k !== id && t.blockId === blockId && t.entered);
}

/** Drives a trip one step toward s = goal (never back), keeping the gap to the one in front. */
function advance(
  w: World,
  path: YardPath,
  d: YardDriver,
  t: YardTrip,
  goal: number,
  drive: YardDrive,
  dt: number,
): void {
  const gap = rules.traffic.safeGapM;
  if (!t.entered) {
    // In at the start only when nobody stands or drives there.
    const busy = othersOn(w, t.blockId, d.id).some(
      ([, o]) => o.s < (o.lengthM + t.lengthM) / 2 + gap,
    );
    if (busy) return;
    t.entered = true;
    // Straight on from where it stands on the road to the start of the path.
    const len = joinLength(path, t);
    t.s = len > 0.01 ? -len : 0;
    if (t.s === 0) delete t.joinFrom;
  }
  let want = Math.max(0, Math.min(drive.speedMs * dt, goal - t.s));
  for (const [k, o] of othersOn(w, t.blockId, d.id)) {
    if (o.s < t.s || (o.s === t.s && k > d.id)) continue;
    want = Math.min(want, Math.max(0, o.s - t.s - (o.lengthM + t.lengthM) / 2 - gap));
  }
  t.s += want;
  place(path, d, t);
}

/**
 * True when a truck `lengthM` long may come onto a yard's path now: nobody
 * stands or drives at its start (the truck itself not counted).
 */
export function yardEntryFree(w: World, blockId: number, id: number, lengthM: number): boolean {
  return !othersOn(w, blockId, id).some(
    ([, o]) => o.s < (o.lengthM + lengthM) / 2 + rules.traffic.safeGapM,
  );
}

/** True when a truck drives on a new yard's path now (or stands on it): it does not go by road. */
export function onYardPath(w: World, d: YardDriver, shape: YardShape): boolean {
  const t = w.yardTrips.get(d.id);
  if (t) return t.blockId === shape.id && !t.done;
  return inNewYard(shape, d.pos);
}

/**
 * Drives a truck that came by road to a new yard's arrive node (or stands
 * on its path) to its stop level with `spot` (systems/yard.ts laneSpot).
 * True while it stands there, facing the way of the lane: the yard machine
 * may serve it.
 */
export function driveToYardStop(
  w: World,
  d: YardDriver,
  shape: YardShape,
  spot: Vec2,
  drive: YardDrive,
  dt: number,
): boolean {
  const path = yardPath(w, shape);
  let t = w.yardTrips.get(d.id);
  if (t && (t.blockId !== shape.id || t.done)) t = undefined;
  if (!t) {
    t = inNewYard(shape, d.pos)
      ? tripHere(path, shape, d, drive.lengthM)
      : {
          blockId: shape.id,
          s: 0,
          lengthM: drive.lengthM,
          entered: false,
          stop: null,
          parked: false,
          done: false,
          joinFrom: { ...d.pos },
        };
    w.yardTrips.set(d.id, t);
  }
  const stop = laneS(shape, path, spot);
  // It never drives back: a stop behind it is where it stands.
  t.stop = t.entered ? Math.max(stop, t.s) : stop;
  if (t.parked && Math.abs(t.s - t.stop) < EPS) return true;
  t.parked = false;
  const before = t.s;
  advance(w, path, d, t, t.stop, drive, dt);
  // Held up beside the yard, close to its stop, by a truck standing in front: it stops here.
  const held =
    t.entered &&
    t.s - before < EPS &&
    t.stop - t.s <= EARLY_STOP_M &&
    t.s >= path.laneFrom + laneEndM(shape) - rowsHalfM(shape) - EPS &&
    othersOn(w, shape.id, d.id).some(([, o]) => o.parked && o.s > t!.s);
  if (held) t.stop = t.s;
  if (t.entered && Math.abs(t.s - t.stop) < EPS) {
    t.parked = true;
    d.heading = laneHeading(w, shape);
  }
  return t.parked;
}

/**
 * Drives a truck out of the new yard it is in (served, or sent elsewhere):
 * on along the path to its end. True once it is there (or was in no new
 * yard): it goes on by road from the leave node (exitNode). A free truck
 * (free) goes on to the node itself and its trip ends there.
 */
export function leaveYard(
  w: World,
  d: YardDriver,
  drive: YardDrive,
  dt: number,
  free = false,
): boolean {
  let t = w.yardTrips.get(d.id);
  if (t?.done) return true;
  const shape = t ? yardById(w, t.blockId) : newYardAt(w, d.pos);
  if (!shape || isLegacyYard(shape)) {
    w.yardTrips.delete(d.id);
    return true;
  }
  const path = yardPath(w, shape);
  if (!t) {
    t = tripHere(path, shape, d, drive.lengthM);
    w.yardTrips.set(d.id, t);
  }
  if (!t.entered) {
    // Still waiting at the arrive node: it goes by road from there.
    w.yardTrips.delete(d.id);
    return true;
  }
  t.stop = null;
  t.parked = false;
  const goal = free ? path.total : endS(path, t);
  advance(w, path, d, t, goal, drive, dt);
  if (t.s < goal - EPS) return false;
  if (free) w.yardTrips.delete(d.id);
  else t.done = true;
  return true;
}

/** The road node a truck at the end of a yard's path sets off from, or null. */
export function exitNode(w: World, id: number): number | null {
  const t = w.yardTrips.get(id);
  if (!t?.done) return null;
  const shape = yardById(w, t.blockId);
  return shape ? yardPath(w, shape).leave : null;
}

/**
 * Trips that ended (once a step): a truck that drove off by road from the
 * end of a path, far enough not to stand in the way, or that is gone.
 * `at` gives where a truck is now (its vehicle, or where it stands), or
 * null when it is gone.
 */
export function pruneYardTrips(w: World, at: (id: number) => Vec2 | null): void {
  for (const [id, t] of [...w.yardTrips]) {
    const shape = yardById(w, t.blockId);
    const p = at(id);
    if (!shape || !p) {
      w.yardTrips.delete(id);
      continue;
    }
    if (!t.done) continue;
    const end = pathAt(yardPath(w, shape), t.s).p;
    if (Math.hypot(p.x - end.x, p.z - end.z) > t.lengthM + rules.traffic.safeGapM) {
      w.yardTrips.delete(id);
    }
  }
}

/**
 * After load (the trips are not saved): every truck standing in a new
 * yard gets its trip again, where it stands; one parked for its yard
 * machine stays parked.
 */
export function findTrips(
  w: World,
  trucks: readonly { d: YardDriver; drive: YardDrive; parked: boolean }[],
): void {
  for (const { d, drive, parked } of trucks) {
    if (w.yardTrips.has(d.id)) continue;
    const shape = newYardAt(w, d.pos);
    if (!shape) continue;
    const t = tripHere(yardPath(w, shape), shape, d, drive.lengthM);
    if (parked) {
      t.stop = t.s;
      t.parked = true;
    }
    w.yardTrips.set(d.id, t);
  }
}

/** The yard trip of a truck, for the yard system (systems/yard.ts: the front truck first). */
export function yardTripOf(w: World, id: number): YardTrip | undefined {
  return w.yardTrips.get(id);
}
