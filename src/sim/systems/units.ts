// System: the player's land equipment (GDD 3.5, docs/architecture.md
// section 8, Task 17): HMCs, RTGs, reach stackers, and terminal trucks.
//
// A land unit stands still (a Unit with a position) until it has to go
// somewhere. Then it drives on the road graph as a vehicle with the
// unit's own id (systems/vehicles.ts). When it arrives it leaves the road
// and parks inside the place it drove to, clear of the units already
// there: off the road it drives straight to its spot at its own speed
// (sim/offRoad.ts, Unit.parkAt, saved), and it comes onto the road the
// same way, from where it stands (the vehicle's lead). Where it goes:
// - delivering: a unit from the dealer (systems/gate.ts) drives to the
//   nearest gate trucks can use. Parked there, it has been delivered.
// - traveling: to its post (UnitPost), chosen by the player with
//   assignUnit: an HMC to a quay, an RTG or reach stacker to a container
//   yard. A terminal truck joins the terminal's pool where it stands;
//   the job queue sends it out (systems/jobs.ts).
// A unit at work (state working) belongs to the job queue, the cranes,
// and the yard system: it is not moved here, and cannot be posted.
// A unit that cannot start yet (no route) tries again later; one that has
// not moved for rules.json traffic.stuckAfterS says why (travelHeld). The
// vehicle is never saved: after load, a unit on its way sets off again
// from where it was, to the road node nearest to it.
//
// Runs where the jobs system will (docs/architecture.md section 6): before
// the vehicles drive. No random numbers here.
import { angleToDir, pointInPolygon, rectCorners } from '../../shared/geometry';
import { MOVER_STRIDE, type CommandResult } from '../../shared/protocol';
import { reachable, serviceNodes, targetNode } from '../../shared/roadGraph';
import type {
  EquipmentKind,
  RectShape,
  RulesData,
  Structure,
  Unit,
  UnitPost,
  Vec2,
} from '../../shared/types';
import rulesJson from '../../data/rules.json';
import { equipmentItem, isLandKind, moverKindOf } from '../equipment';
import { moveToward, unitSpeedMs } from '../offRoad';
import { craneLaneM } from '../hatches';
import { goodGates } from '../nav/roadGraph';
import { quayPoint } from '../quays';
import { machineAcross } from '../yardWork';
import { areaPoint } from '../../shared/yardMachines';
import { yardMachineProblem } from '../../shared/yardFit';
import { SIM_DT } from '../../shared/time';
import type { World } from '../world';
import { removeVehicle, setVehicleGoal, spawnVehicle, type Vehicle } from './vehicles';

const rules: RulesData = rulesJson;

/** A unit whose vehicle has no route tries again this often (game seconds). */
const RETRY_S = 30;
/** Room between two parked units, meters. */
const PARK_GAP_M = 4;
/** Grid steps tried each way for a free parking spot. */
const PARK_TRIES = 12;

const dist = (a: Vec2, b: Vec2) => Math.hypot(b.x - a.x, b.z - a.z);

/** Land equipment: every kind but the tugboat. */
export function isLandUnit(u: Unit): boolean {
  const item = equipmentItem(u.equipmentId);
  return item !== undefined && isLandKind(item.kind);
}

/** A unit driving to its post, or in from the dealer. */
function isMoving(u: Unit): boolean {
  return u.state === 'traveling' || u.state === 'delivering';
}

function inside(area: RectShape, p: Vec2): boolean {
  return pointInPolygon(p, rectCorners(area.center, area.rotation, area.lengthM, area.widthM));
}

/** The quay or container yard a post points to, if it still stands. */
function postArea(w: World, post: UnitPost | undefined): Structure | undefined {
  if (!post || post.at === 'pool') return undefined;
  const id = post.at === 'quay' ? post.quayId : post.blockId;
  const type = post.at === 'quay' ? 'quay' : 'yardBlock';
  return w.structures.find((s) => s.id === id && s.type === type);
}

/** Room kept between a parked unit and the area's edge, meters. */
const PARK_MARGIN_M = 2;

/** Footprint of a unit: length along its heading, width across. */
function footprintOf(u: Unit): { lengthM: number; widthM: number } {
  return equipmentItem(u.equipmentId)?.footprint ?? { lengthM: 0, widthM: 0 };
}

/**
 * Where a unit parks in an area, facing along it, starting from `from`:
 * of the spots on a grid one unit length (along the area) by one unit
 * width (across it) apart, the one nearest to `from` that keeps the whole
 * unit inside the area and clear of the units already standing there
 * (they face along it too). When the area is full, the nearest free spot
 * beside it (across, so not on the road through a gate); where it stopped
 * when even that is full.
 */
