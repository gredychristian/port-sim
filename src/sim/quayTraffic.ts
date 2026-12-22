// Terminal trucks on a quay (GDD 4.3, Task 35): they drive the quay's
// lanes as a one-way loop, not the road graph.
//
// The loop (in the quay's own frame: u along from its middle, f in from
// its front): the passing lane along the quay (+u), a turn into the return
// lane near the far end, the return lane back along the quay's back (-u),
// and a turn back into the passing lane near the other end. The turns lie
// past the straight part (sim/quays.ts straightHalfM), where no hatch
// cover lies.
//
// A truck sent to a crane arrives on the road at the quay's road node. It
// drives in straight onto the return lane (join), follows the loop through
// the turn, and drives straight along the passing lane to its stop level
// with the crane. The last LANE_CHANGE_M it moves over into the truck lane
// under the crane and stops there: its spot. When that spot is taken by a
// truck already standing there, it stops beside it in the passing lane
// (the crane reaches both). Once served it drives on straight, back into
// the passing lane, through the turn at the far end (the U-turn), and back
// along the return lane to the road node, where it leaves the quay (leave)
// and goes on by road.
//
// Trucks on the loop keep rules.json traffic.safeGapM to the one in front
// in the same lane and never pass each other there; a truck standing in
// the truck lane does not hold up those passing it in the passing lane.
//
// The trips (QuayTrip) are never saved, like the vehicles: after load a
// truck on a quay finds the loop again from where it stands. No random
// numbers here.
import { angleToDir } from '../shared/geometry';
import { targetNode } from '../shared/roadGraph';
import type { RulesData, Unit, Vec2 } from '../shared/types';
import rulesJson from '../data/rules.json';
import { laneLayout, quayOut, quayPoint, straightHalfM, turnRadiusM, type Quay } from './quays';
import { vehicleSpec } from './systems/vehicles';
import { unitSpeedFactor } from './upgrades';
import type { World } from './world';

const rules: RulesData = rulesJson;

/** Meters a truck drives while it moves over from the passing lane into the truck lane. */
export const LANE_CHANGE_M = 10;
/** Meters a truck drives while it pulls out of the truck lane (short: a truck may stand in front). */
const PULL_OUT_M = 4;
/** Points on each quarter turn of the loop. */
const TURN_PIECES = 6;
const EPS = 1e-6;

/** One truck's drive on a quay. Never saved. */
export interface QuayTrip {
  quayId: number;
  leg: 'join' | 'loop' | 'leave';
  from: Vec2; // a straight leg (join, leave): from here
  to: Vec2; // to here
  legS: number; // meters of the leg done
  tau: number; // on the loop: where the truck's middle is, meters from the start of the passing lane
  shift: number; // 0 in the passing lane, 1 in the truck lane (only on the straight part)
  stop: number | null; // tau of its stop on the straight part; null = leaving
  wantTruckLane: boolean; // stop in the truck lane (else beside it, in the passing lane)
  parked: boolean; // standing at its stop
  exitTau: number; // where it leaves the loop: level with the road node, on the return lane
  exitAt: Vec2; // where it ends: the road node
}

/** A point of a quay in its own frame. */
interface LocalPoint {
  u: number;
  f: number;
}

/** The loop of a quay: a closed line of points, and the meters along it to each. */
export interface QuayLoop {
  pts: LocalPoint[];
  cum: number[]; // cum[i]: meters from pts[0] to pts[i]; cum[pts.length] = total
  total: number;
  straightM: number; // the passing lane: tau 0 .. straightM
  returnStart: number; // tau where the return lane starts (at u = +c)
  c: number; // half the straight part
  passF: number;
  truckF: number;
  returnF: number;
}

