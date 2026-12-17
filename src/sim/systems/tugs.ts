// System: tugboats and berths (GDD 3.4.4 to 3.4.7, docs/architecture.md
// section 8 point 11).
//
// The player sends a tugboat to a ship waiting at the anchorage
// (dispatchTug). The quay is chosen at that moment: one long and deep
// enough with a free stretch (shared/berth.ts), the nearest to the ship
// when several are free. The ship keeps that stretch until it is let go,
// so two ships are never sent to the same place. No idle tugboat, or no
// free quay: the command is refused with the reason.
//
// One tugboat works for one ship at a time:
// 1. fetch: it sails to the ship; then it tows the ship (state towing)
//    out in front of the quay, and pushes it sideways against the quay.
//    The ship is berthed; the tugboat goes back to its base.
//    Its import containers join the job queue (sim/cargo.ts queueDischarge),
//    and its KPI tally starts (sim/kpi.ts).
// 2. Once its containers are off (none left on board or in a crane's
//    hands, systems/jobs.ts) and its export containers are on board (Task
//    19), the ship asks for an idle tugboat by itself.
//    escort: the tugboat sails to it, pulls it off the quay, tows it to
//    the end of the shipping lane and lets it go (departing); the ship
//    sails out on its own (systems/ships.ts). As it is pulled off the
//    quay, its visit is recorded (KPI, sim/kpi.ts closeVisit).
//
// The base is the last point of the shipping lane outside the anchorage.
// Idle tugboats wait there side by side, each at its own place (by id).
// A bought tugboat sails in from the map edge along the lane to its place
// (state delivering, sendTug); then it is idle (GDD 3.5.4.3).
// Carriers bringing equipment (cargo) berth on their own: no tugboat.
// Ships and tugboats sail straight from point to point (no land check).
// Weather (systems/weather.ts): in strong wind tugboats and the ships they
// tow sail slower; above the tow limit a tugboat that reached its ship
// waits beside it, and the tow starts once the wind drops (a tow already
// under way goes on, slowly). A tugboat may still be sent in a storm.
// No random numbers here.
import { MOVER_STRIDE, MoverKind, type CommandResult } from '../../shared/protocol';
import { berthPieces, berthStartM, quayFront } from '../../shared/berth';
import type {
  EquipmentData,
  EquipmentItem,
  MapPreset,
  QuayShape,
  RulesData,
  Ship,
  ShipClass,
  Structure,
  TugTask,
  Unit,
  Vec2,
} from '../../shared/types';
import { knotsToMs } from '../../shared/units';
import equipmentJson from '../../data/equipment.json';
import rulesJson from '../../data/rules.json';
import { queueDischarge, shipsAtWork } from '../cargo';
import { closeVisit, startTally } from '../kpi';
import { earnBerthFee } from './economy';
import { isDown, takesWork } from './maintenance';
import type { World } from '../world';
import { laneOutside, sail, shipClassOf } from './ships';
import { towsStopped, tugSpeedFactor } from './weather';
import { unitSpeedFactor } from '../upgrades';

const rules: RulesData = rulesJson;
const equipment = equipmentJson as EquipmentData;

/** The tugboat the dev tool gives for free (devAddTug). */
export const TUG_EQUIPMENT_ID = 'tug-asd-28';

const TUG_ITEMS: ReadonlyMap<string, EquipmentItem> = new Map(
  equipment.items.filter((i) => i.kind === 'tug').map((i) => [i.id, i]),
);

export type Quay = Structure & QuayShape;

const dist = (a: Vec2, b: Vec2) => Math.hypot(b.x - a.x, b.z - a.z);
const add = (p: Vec2, d: Vec2, k: number): Vec2 => ({ x: p.x + d.x * k, z: p.z + d.z * k });
/** Heading of a direction: radians, 0 = east, counter-clockwise seen from above. */
const headingOf = (d: Vec2) => Math.atan2(-d.z, d.x);
const dirOf = (heading: number): Vec2 => ({ x: Math.cos(heading), z: -Math.sin(heading) });

export function isTug(u: Unit): boolean {
  return TUG_ITEMS.has(u.equipmentId);
}

/**
 * A tugboat with no ship to work for (waiting at its base, or on its way
 * there), and not waiting for its service.
 */
export function isFreeTug(u: Unit): boolean {
  return isTug(u) && !u.tugTask && (u.state === 'idle' || u.state === 'traveling') && takesWork(u);
}