export function freeSpot(w: World, u: Unit, area: RectShape, from: Vec2): Vec2 {
  const { lengthM, widthM } = footprintOf(u);
  const along = angleToDir(area.rotation);
  const left = angleToDir(area.rotation + Math.PI / 2);
  const local = (p: Vec2) => {
    const dx = p.x - area.center.x;
    const dz = p.z - area.center.z;
    return { a: dx * along.x + dz * along.z, c: dx * left.x + dz * left.z };
  };
  const clamp = (v: number, half: number) => Math.max(-half, Math.min(half, v));
  const halfA = Math.max(0, area.lengthM / 2 - lengthM / 2 - PARK_MARGIN_M);
  const halfC = Math.max(0, area.widthM / 2 - widthM / 2 - PARK_MARGIN_M);
  const start = local(from);
  // Units standing in the area, or beside it (where the overflow parks).
  const reachA = area.lengthM / 2 + lengthM;
  const reachC = area.widthM / 2 + (PARK_TRIES + 1) * (widthM + PARK_GAP_M);
  // A unit driving to its spot already counts as standing there, and one
  // on its way elsewhere where it stands now (it may wait to get on the road).
  const others = w.units
    .filter((o) => o !== u && isLandUnit(o))
    .map((o) => ({ ...local(o.parkAt ?? o.pos), ...footprintOf(o) }))
    .filter((o) => Math.abs(o.a) <= reachA && Math.abs(o.c) <= reachC);
  const free = (a: number, c: number) =>
    others.every(
      (o) =>
        Math.abs(o.a - a) >= (o.lengthM + lengthM) / 2 + PARK_GAP_M - 1e-6 ||
        Math.abs(o.c - c) >= (o.widthM + widthM) / 2 + PARK_GAP_M - 1e-6,
    );
  const stepA = lengthM + PARK_GAP_M;
  const stepC = widthM + PARK_GAP_M;
  const search = (maxC: number) => {
    let best: { a: number; c: number; d: number } | null = null;
    for (let i = -PARK_TRIES; i <= PARK_TRIES; i++) {
      for (let j = -PARK_TRIES; j <= PARK_TRIES; j++) {
        const a = clamp(start.a + i * stepA, halfA);
        const c = clamp(start.c + j * stepC, maxC);
        const d = Math.hypot(a - start.a, c - start.c);
        if ((!best || d < best.d - 1e-9) && free(a, c)) best = { a, c, d };
      }
    }
    return best;
  };
  const at = search(halfC) ??
    search(Infinity) ?? { a: clamp(start.a, halfA), c: clamp(start.c, halfC) };
  return {
    x: area.center.x + along.x * at.a + left.x * at.c,
    z: area.center.z + along.z * at.a + left.z * at.c,
  };
}

/** The road node a unit standing at p starts from: that of the place it stands in, or the nearest. */
export function startNode(w: World, p: Vec2): number | null {
  const tol = rules.road.joinToleranceM;
  for (const s of w.structures) {
    if (
      s.type !== 'quay' &&
      s.type !== 'yardBlock' &&
      s.type !== 'gate' &&
      s.type !== 'truckPool'
    ) {
      continue;
    }
    if (!inside(s, p)) continue;
    // Out of a yard block by its one-way exit (any road that touches it, without one).
    const node = serviceNodes(w.roadGraph, s, tol).leave ?? targetNode(w.roadGraph, s, tol);
    if (node !== null) return node;
  }
  let best: number | null = null;
  let bestDist = Infinity;
  w.roadGraph.nodes.forEach((n, i) => {
    const d = dist(n.pos, p);
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  });
  return best;
}

interface Destination {
  node: number; // road node it drives to
  area: Structure; // the place it parks in
}

/** Where a moving unit drives to now; null = nowhere it can go. */
function destination(w: World, u: Unit): Destination | null {
  const tol = rules.road.joinToleranceM;
  if (u.state === 'delivering') {
    let best: Destination | null = null;
    let bestDist = Infinity;
    for (const gate of goodGates(w)) {
      const node = targetNode(w.roadGraph, gate, tol);
      const d = dist(gate.center, u.pos);
      if (node !== null && d < bestDist) {
        best = { node, area: gate };
        bestDist = d;
      }
    }
    return best;
  }
  const area = postArea(w, u.post);
  const node = area ? serviceNodes(w.roadGraph, area, tol).arrive : null;
  return area && node !== null ? { node, area } : null;
}

/**
 * Where a unit parks in an area: an HMC on a quay in the quay's HMC lane
 * (GDD 4.3), an RTG or reach stacker in its block on the line it works on
 * (sim/yardWork.ts: the RTG over the truck and the rows, the reach stacker
 * in the lane), any other unit anywhere in the area.
 */