/** The truck loop of a quay (sim/quays.ts lanes and turns). */
export function quayLoop(quay: Quay): QuayLoop {
  const lanes = laneLayout(quay);
  const c = straightHalfM(quay);
  const r = turnRadiusM(quay);
  const p = lanes.passM;
  const b = lanes.returnM;
  const pts: LocalPoint[] = [];
  const arc = (cu: number, cf: number, from: number, to: number) => {
    for (let i = 1; i <= TURN_PIECES; i++) {
      const a = from + ((to - from) * i) / TURN_PIECES;
      pts.push({ u: cu + r * Math.cos(a), f: cf + r * Math.sin(a) });
    }
  };
  const line = (u: number, f: number) => {
    const last = pts[pts.length - 1];
    if (!last || Math.hypot(last.u - u, last.f - f) > EPS) pts.push({ u, f });
  };
  // Passing lane (+u), turn into the return lane at +c, return lane (-u), turn back at -c.
  pts.push({ u: -c, f: p });
  line(c, p);
  arc(c, p + r, -Math.PI / 2, 0);
  line(c + r, b - r);
  arc(c, b - r, 0, Math.PI / 2);
  const returnAt = pts.length - 1;
  line(-c, b);
  arc(-c, b - r, Math.PI / 2, Math.PI);
  line(-c - r, p + r);
  arc(-c, p + r, Math.PI, (3 * Math.PI) / 2);
  pts.pop(); // back at the start: the loop closes on pts[0]
  const cum = [0];
  for (let i = 1; i <= pts.length; i++) {
    const a = pts[i - 1]!;
    const q = pts[i % pts.length]!;
    cum.push(cum[i - 1]! + Math.hypot(q.u - a.u, q.f - a.f));
  }
  return {
    pts,
    cum,
    total: cum[pts.length]!,
    straightM: 2 * c,
    returnStart: cum[returnAt]!,
    c,
    passF: p,
    truckF: lanes.truckM,
    returnF: b,
  };
}

/** tau wrapped onto the loop. */
const wrap = (loop: QuayLoop, tau: number) => ((tau % loop.total) + loop.total) % loop.total;

/** Meters forward along the loop from a to b (0 when they are the same). */
export function aheadM(loop: QuayLoop, a: number, b: number): number {
  const d = wrap(loop, b - a);
  return d > loop.total - EPS ? 0 : d;
}

/** Meters between two points of the loop, either way round. */
const apartM = (loop: QuayLoop, a: number, b: number) =>
  Math.min(aheadM(loop, a, b), aheadM(loop, b, a));

/** The loop point at tau and its direction (in the quay's frame). */
function loopAt(loop: QuayLoop, tau: number): { p: LocalPoint; du: number; df: number } {
  const t = wrap(loop, tau);
  const n = loop.pts.length;
  let i = 0;
  while (i < n - 1 && loop.cum[i + 1]! <= t) i++;
  const a = loop.pts[i]!;
  const b = loop.pts[(i + 1) % n]!;
  const len = loop.cum[i + 1]! - loop.cum[i]!;
  const k = len > 0 ? (t - loop.cum[i]!) / len : 0;
  return {
    p: { u: a.u + (b.u - a.u) * k, f: a.f + (b.f - a.f) * k },
    du: len > 0 ? (b.u - a.u) / len : 1,
    df: len > 0 ? (b.f - a.f) / len : 0,
  };
}

/** True on the straight part of the passing lane (where the truck lane lies beside it). */
const onStraight = (loop: QuayLoop, tau: number) => wrap(loop, tau) <= loop.straightM + EPS;

/** tau of a point of the passing lane (its u kept on the straight part). */
export function passTau(loop: QuayLoop, u: number): number {
  return Math.max(-loop.c, Math.min(loop.c, u)) + loop.c;
}

/** tau of a point of the return lane (its u kept on the straight part). */
function returnTau(loop: QuayLoop, u: number): number {
  return loop.returnStart + loop.c - Math.max(-loop.c, Math.min(loop.c, u));
}

/** A point of the quay in its own frame (u along, f in from the front). */
function localOf(w: World, quay: Quay, p: Vec2): LocalPoint {
  const d = angleToDir(quay.rotation);
  const out = quayOut(w, quay);
  const dx = p.x - quay.center.x;
  const dz = p.z - quay.center.z;
  return { u: dx * d.x + dz * d.z, f: quay.widthM / 2 - (dx * out.x + dz * out.z) };
}

/** True when p lies inside a quay, off its edges. */
function onQuay(w: World, quay: Quay, p: Vec2): boolean {
  const l = localOf(w, quay, p);
  return Math.abs(l.u) < quay.lengthM / 2 - 0.5 && l.f > 0 && l.f < quay.widthM - 0.5;
}

/** The nearest tau on the loop to a point of the quay. */
function nearestTau(loop: QuayLoop, l: LocalPoint): number {
  let best = 0;
  let bestD = Infinity;
  const n = loop.pts.length;
  for (let i = 0; i < n; i++) {
    const a = loop.pts[i]!;
    const b = loop.pts[(i + 1) % n]!;
    const len = loop.cum[i + 1]! - loop.cum[i]!;
    const k =
      len > 0
        ? Math.max(
            0,
            Math.min(1, ((l.u - a.u) * (b.u - a.u) + (l.f - a.f) * (b.f - a.f)) / len ** 2),
          )
        : 0;
    const d = Math.hypot(a.u + (b.u - a.u) * k - l.u, a.f + (b.f - a.f) * k - l.f);
    if (d < bestD) {
      bestD = d;
      best = loop.cum[i]! + k * len;
    }
  }
  return best;
}