function tugLengthM(u: Unit): number {
  return TUG_ITEMS.get(u.equipmentId)?.footprint.lengthM ?? 0;
}

/** Sailing speed, m/s (equipment.json specs.speedKn, x its upgrade, sim/upgrades.ts). */
function tugSpeedMs(u: Unit): number {
  return knotsToMs(TUG_ITEMS.get(u.equipmentId)?.specs.speedKn ?? 0) * unitSpeedFactor(u);
}

/**
 * The tugboat base: the last shipping lane point outside the anchorage,
 * and the direction idle tugboats line up in (across the lane). null =
 * the map has no shipping lane.
 */
export function tugBase(map: MapPreset): { at: Vec2; side: Vec2 } | null {
  const lane = laneOutside(map);
  const at = lane[lane.length - 1];
  if (!at) return null;
  const prev = lane[lane.length - 2];
  const d = prev ? dist(prev, at) : 0;
  const along = prev && d > 0 ? { x: (at.x - prev.x) / d, z: (at.z - prev.z) / d } : { x: 0, z: 1 };
  return { at, side: { x: -along.z, z: along.x } };
}

/** The place of a tugboat at its base: next to the base point, by its order among the tugboats. */
export function tugHome(w: World, tug: Unit): Vec2 {
  const base = w.map ? tugBase(w.map) : null;
  if (!base) return { ...tug.pos };
  const index = w.units.filter(isTug).findIndex((u) => u.id === tug.id);
  return add(base.at, base.side, Math.max(index, 0) * rules.tugs.baseSpacingM);
}

/**
 * A bought tugboat: it appears at the start of the shipping lane (the map
 * edge) and sails along it to its place at the base (GDD 3.5.4.3).
 */
export function sendTug(w: World, equipmentId: string, boughtAt: number): Unit | string {
  if (!TUG_ITEMS.has(equipmentId)) return `Tugboat "${equipmentId}" tidak dikenal.`;
  if (!w.map || !tugBase(w.map)) return 'Peta ini belum punya jalur kapal.';
  const lane = laneOutside(w.map);
  const start = lane[0]!;
  const tug: Unit = {
    id: w.nextId++,
    equipmentId,
    state: 'delivering',
    pos: { ...start },
    heading: 0,
    condition: 1,
    hoursUsed: 0,
    boughtAt,
    route: [],
  };
  w.units.push(tug);
  tug.route = [...lane.slice(1), tugHome(w, tug)];
  const next = tug.route[0]!;
  tug.heading = headingOf({ x: next.x - start.x, z: next.z - start.z });
  return tug;
}

/** A new tugboat, idle at once at its place at the base (dev tool devAddTug). */
export function addTug(w: World, equipmentId = TUG_EQUIPMENT_ID): Unit | string {
  if (!TUG_ITEMS.has(equipmentId)) return `Tugboat "${equipmentId}" tidak dikenal.`;
  if (!w.map || !tugBase(w.map)) return 'Peta ini belum punya jalur kapal.';
  const tug: Unit = {
    id: w.nextId++,
    equipmentId,
    state: 'idle',
    pos: { x: 0, z: 0 },
    heading: 0,
    condition: 1,
    hoursUsed: 0,
    boughtAt: w.gameTime,
    route: [],
  };
  w.units.push(tug);
  tug.pos = tugHome(w, tug);
  return tug;
}

// ---- Berths ----

/** Quay stretch a ship of this class needs: its length plus the safety length. */
function needM(cls: ShipClass): number {
  return cls.lengthM + rules.berth.safetyLengthM;
}