function parkArea(w: World, u: Unit, area: Structure): RectShape {
  if (area.type === 'yardBlock') {
    const across = machineAcross(w, u, area.id);
    if (across === null) return area;
    return {
      center: areaPoint(area, 0, across),
      rotation: area.rotation,
      lengthM: area.lengthM,
      widthM: footprintOf(u).widthM + 2 * PARK_MARGIN_M,
    };
  }
  if (u.kind !== 'hmc' || area.type !== 'quay') return area;
  return {
    center: quayPoint(w, area, 0, craneLaneM(area)),
    rotation: area.rotation,
    lengthM: area.lengthM,
    widthM: footprintOf(u).widthM + 2 * PARK_MARGIN_M,
  };
}

/**
 * The unit drives off the road to its spot in the area (chosen once, when
 * it leaves the road: clear of the others), one step at a time. When it is
 * there it stands facing along the area: it has arrived.
 */
function park(w: World, u: Unit, dest: Destination): void {
  u.parkAt ??= freeSpot(w, u, parkArea(w, u, dest.area), u.pos);
  if (!moveToward(u, u.parkAt, unitSpeedMs(u) * SIM_DT)) return;
  u.heading = dest.area.rotation;
  if (u.state === 'delivering') w.events.push({ type: 'equipmentDelivered', unitId: u.id });
  stopTrip(u);
}

/** The trip is over: the unit stands where it is. */
function stopTrip(u: Unit): void {
  delete u.parkAt;
  delete u.movedAt;
  u.state = 'idle';
}

// ---- Posting (assignUnit) ----

/** The post each kind takes (GDD 3.5); null = none (tugboats wait at their base). */
const POST_OF: Record<EquipmentKind, UnitPost['at'] | null> = {
  hmc: 'quay',
  rtg: 'yard',
  reachStacker: 'yard',
  terminalTruck: 'pool',
  tug: null,
};

const WRONG_POST: Record<UnitPost['at'], string> = {
  quay: 'HMC hanya bisa ditugaskan ke dermaga.',
  yard: 'RTG dan reach stacker hanya bisa ditugaskan ke container yard.',
  pool: 'Truk terminal hanya bisa ditugaskan ke pool terminal.',
};

/** Only the known fields, so nothing extra sent by the UI ends up in the save. */
function copyPost(p: UnitPost): UnitPost {
  switch (p.at) {
    case 'quay':
      return { at: 'quay', quayId: p.quayId };
    case 'yard':
      return { at: 'yard', blockId: p.blockId };
    default:
      return { at: 'pool' };
  }
}

const no = (reason: string): CommandResult => ({ ok: false, reason });

/**
 * assignUnit: posts a unit that has arrived (GDD 3.5). It drives there
 * over the roads (or stays, when it already stands there). Refused, with
 * the reason, for the wrong kind of place, when no road leads there, or
 * when a yard machine does not fit the yard (an RTG of another span, a
 * reach stacker without its free strip: shared/yardFit.ts).
 */
export function assignUnit(w: World, unitId: number, post: UnitPost): CommandResult {
  const u = w.units.find((x) => x.id === unitId);
  if (!u) return no('Alat tidak ditemukan.');
  const item = equipmentItem(u.equipmentId);
  const want = item ? POST_OF[item.kind] : null;
  if (!item || want === null) {
    return no('Tugboat tidak ditugaskan: tugboat menunggu di pangkalan sampai dikirim ke kapal.');
  }
  if (u.state === 'delivering') return no('Alat ini masih dalam pengiriman.');
  if (u.state === 'broken') return no('Alat ini rusak. Perbaiki dulu di layar Perawatan.');
  if (u.state === 'inService') return no('Alat ini sedang diservis. Tunggu sampai selesai.');
  // A crane with containers on their way to it for loading is busy too.
  const busy = u.state === 'working' || w.jobs.some((j) => j.kind === 'load' && j.craneId === u.id);
  if (busy) return no('Alat ini sedang bekerja. Tunggu sampai tugasnya selesai.');
  if (post.at !== want) return no(WRONG_POST[want]);
  if (post.at === 'pool') {
    u.post = copyPost(post);
    return { ok: true };
  }
  const area = postArea(w, post);
  const place = post.at === 'quay' ? 'dermaga' : 'container yard';
  if (!area) return no(`${post.at === 'quay' ? 'Dermaga' : 'Container yard'} tidak ditemukan.`);
  // An RTG only in a yard of its span, a reach stacker only with its strip free (shared/yardFit.ts).
  if (area.type === 'yardBlock') {
    const problem = yardMachineProblem(item, area, w.structures, rules.yard);
    if (problem) return no(problem);
  }
  const v = w.vehicles.find((x) => x.id === u.id);
  if (!v && !u.parkAt && inside(area, u.pos)) {
    // Already there.
    u.post = copyPost(post);
    stopTrip(u);
    return { ok: true };
  }
  const goal = serviceNodes(w.roadGraph, area, rules.road.joinToleranceM).arrive;
  if (goal === null) {
    return no(
      post.at === 'yard'
        ? 'Belum ada jalan satu arah yang masuk ke container yard ini.'
        : `Belum ada jalan ke ${place} ini.`,
    );
  }
  const from = startNode(w, v ? v.pos : u.pos);
  if (from === null || !reachable(w.roadGraph, [from], 'forward')[goal]) {
    return no(`Tidak ada jalan dari tempat alat ini ke ${place} itu.`);
  }
  u.post = copyPost(post);
  if (u.state !== 'traveling') u.movedAt = w.gameTime;
  u.state = 'traveling';
  delete u.parkAt; // somewhere else now: by road again
  return { ok: true };
}