/** Where the quay's road node is, or (no road) the middle of its back. */
function exitPoint(w: World, quay: Quay): Vec2 {
  const node = targetNode(w.roadGraph, quay, rules.road.joinToleranceM);
  return node !== null ? { ...w.roadGraph.nodes[node]!.pos } : quayPoint(w, quay, 0, quay.widthM);
}

/** A new trip for a truck on (or at) a quay: on the loop where it stands, or in from where it is. */
function startTrip(w: World, truck: Unit, quay: Quay, loop: QuayLoop): QuayTrip {
  const exitAt = exitPoint(w, quay);
  const exitTau = returnTau(loop, localOf(w, quay, exitAt).u);
  const here = localOf(w, quay, truck.pos);
  const base = {
    quayId: quay.id,
    from: { ...truck.pos },
    to: { ...truck.pos },
    legS: 0,
    stop: null,
    wantTruckLane: true,
    parked: false,
    exitTau,
    exitAt,
  };
  if (onQuay(w, quay, truck.pos)) {
    const tau = nearestTau(loop, here);
    const inTruckLane =
      onStraight(loop, tau) && Math.abs(here.f - loop.truckF) < Math.abs(here.f - loop.passF);
    return { ...base, leg: 'loop', tau, shift: inTruckLane ? 1 : 0 };
  }
  // In straight onto the return lane, level with where it is.
  const tau = returnTau(loop, here.u);
  const p = loopAt(loop, tau).p;
  return { ...base, leg: 'join', to: quayPoint(w, quay, p.u, p.f), tau, shift: 0 };
}

/** The truck's length and its top speed on the quay (m/s). */
function truckSpec(truck: Unit): { lengthM: number; speedMs: number } {
  const spec = vehicleSpec(truck.equipmentId);
  return { lengthM: spec.lengthM, speedMs: spec.topSpeedMs * unitSpeedFactor(truck) };
}

/** The lane a trip is in where it is: 0 passing (or any lane off the straight part), 1 truck lane. */
function laneOf(loop: QuayLoop, t: QuayTrip): number {
  return onStraight(loop, t.tau) ? t.shift : 0;
}

/** True when a trip is (partly) in the passing lane, or on the loop past the straight part. */
const inPass = (loop: QuayLoop, t: QuayTrip) => laneOf(loop, t) < 1 - EPS;
/** True when a trip is (partly) in the truck lane. */
const inTruckLane = (loop: QuayLoop, t: QuayTrip) => laneOf(loop, t) > EPS;

/** Puts the truck where its trip is. */
function placeTruck(w: World, quay: Quay, loop: QuayLoop, truck: Unit, t: QuayTrip): void {
  if (t.leg !== 'loop') {
    const len = Math.hypot(t.to.x - t.from.x, t.to.z - t.from.z);
    const k = len > 0 ? Math.min(1, t.legS / len) : 1;
    truck.pos = { x: t.from.x + (t.to.x - t.from.x) * k, z: t.from.z + (t.to.z - t.from.z) * k };
    if (len > EPS) truck.heading = Math.atan2(t.from.z - t.to.z, t.to.x - t.from.x);
    return;
  }
  const { p, du, df } = loopAt(loop, t.tau);
  const f = p.f + laneOf(loop, t) * (loop.truckF - loop.passF);
  truck.pos = quayPoint(w, quay, p.u, f);
  // The direction in the world: along the quay, and in (f grows away from the sea).
  const d = angleToDir(quay.rotation);
  const out = quayOut(w, quay);
  const x = d.x * du - out.x * df;
  const z = d.z * du - out.z * df;
  truck.heading = Math.atan2(-z, x);
}

/**
 * The other trips on the same quay's loop, with those just leaving it: one
 * on its short leg to the road node still stands where it left (exitTau, in
 * the passing lane) until it is off the quay.
 */
function othersOn(w: World, quayId: number, id: number): [number, QuayTrip][] {
  return [...w.quayTrips].filter(
    ([k, t]) => k !== id && t.quayId === quayId && (t.leg === 'loop' || t.leg === 'leave'),
  );
}