/** The front edge of a quay as a frame: start point, along the edge, and out to sea. */
export function quayFrame(quay: Quay, map: MapPreset): { start: Vec2; along: Vec2; out: Vec2 } {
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
export function berthPoint(quay: Quay, map: MapPreset, atM: number, cls: ShipClass): Vec2 {
  const f = quayFrame(quay, map);
  return add(add(f.start, f.along, atM), f.out, cls.beamM / 2 + rules.ships.berthGapM);
}

export function quayOf(w: World, id: number | undefined): Quay | undefined {
  const s = w.structures.find((x) => x.id === id);
  return s?.type === 'quay' ? s : undefined;
}

/** Stretches of a quay's front kept by ships (berthed, or on their way in or out). */
function takenOn(w: World, quayId: number, except: Ship): [number, number][] {
  const taken: [number, number][] = [];
  for (const s of w.ships) {
    if (s === except || s.berthId !== quayId || s.berthAtM === undefined) continue;
    const cls = shipClassOf(s.classId);
    if (!cls) continue;
    taken.push([s.berthAtM - needM(cls) / 2, s.berthAtM + needM(cls) / 2]);
  }
  return taken;
}

export interface BerthChoice {
  quayId: number;
  atM: number; // the ship's middle, meters along the quay front
}

/**
 * The berth for a ship (GDD 3.4.5): of the quays long enough, over water
 * (and deep enough with berth.checkDepth), with a free stretch now, the one nearest to the ship; ties go to the older
 * quay. Or why there is none (shown to the player).
 */
export function chooseBerth(w: World, ship: Ship): BerthChoice | string {
  const cls = shipClassOf(ship.classId);
  if (!cls) return `Kelas kapal "${ship.classId}" tidak dikenal.`;
  const quays = w.structures.filter((s): s is Quay => s.type === 'quay');
  if (!w.map || quays.length === 0) return 'Belum ada dermaga. Bangun dermaga dulu di mode desain.';
  let best: (BerthChoice & { d: number }) | null = null;
  let fitsEmpty = false;
  for (const quay of quays) {
    const front = quayFront(quay, w.map, rules.berth);
    const usable = berthPieces(front, cls, rules.berth);
    const startOf = (taken: [number, number][]) =>
      berthStartM(usable, quay.lengthM, needM(cls), taken);
    if (startOf([]) === null) continue;
    fitsEmpty = true;
    const start = startOf(takenOn(w, quay.id, ship));
    if (start === null) continue;
    const atM = start + needM(cls) / 2;
    const d = dist(ship.pos, berthPoint(quay, w.map, atM, cls));
    if (!best || d < best.d) best = { quayId: quay.id, atM, d };
  }
  if (best) return { quayId: best.quayId, atM: best.atM };
  if (fitsEmpty) return 'Semua dermaga yang cocok sedang dipakai. Tunggu sampai ada yang kosong.';
  const need = Math.ceil(needM(cls));
  return rules.berth.checkDepth
    ? `Tidak ada dermaga yang cukup panjang dan dalam untuk kapal ini (butuh sisi depan ${need} m dengan kedalaman ${cls.draftM + rules.berth.depthMarginM} m).`
    : `Tidak ada dermaga yang cukup panjang untuk kapal ini (butuh sisi depan ${need} m yang menghadap air).`;
}

// ---- Sending tugboats ----

/** The free tugboat nearest to p; ties go to the lower id. */
function nearestFreeTug(w: World, p: Vec2): Unit | undefined {
  let best: Unit | undefined;
  for (const u of w.units) {
    if (!isFreeTug(u)) continue;
    if (!best || dist(u.pos, p) < dist(best.pos, p)) best = u;
  }
  return best;
}

/**
 * dispatchTug: sends a free tugboat to a ship waiting at the anchorage
 * and keeps its berth. The answer's id is the tugboat.
 */
export function dispatchTug(w: World, shipId: number): CommandResult {
  const ship = w.ships.find((s) => s.id === shipId);
  if (!ship) return { ok: false, reason: 'Kapal tidak ditemukan.' };
  if (ship.state === 'approaching')
    return { ok: false, reason: 'Kapal belum sampai di anchorage.' };
  if (ship.state !== 'anchored') {
    return { ok: false, reason: 'Kapal ini tidak sedang menunggu di anchorage.' };
  }
  if (ship.tugId !== undefined) {
    return { ok: false, reason: 'Tugboat sudah dalam perjalanan ke kapal ini.' };
  }
  if (ship.cargo) {
    return { ok: false, reason: 'Kapal angkut alat sandar sendiri, tanpa tugboat.' };
  }
  const tug = nearestFreeTug(w, ship.pos);
  if (!tug) {
    const tugs = w.units.filter(isTug);
    const reason =
      tugs.length === 0
        ? 'Belum punya tugboat.'
        : tugs.every((u) => isDown(u) || !takesWork(u))
          ? 'Semua tugboat sedang rusak atau diservis.'
          : 'Semua tugboat sedang bekerja. Tunggu sampai ada yang kembali.';
    return { ok: false, reason };
  }
  const berth = chooseBerth(w, ship);
  if (typeof berth === 'string') return { ok: false, reason: berth };
  const cls = shipClassOf(ship.classId)!;
  const quay = quayOf(w, berth.quayId)!;
  ship.berthId = berth.quayId;
  ship.berthAtM = berth.atM;
  ship.route = towInRoute(w.map!, quay, berth.atM, cls, ship.pos);
  assign(tug, ship, 'fetch', towPlace(ship, cls, tugLengthM(tug), towInDir(ship)));
  return { ok: true, id: tug.id };
}

function assign(tug: Unit, ship: Ship, kind: TugTask['kind'], meetAt: Vec2): void {
  ship.tugId = tug.id;
  tug.tugTask = { kind, shipId: ship.id };
  tug.state = 'working';
  tug.route = [meetAt];
}

/**
 * Route of a ship towed to its berth B: to a point in front of the quay,
 * one ship length to the side (on the side nearer the ship), then
 * straight along the quay to the point approachOffsetM out from B, then
 * sideways onto B. It lies at the quay facing along it.
 */
export function towInRoute(
  map: MapPreset,
  quay: Quay,
  atM: number,
  cls: ShipClass,
  from: Vec2,
): Vec2[] {
  const f = quayFrame(quay, map);
  const b = berthPoint(quay, map, atM, cls);
  const a = add(b, f.out, rules.ships.approachOffsetM);
  const p1 = add(a, f.along, cls.lengthM);
  const p2 = add(a, f.along, -cls.lengthM);
  return [dist(from, p1) <= dist(from, p2) ? p1 : p2, a, b];
}

/** Direction a ship at anchor will be towed off in: to the first point of its route. */
function towInDir(ship: Ship): Vec2 {
  const next = ship.route[0];
  const d = next ? dist(ship.pos, next) : 0;
  return next && d > 0
    ? { x: (next.x - ship.pos.x) / d, z: (next.z - ship.pos.z) / d }
    : dirOf(ship.heading);
}

/** Where a towing tugboat is: in front of the ship's bow along dir, with towGapM of water between. */
function towPlace(ship: Ship, cls: ShipClass, tugLenM: number, dir: Vec2): Vec2 {
  return add(ship.pos, dir, cls.lengthM / 2 + rules.tugs.towGapM + tugLenM / 2);
}

/** Where a tugboat waits to pull a berthed ship off: on its seaward side. */
function pullPlace(w: World, ship: Ship, cls: ShipClass, tugLenM: number): Vec2 {
  const quay = quayOf(w, ship.berthId);
  if (!quay || !w.map) return towPlace(ship, cls, tugLenM, dirOf(ship.heading));
  const { out } = quayFrame(quay, w.map);
  return add(ship.pos, out, cls.beamM / 2 + rules.tugs.towGapM + tugLenM / 2);
}

/** Goes back to its place at the base, with nothing to do. */
function goHome(w: World, tug: Unit): void {
  delete tug.tugTask;
  tug.state = 'traveling';
  tug.route = [tugHome(w, tug)];
}

// ---- Each step ----

/** One step of the tugboat system. Runs after the ship system (stepWorld). */
export function tugs(w: World, dt: number): void {
  // A ship done at the quay asks for a free tugboat, in id order (not a
  // carrier: it leaves on its own, systems/deliveries.ts).
  let atWork: Set<number> | null = null;
  for (const ship of w.ships) {
    if (ship.state !== 'berthed' || ship.tugId !== undefined || ship.cargo) continue;
    atWork ??= shipsAtWork(w);
    if (atWork.has(ship.id)) continue;
    const tug = nearestFreeTug(w, ship.pos);
    const cls = shipClassOf(ship.classId);
    if (!tug || !cls) continue;
    assign(tug, ship, 'escort', pullPlace(w, ship, cls, tugLengthM(tug)));
  }

  const slow = tugSpeedFactor(w);
  for (const tug of w.units) {
    if (!isTug(tug)) continue;
    const task = tug.tugTask;
    if (!task) {
      sail(tug, tugSpeedMs(tug) * slow * dt);
      if ((tug.route ?? []).length > 0) continue;
      if (tug.state === 'traveling') tug.state = 'idle';
      if (tug.state === 'delivering') {
        // A bought tugboat reached its place at the base.
        tug.state = 'idle';
        w.events.push({ type: 'equipmentDelivered', unitId: tug.id });
      }
      continue;
    }
    const ship = w.ships.find((s) => s.id === task.shipId);
    const cls = ship && shipClassOf(ship.classId);
    if (!ship || !cls) {
      goHome(w, tug);
      continue;
    }
    const waiting = task.kind === 'fetch' ? ship.state === 'anchored' : ship.state === 'berthed';
    if (waiting) {
      sail(tug, tugSpeedMs(tug) * slow * dt);
      if ((tug.route ?? []).length === 0 && !towsStopped(w)) startTow(w, tug, ship, task);
      continue;
    }
    sailLeg(ship, knotsToMs(cls.approachSpeedKn) * slow * dt, sideways(ship, task));
    placeTug(w, tug, ship, cls, task);
    if (ship.route.length === 0) finishTow(w, tug, ship, task);
  }
}

/**
 * A towed ship sails at most to the next point of its route in one step:
 * the next leg may be sideways (or not), so it must not start in the
 * middle of a step with the wrong heading. The few centimeters lost are
 * sailed in the next step.
 */
export function sailLeg(ship: Ship, distM: number, keepHeading: boolean): void {
  const leg = { pos: ship.pos, heading: ship.heading, route: ship.route.slice(0, 1) };
  sail(leg, distM, keepHeading);
  ship.pos = leg.pos;
  ship.heading = leg.heading;
  if (leg.route.length === 0) ship.route.shift();
}

/** The leg where the tugboat pushes the ship onto the quay, or pulls it off: sideways. */
function sideways(ship: Ship, task: TugTask): boolean {
  return task.kind === 'fetch' ? ship.route.length === 1 : ship.route.length === 2;
}

function startTow(w: World, tug: Unit, ship: Ship, task: TugTask): void {
  if (task.kind === 'fetch') {
    ship.state = 'towing';
    // The wait at the anchorage counts toward the SLA (GDD 3.4.6, Task 21).
    ship.waitedS = w.gameTime - (ship.anchoredSince ?? w.gameTime);
    delete ship.anchoredSince;
    delete ship.anchorSpot; // the spot is free for the next ship
    ship.heading = headingOf(towInDir(ship));
  } else {
    const quay = quayOf(w, ship.berthId);
    const base = w.map ? tugBase(w.map) : null;
    const out = quay && w.map ? quayFrame(quay, w.map).out : dirOf(ship.heading);
    const off = add(ship.pos, out, rules.ships.approachOffsetM);
    closeVisit(w, ship);
    earnBerthFee(w, ship);
    ship.state = 'departing';
    delete ship.berthedSince;
    ship.route = base ? [off, base.at] : [off];
  }
  placeTug(w, tug, ship, shipClassOf(ship.classId)!, task);
}

function placeTug(w: World, tug: Unit, ship: Ship, cls: ShipClass, task: TugTask): void {
  const len = tugLengthM(tug);
  const quay = quayOf(w, ship.berthId);
  if (sideways(ship, task) && quay && w.map) {
    const { out } = quayFrame(quay, w.map);
    if (task.kind === 'fetch') {
      // Pushing against the seaward side, bow to the ship.
      tug.pos = add(ship.pos, out, cls.beamM / 2 + len / 2);
      tug.heading = headingOf({ x: -out.x, z: -out.z });
    } else {
      // Pulling the ship off, out to sea.
      tug.pos = pullPlace(w, ship, cls, len);
      tug.heading = headingOf(out);
    }
    return;
  }
  tug.pos = towPlace(ship, cls, len, dirOf(ship.heading));
  tug.heading = ship.heading;
}

function finishTow(w: World, tug: Unit, ship: Ship, task: TugTask): void {
  delete ship.tugId;
  if (task.kind === 'fetch') {
    ship.state = 'berthed';
    ship.berthedSince = w.gameTime;
    w.events.push({ type: 'shipBerthed', shipId: ship.id });
    startTally(ship);
    queueDischarge(w, ship);
  } else {
    // Let go at the end of the lane: it sails out on its own.
    delete ship.berthId;
    delete ship.berthAtM;
    ship.route = w.map ? laneOutside(w.map).reverse() : [];
  }
  goHome(w, tug);
}

/** The tugboats for Snapshot.movers: MOVER_STRIDE numbers each (extra = 1 while working). */
export function tugMovers(w: World): Float32Array {
  const list = w.units.filter(isTug);
  const out = new Float32Array(list.length * MOVER_STRIDE);
  list.forEach((u, i) => {
    const o = i * MOVER_STRIDE;
    out[o] = u.id;
    out[o + 1] = MoverKind.tug;
    out[o + 2] = u.pos.x;
    out[o + 3] = u.pos.z;
    out[o + 4] = u.heading;
    out[o + 5] = u.tugTask ? 1 : 0;
  });
  return out;
}