// ---- Each step ----

/** One step of the land units: start trips, follow the vehicles, park the ones that arrived. */
export function units(w: World): void {
  // The roads just changed: the vehicles system maps the vehicles onto the
  // new graph first (this step), so their goals mean something again.
  if (w.traffic.graph !== w.roadGraph) return;
  let vehicles: Map<number, Vehicle> | null = null;
  for (const u of w.units) {
    if (!isMoving(u) || !isLandUnit(u)) continue;
    vehicles ??= new Map(w.vehicles.map((v) => [v.id, v]));
    const before = u.pos;
    tripStep(w, u, vehicles.get(u.id));
    if (!isMoving(u)) continue;
    if (dist(before, u.pos) > 1e-6 || u.movedAt === undefined) u.movedAt = w.gameTime;
  }
}

/** One step of a unit's trip (see units). */
function tripStep(w: World, u: Unit, v: Vehicle | undefined): void {
  const dest = destination(w, u);
  if (!dest) {
    if (u.state === 'traveling') {
      // Its post is gone (or no road leads there now): it stops where it is.
      if (v) {
        u.pos = { ...v.pos };
        u.heading = v.heading;
        removeVehicle(w, v.id);
      }
      delete u.post;
      stopTrip(u);
    }
    return; // a unit from the dealer waits for a gate it can use
  }
  if (u.parkAt) {
    park(w, u, dest); // off the road, on its way to its spot
    return;
  }
  if (!v) {
    const start = startNode(w, u.pos);
    if (start === null) return;
    if (start === dest.node) {
      park(w, u, dest); // the road there is where it stands: straight to its spot
      return;
    }
    const nv = spawnVehicle(w, u.equipmentId, start, dest.node, {
      id: u.id,
      from: u.pos,
      heading: u.heading,
    });
    if (nv) {
      u.pos = { ...nv.pos };
      u.heading = nv.heading;
    }
    return;
  }
  u.pos = { ...v.pos };
  u.heading = v.heading;
  if (v.state === 'arrived' && v.goal === dest.node) {
    removeVehicle(w, v.id);
    park(w, u, dest);
    return;
  }
  if (v.goal !== dest.node) {
    setVehicleGoal(w, v, dest.node); // posted somewhere else on the way
  } else if ((v.state === 'noRoute' || v.state === 'idle') && w.gameTime % RETRY_S === 0) {
    setVehicleGoal(w, v, dest.node, true);
  }
}

/** Why a unit on its way to its post went nowhere for a while (UnitView.travelHeld). */
export type TravelHeld = 'noRoute' | 'traffic';

/**
 * A unit traveling to its post that has not moved for rules.json
 * traffic.stuckAfterS: no route to its post (from where it stands), or
 * held up in traffic. null when it moves, or is not traveling.
 */
export function travelHeld(w: World, u: Unit): TravelHeld | null {
  if (u.state !== 'traveling' || u.movedAt === undefined) return null;
  if (w.gameTime - u.movedAt < rules.traffic.stuckAfterS) return null;
  const v = w.vehicles.find((x) => x.id === u.id);
  return !v || v.state === 'noRoute' || v.state === 'idle' ? 'noRoute' : 'traffic';
}

/**
 * Land units standing still (not on the road) for Snapshot.movers:
 * [id, kind, x, z, heading, load] (load: see vehicleMovers).
 */
export function unitMovers(w: World, loads: ReadonlyMap<number, number>): Float32Array {
  const onRoad = new Set(w.vehicles.map((v) => v.id));
  const list = w.units.filter((u) => isLandUnit(u) && !onRoad.has(u.id));
  const out = new Float32Array(list.length * MOVER_STRIDE);
  list.forEach((u, i) => {
    const o = i * MOVER_STRIDE;
    out[o] = u.id;
    out[o + 1] = moverKindOf(u.equipmentId);
    out[o + 2] = u.pos.x;
    out[o + 3] = u.pos.z;
    out[o + 4] = u.heading;
    out[o + 5] = loads.get(u.id) ?? 0;
  });
  return out;
}