/** Drives a trip one step of dt seconds. */
function step(w: World, quay: Quay, truck: Unit, t: QuayTrip, dt: number): void {
  const loop = quayLoop(quay);
  const { lengthM, speedMs } = truckSpec(truck);
  const gap = lengthM + rules.traffic.safeGapM;
  let want = speedMs * dt;
  if (t.leg === 'join') {
    // It comes onto the loop only where nobody drives or comes along.
    if (t.legS === 0) {
      const busy = [...w.quayTrips].some(
        ([k, o]) =>
          k !== truck.id &&
          o.quayId === quay.id &&
          ((o.leg === 'join' && o.legS > 0) ||
            (o.leg === 'loop' && apartM(loop, o.tau, t.tau) < gap + want)),
      );
      if (busy) return;
    }
    t.legS += want;
    if (t.legS >= Math.hypot(t.to.x - t.from.x, t.to.z - t.from.z) - EPS) t.leg = 'loop';
    placeTruck(w, quay, loop, truck, t);
    return;
  }
  if (t.leg === 'leave') {
    t.legS += want;
    placeTruck(w, quay, loop, truck, t);
    return;
  }
  if (t.parked) return;
  const others = othersOn(w, quay.id, truck.id);
  // Choosing the lane of its stop: the truck lane, unless a truck already stands there.
  if (t.stop !== null && t.shift === 0) {
    t.wantTruckLane = !others.some(
      ([, o]) => laneOf(loop, o) >= 1 && apartM(loop, o.tau, t.stop!) < gap,
    );
  }
  // Out of the truck lane: only with room in the passing lane behind it,
  // and none standing in it beside or just ahead (it would pull out onto it).
  if (t.stop === null && laneOf(loop, t) >= 1) {
    const inTheWay = others.some(
      ([, o]) =>
        inPass(loop, o) &&
        (aheadM(loop, o.tau, t.tau) < gap + want || aheadM(loop, t.tau, o.tau) < gap),
    );
    if (inTheWay) return;
  }
  const goal = t.stop ?? t.exitTau;
  want = Math.min(want, aheadM(loop, t.tau, goal));
  // Never closer than the gap to the one in front in the same lane. A truck
  // pulling out of the truck lane is in the passing lane before it reaches
  // the one standing in front of it; it keeps the gap to the ones already in
  // the passing lane ahead of it from the start (it merges behind them).
  const leaving = t.stop === null;
  for (const [, o] of others) {
    const sameLane =
      ((leaving || inPass(loop, t)) && inPass(loop, o)) ||
      (!leaving && inTruckLane(loop, t) && inTruckLane(loop, o));
    if (!sameLane) continue;
    const d = aheadM(loop, t.tau, o.tau);
    if (d > 0 && d < loop.total / 2) want = Math.min(want, Math.max(0, d - gap));
  }
  const tau0 = t.tau;
  const shift0 = t.shift;
  const from = { ...truck.pos };
  const move = (m: number) => {
    t.tau = wrap(loop, tau0 + m);
    t.shift = shift0;
    if (onStraight(loop, t.tau)) {
      if (t.stop !== null && t.wantTruckLane) {
        t.shift = Math.max(t.shift, Math.min(1, 1 - aheadM(loop, t.tau, t.stop) / LANE_CHANGE_M));
      } else {
        t.shift = Math.max(0, t.shift - m / PULL_OUT_M);
      }
    } else {
      t.shift = 0;
    }
    placeTruck(w, quay, loop, truck, t);
  };
  // Moving over to the other lane adds a sideways part: it drives slower
  // then, so it is never faster than its top speed.
  const fits = (m: number) => {
    move(m);
    return Math.hypot(truck.pos.x - from.x, truck.pos.z - from.z) <= speedMs * dt + EPS;
  };
  if (!fits(want)) {
    let lo = 0;
    let hi = want;
    for (let i = 0; i < 12; i++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) lo = mid;
      else hi = mid;
    }
    if (lo > 0) want = lo; // else the whole step, rather than stand still
    move(want);
  }
  if (t.stop !== null && aheadM(loop, t.tau, t.stop) < EPS) {
    t.tau = t.stop;
    t.shift = t.wantTruckLane ? 1 : 0;
    t.parked = true;
  } else if (t.stop === null && aheadM(loop, t.tau, t.exitTau) < EPS) {
    // Level with the road node: off the loop, straight on. A truck with
    // work stops with its front at the node (systems/vehicles.ts takes it
    // onto the road from there); a free one goes on off the quay, where it
    // waits for its next job.
    placeTruck(w, quay, loop, truck, t);
    t.leg = 'leave';
    t.from = { ...truck.pos };
    t.to = truck.truckJobs ? leaveEnd(t.from, t.exitAt, lengthM) : { ...t.exitAt };
    t.legS = 0;
    return;
  }
  placeTruck(w, quay, loop, truck, t);
}

/** Where a truck's middle stops on its way from `from` to the road node: its front at the node. */
function leaveEnd(from: Vec2, node: Vec2, lengthM: number): Vec2 {
  const d = Math.hypot(node.x - from.x, node.z - from.z);
  const k = d > lengthM / 2 ? (d - lengthM / 2) / d : 0;
  return { x: from.x + (node.x - from.x) * k, z: from.z + (node.z - from.z) * k };
}

/** True when a truck stands where it leaves a quay: its front (about) at the road node. */
function atExit(w: World, quay: Quay, truck: Unit): boolean {
  const at = exitPoint(w, quay);
  return Math.hypot(at.x - truck.pos.x, at.z - truck.pos.z) < truckSpec(truck).lengthM / 2 + 1;
}

/**
 * Drives a truck that is at a quay (it came by road to the quay's node,
 * or stands on it) to its stop level with `spot` (sim/systems/cranes.ts
 * truckSpotAt: in the truck lane under the crane). True while it stands
 * there (or beside it, in the passing lane): the crane may serve it. Its
 * position is the truck's.
 */
export function driveToQuayStop(
  w: World,
  truck: Unit,
  quay: Quay,
  spot: Vec2,
  dt: number,
): boolean {
  const loop = quayLoop(quay);
  let t = w.quayTrips.get(truck.id);
  if (t && t.quayId !== quay.id) return leaveQuay(w, truck, dt) && false;
  if (!t) {
    t = startTrip(w, truck, quay, loop);
    w.quayTrips.set(truck.id, t);
  }
  const stop = passTau(loop, localOf(w, quay, spot).u);
  if (t.parked && t.stop !== null && Math.abs(t.stop - stop) < 0.5) return true;
  if (t.leg === 'leave') {
    // Sent back to a crane on the quay it was leaving: in again from the node.
    t.leg = 'join';
    [t.from, t.to] = [{ ...truck.pos }, { ...t.from }];
    t.legS = 0;
    t.tau = t.exitTau;
  }
  t.parked = false;
  t.stop = stop;
  step(w, quay, truck, t, dt);
  return t.parked;
}

/** The quay a point lies on, if any. */
function quayAt(w: World, p: Vec2): Quay | undefined {
  return w.structures.find((s): s is Quay => s.type === 'quay' && onQuay(w, s, p));
}

/**
 * Drives a truck off the quay it is on (served, or sent elsewhere): on
 * along the passing lane, the U-turn into the return lane, back to the
 * road node. True once it is off (or was on no quay): it goes on by road
 * from there.
 */
export function leaveQuay(w: World, truck: Unit, dt: number): boolean {
  let t = w.quayTrips.get(truck.id);
  const quay = t
    ? w.structures.find((s): s is Quay => s.id === t!.quayId && s.type === 'quay')
    : quayAt(w, truck.pos);
  if (!quay) {
    w.quayTrips.delete(truck.id);
    return true;
  }
  if (!t) {
    // Already at the road node (a node a little inside the quay's edge): off.
    if (atExit(w, quay, truck)) return true;
    t = startTrip(w, truck, quay, quayLoop(quay));
    w.quayTrips.set(truck.id, t);
  }
  if (t.leg === 'join') {
    // Not on the loop yet: back to where it came from.
    w.quayTrips.delete(truck.id);
    truck.pos = { ...t.from };
    return true;
  }
  t.stop = null;
  t.parked = false;
  step(w, quay, truck, t, dt);
  const done =
    t.leg === 'leave' && t.legS >= Math.hypot(t.to.x - t.from.x, t.to.z - t.from.z) - EPS;
  if (done) {
    truck.pos = { ...t.to };
    w.quayTrips.delete(truck.id);
  }
  return done;
}

/** True when a truck is on a quay's lanes (or driving on or off it). */
export function onQuayLanes(w: World, truck: Unit): boolean {
  return w.quayTrips.has(truck.id) || quayAt(w, truck.pos) !== undefined;
}
