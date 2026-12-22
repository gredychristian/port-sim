// System: tugboats and berths (GDD 3.4.3 to 3.4.7, docs/architecture.md
// section 8 point 11).
//
// Tugboats go by themselves (GDD 3.4.3): each step, the ships waiting at
// the anchorage, the one waiting longest first, are fetched as soon as a
// tugboat is free and a berth fits (fetchWaiting, dispatchTug). The quay
// is chosen at that moment: one long enough with a free stretch
// (shared/berth.ts) that ships can reach from the map edge (sim/sea.ts),
// the nearest to the ship when several are free. The ship keeps that
// stretch until it is let go, so two ships are never sent to the same
// place. A ship no tugboat can fetch yet says why (fetchHeld: no tugboat,
// all busy, no free quay, no HMC, wind), shown in the ship panel.
// A ship with containers (not a carrier) goes only to a quay with at least
// one HMC posted to it (GDD 3.4.5.1): it could never be worked elsewhere.
// Carriers bringing equipment go first (GDD 3.4.5.2): before the ships at
// the anchorage are fetched, each waiting carrier takes a free berth if it
// has one (berthCarrier), so the HMC a ship waits for can come off.
// A ship berthed at a quay with no HMC (an old save) while a carrier waits
// at the anchorage is towed back there (GDD 3.4.5.3, task kind return):
// pulled off the quay like an escort, its stretch freed, then towed to a
// free anchor spot and let go. It waits again; it no longer leaves at the
// 24 hour limit (systems/ships.ts), and the new wait adds to its SLA wait.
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
//    escort: the tugboat sails to it, pulls it off the quay (sideways,
//    out to sea), tows it over the sea to the tugboat base and lets it
//    go (departing); the ship sails out on its own (systems/ships.ts). As
//    it is pulled off the quay, its visit is recorded (KPI, sim/kpi.ts
//    closeVisit).
//
// The base is past the anchorage, toward the terminal (sim/sea.ts). Idle
// tugboats wait there side by side, each at its own place (by id). A
// bought tugboat sails in from the sea's entry on the map edge to its
// place (state delivering, sendTug); then it is idle (GDD 3.5.4.3).
// Carriers bringing equipment (cargo) berth on their own: no tugboat
// (berthCarrier, here, then systems/deliveries.ts sails them in).
// Every leg at sea follows the sea grid (sim/sea.ts seaRoute: never over
// land); only the last legs onto the quay and off it are straight. A
// towing tugboat keeps ahead of its ship along the ship's route.
// Weather (systems/weather.ts): in strong wind tugboats and the ships they
// tow sail slower; above the tow limit a tugboat that reached its ship
// waits beside it, and the tow starts once the wind drops (a tow already
// under way goes on, slowly). No tugboat sets off to fetch a ship while
// the wind is over the tow limit (fetchWaiting).
// No random numbers here.
import { MOVER_STRIDE, MoverKind, type CommandResult } from '../../shared/protocol';
import { berthPieces, berthStartM, quayFront } from '../../shared/berth';
import type {
  EquipmentData,
  EquipmentItem,
  Job,
  RulesData,
  Ship,
  ShipClass,
  TugTask,
  Unit,
  Vec2,
} from '../../shared/types';
import { knotsToMs } from '../../shared/units';
import equipmentJson from '../../data/equipment.json';
import rulesJson from '../../data/rules.json';
import { queueDischarge, shipsAtWork } from '../cargo';
import { closeVisit, startTally } from '../kpi';
import { hatchesBusy } from '../hatches';
import { newUnitName } from '../naming';
import { earnBerthFee } from './economy';
import { isDown, takesWork } from './maintenance';
import type { World } from '../world';
import {
  add,
  approachPoint,
  berthPoint,
  quayFrame,
  quayOf,
  quayTooNarrow,
  QUAY_LANES,
  type Quay,
} from '../quays';
import { berthReachable, seaOf, seaRoute, seaRouteOrStraight, tugBeamM } from '../sea';
import { freeAnchorSpot, routeOut, sail, shipClassOf } from './ships';
import { towsStopped, tugSpeedFactor } from './weather';
import { unitSpeedFactor } from '../upgrades';

const rules: RulesData = rulesJson;
const equipment = equipmentJson as EquipmentData;

/** The tugboat the dev tool gives for free (devAddTug). */
export const TUG_EQUIPMENT_ID = 'tug-asd-28';

const TUG_ITEMS: ReadonlyMap<string, EquipmentItem> = new Map(
  equipment.items.filter((i) => i.kind === 'tug').map((i) => [i.id, i]),
);

export { berthPoint, quayFrame, quayOf, type Quay };

const dist = (a: Vec2, b: Vec2) => Math.hypot(b.x - a.x, b.z - a.z);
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
 * The tugboat base (sim/sea.ts) and the direction idle tugboats line up
 * in. null = the map has no open water reachable from its edge.
 */
export function tugBase(w: World): { at: Vec2; side: Vec2 } | null {
  return seaOf(w)?.tugBase ?? null;
}

/** The place of a tugboat at its base: next to the base point, by its order among the tugboats. */
export function tugHome(w: World, tug: Unit): Vec2 {
  const base = tugBase(w);
  if (!base) return { ...tug.pos };
  const index = w.units.filter(isTug).findIndex((u) => u.id === tug.id);
  return add(base.at, base.side, Math.max(index, 0) * rules.tugs.baseSpacingM);
}

/**
 * A bought tugboat: it appears at the sea's entry (the map edge) and sails
 * over the sea to its place at the base (GDD 3.5.4.3).
 */
export function sendTug(w: World, equipmentId: string, boughtAt: number): Unit | string {
  if (!TUG_ITEMS.has(equipmentId)) return `Tugboat "${equipmentId}" tidak dikenal.`;
  const start = seaOf(w)?.entry;
  if (!start || !tugBase(w)) return NO_TUG_SEA;
  const tug: Unit = {
    id: w.nextId++,
    equipmentId,
    ...newUnitName(w, equipmentId),
    state: 'delivering',
    pos: { ...start },
    heading: 0,
    condition: 1,
    hoursUsed: 0,
    boughtAt,
    route: [],
  };
  w.units.push(tug);
  tug.route = seaRouteOrStraight(w, start, tugHome(w, tug), tugBeamM(equipmentId));
  const next = tug.route[0]!;
  tug.heading = headingOf({ x: next.x - start.x, z: next.z - start.z });
  return tug;
}

/** A new tugboat, idle at once at its place at the base (dev tool devAddTug). */
export function addTug(w: World, equipmentId = TUG_EQUIPMENT_ID): Unit | string {
  if (!TUG_ITEMS.has(equipmentId)) return `Tugboat "${equipmentId}" tidak dikenal.`;
  if (!tugBase(w)) return NO_TUG_SEA;
  const tug: Unit = {
    id: w.nextId++,
    equipmentId,
    ...newUnitName(w, equipmentId),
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

/** Why no tugboat can come: the map has no open water reachable from its edge. */
const NO_TUG_SEA = 'Peta ini belum punya laut terbuka untuk tugboat.';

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

/** True when at least one HMC is posted to the quay (GDD 3.4.5.1). */
export function quayHasHmc(w: World, quayId: number): boolean {
  return w.units.some((u) => u.kind === 'hmc' && u.post?.at === 'quay' && u.post.quayId === quayId);
}

/** Why a ship is not fetched: no quay that fits has an HMC posted (GDD 3.4.5.1). */
export const NO_HMC = 'Belum ada HMC yang ditugaskan di dermaga.';

/**
 * The berth for a ship (GDD 3.4.5): of the quays long enough, over water,
 * with a free stretch now that ships can reach from the map edge (sim/
 * sea.ts), the one nearest to the ship; ties go to the older quay. A ship
 * with containers (not a carrier) only at a quay with an HMC posted. Or
 * why there is none (shown to the player).
 */
export function chooseBerth(w: World, ship: Ship): BerthChoice | string {
  const cls = shipClassOf(ship.classId);
  if (!cls) return `Kelas kapal "${ship.classId}" tidak dikenal.`;
  const quays = w.structures.filter((s): s is Quay => s.type === 'quay');
  if (!w.map || quays.length === 0) return 'Belum ada dermaga. Bangun dermaga dulu di mode desain.';
  let best: (BerthChoice & { d: number }) | null = null;
  let fitsEmpty = false;
  let cutOff = false;
  let narrow = false;
  let noHmc = false;
  for (const quay of quays) {
    // An old quay narrower than the lanes need (GDD 4.3): widen it first.
    if (quayTooNarrow(quay)) {
      narrow = true;
      continue;
    }
    const front = quayFront(quay, w.map, rules.berth);
    const usable = berthPieces(front);
    const startOf = (taken: [number, number][]) =>
      berthStartM(usable, quay.lengthM, needM(cls), taken);
    const empty = startOf([]);
    if (empty === null) continue;
    if (!berthReachable(w, quay, empty + needM(cls) / 2, cls)) {
      cutOff = true;
      continue;
    }
    if (!ship.cargo && !quayHasHmc(w, quay.id)) {
      noHmc = true;
      continue;
    }
    fitsEmpty = true;
    const start = startOf(takenOn(w, quay.id, ship));
    if (start === null) continue;
    const atM = start + needM(cls) / 2;
    if (!berthReachable(w, quay, atM, cls)) continue;
    const d = dist(ship.pos, berthPoint(quay, w.map, atM, cls));
    if (!best || d < best.d) best = { quayId: quay.id, atM, d };
  }
  if (best) return { quayId: best.quayId, atM: best.atM };
  if (fitsEmpty) return 'Semua dermaga yang cocok sedang dipakai. Tunggu sampai ada yang kosong.';
  if (noHmc) return NO_HMC;
  if (cutOff) {
    return 'Dermaga yang cocok tidak bisa dicapai kapal dari laut lepas: jalur airnya tertutup daratan atau terlalu sempit.';
  }
  if (narrow) {
    return `Dermaga terlalu sempit untuk kapal baru: lebarkan sampai paling sedikit ${QUAY_LANES.minWidthM} m di mode desain.`;
  }
  const need = Math.ceil(needM(cls));
  return `Tidak ada dermaga yang cukup panjang untuk kapal ini (butuh sisi depan ${need} m yang menghadap air).`;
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

/** Why no tugboat is free now, or null when one is. */
function noFreeTug(w: World): string | null {
  if (w.units.some(isFreeTug)) return null;
  const tugs = w.units.filter(isTug);
  if (tugs.length === 0) return 'Belum punya tugboat. Beli tugboat di layar Alat.';
  if (tugs.every((u) => isDown(u) || !takesWork(u))) {
    return 'Semua tugboat sedang rusak atau diservis.';
  }
  return 'Semua tugboat sedang bekerja. Kapal dijemput begitu ada yang bebas.';
}

/**
 * dispatchTug: sends a free tugboat to a ship waiting at the anchorage
 * and keeps its berth (fetchWaiting calls it each step). The answer's id
 * is the tugboat; refused with the reason.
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
  if (!tug) return { ok: false, reason: noFreeTug(w) ?? 'Tidak ada tugboat bebas.' };
  const berth = chooseBerth(w, ship);
  if (typeof berth === 'string') return { ok: false, reason: berth };
  const cls = shipClassOf(ship.classId)!;
  const quay = quayOf(w, berth.quayId)!;
  ship.berthId = berth.quayId;
  ship.berthAtM = berth.atM;
  ship.route = towInRoute(w, quay, berth.atM, cls, ship.pos);
  assign(w, tug, ship, 'fetch', towPlace(ship, cls, tugLengthM(tug)));
  return { ok: true, id: tug.id };
}

/** Ships at the anchorage a tugboat should fetch: not a carrier, none on its way yet. */
function waitsForTug(ship: Ship): boolean {
  return ship.state === 'anchored' && ship.tugId === undefined && !ship.cargo;
}

/** Longest at anchor first; ties: the lower id. */
const byWait = (a: Ship, b: Ship) => (a.anchoredSince ?? 0) - (b.anchoredSince ?? 0) || a.id - b.id;

/**
 * A carrier waiting at anchor takes a free berth, if there is one, and
 * sails in under its own power (systems/deliveries.ts moves it from here).
 * True when it did.
 */
export function berthCarrier(w: World, ship: Ship): boolean {
  if (!ship.cargo || ship.state !== 'anchored' || !w.map) return false;
  const berth = chooseBerth(w, ship);
  if (typeof berth === 'string') return false;
  ship.berthId = berth.quayId;
  ship.berthAtM = berth.atM;
  ship.route = towInRoute(
    w,
    quayOf(w, berth.quayId)!,
    berth.atM,
    shipClassOf(ship.classId)!,
    ship.pos,
  );
  ship.state = 'towing'; // under its own power: moved by systems/deliveries.ts, not by a tugboat
  delete ship.anchoredSince;
  delete ship.anchorSpot; // the spot is free for the next ship
  return true;
}

/**
 * The ships waiting at the anchorage: first the carriers take a free berth
 * (GDD 3.4.5.2), then the other ships are fetched while a tugboat is free,
 * each the one waiting longest first (ties: the lower id). A ship no quay
 * fits now is passed over: the next may fit. Not while the wind stops tows.
 */
function fetchWaiting(w: World): void {
  if (towsStopped(w)) return;
  const carriers = w.ships.filter((s) => s.cargo && s.state === 'anchored');
  for (const ship of carriers.sort(byWait)) berthCarrier(w, ship);
  if (!w.units.some(isFreeTug)) return;
  const waiting = w.ships.filter(waitsForTug).sort(byWait);
  for (const ship of waiting) {
    if (!w.units.some(isFreeTug)) return;
    dispatchTug(w, ship.id);
  }
}

/**
 * Why a ship at the anchorage has not been fetched yet (the ship panel):
 * no tugboat, all busy, no quay free, or the wind. null = a tugboat is on
 * its way (and may go on), or one goes at the next step.
 */
export function fetchHeld(w: World, ship: Ship): string | null {
  if (ship.state !== 'anchored' || ship.cargo) return null;
  const wind = `Angin ${w.weather.windMs} m/s terlalu kencang untuk menarik kapal`;
  if (ship.tugId !== undefined) {
    return towsStopped(w) ? `${wind}: tugboat menunggu di samping kapal sampai angin reda.` : null;
  }
  const tug = noFreeTug(w);
  if (tug) return tug;
  const berth = chooseBerth(w, ship);
  if (typeof berth === 'string') return berth;
  if (towsStopped(w)) return `${wind}: tugboat berangkat setelah angin reda.`;
  return null;
}

/**
 * A ship berthed at a quay with no HMC (an old save: it can never be
 * worked there) while a carrier waits at the anchorage: a free tugboat
 * tows it back to the anchorage (GDD 3.4.5.3), so the carrier can berth
 * and the HMC come off. Not while a crane has taken work of the ship.
 */
function sendBack(w: World): void {
  if (!w.ships.some((s) => s.cargo && s.state === 'anchored')) return;
  for (const ship of w.ships) {
    if (ship.state !== 'berthed' || ship.tugId !== undefined || ship.cargo) continue;
    if (ship.berthId === undefined || quayHasHmc(w, ship.berthId)) continue;
    if (hatchesBusy(ship) || w.jobs.some((j) => j.shipId === ship.id && takenAtQuay(j))) continue;
    const tug = nearestFreeTug(w, ship.pos);
    const cls = shipClassOf(ship.classId);
    if (!tug || !cls) continue;
    assign(w, tug, ship, 'return', pullPlace(w, ship, cls, tugLengthM(tug)));
  }
}

/** A job of a ship that a crane or a terminal truck has taken at the quay. */
function takenAtQuay(j: Job): boolean {
  return j.craneId !== undefined || (j.kind === 'discharge' && j.truckId !== undefined);
}

/** The discharges of a ship towed back to the anchorage leave the queue: queued again when it berths. */
function dropDischarges(w: World, ship: Ship): void {
  w.jobs = w.jobs.filter(
    (j) => !(j.kind === 'discharge' && j.stage === 'quay' && j.shipId === ship.id),
  );
}

function assign(w: World, tug: Unit, ship: Ship, kind: TugTask['kind'], meetAt: Vec2): void {
  ship.tugId = tug.id;
  tug.tugTask = { kind, shipId: ship.id };
  tug.state = 'working';
  tug.route = seaRouteOrStraight(w, tug.pos, meetAt, tugBeamM(tug.equipmentId));
}

/**
 * Route of a ship towed to its berth B: over the sea to a point in front
 * of the quay, one ship length to the side (on the side nearer the ship),
 * then straight along the quay to the approach point A (approachOffsetM
 * out from B), then sideways onto B. It lies at the quay facing along it.
 * When neither side point can be reached, it comes straight to A.
 */
export function towInRoute(w: World, quay: Quay, atM: number, cls: ShipClass, from: Vec2): Vec2[] {
  const map = w.map!;
  const f = quayFrame(quay, map);
  const b = berthPoint(quay, map, atM, cls);
  const a = approachPoint(quay, map, atM, cls);
  const p1 = add(a, f.along, cls.lengthM);
  const p2 = add(a, f.along, -cls.lengthM);
  const sides = dist(from, p1) <= dist(from, p2) ? [p1, p2] : [p2, p1];
  for (const p of sides) {
    const lead = seaRoute(w, from, p, cls.beamM);
    if (lead) return [...lead, a, b];
  }
  return [...seaRouteOrStraight(w, from, a, cls.beamM), b];
}

/** Direction a ship at anchor will be towed off in: to the first point of its route. */
function towInDir(ship: Ship): Vec2 {
  const next = ship.route[0];
  const d = next ? dist(ship.pos, next) : 0;
  return next && d > 0
    ? { x: (next.x - ship.pos.x) / d, z: (next.z - ship.pos.z) / d }
    : dirOf(ship.heading);
}

/**
 * The point distM ahead of the ship along its route, and the direction
 * there. Past the route's end, straight on along its last leg (or the
 * ship's heading).
 */
function aheadOnRoute(ship: Ship, distM: number): { at: Vec2; dir: Vec2 } {
  let at = ship.pos;
  let dir = dirOf(ship.heading);
  let left = distM;
  for (const p of ship.route) {
    const d = dist(at, p);
    if (d > 1e-9) dir = { x: (p.x - at.x) / d, z: (p.z - at.z) / d };
    if (d >= left) return { at: add(at, dir, left), dir };
    left -= d;
    at = p;
  }
  return { at: add(at, dir, left), dir };
}

/**
 * Where a towing tugboat is: ahead of the ship's bow along its route, with
 * towGapM of water between, so it stays on the ship's water at the bends.
 */
function towPlace(ship: Ship, cls: ShipClass, tugLenM: number): Vec2 {
  return aheadOnRoute(ship, cls.lengthM / 2 + rules.tugs.towGapM + tugLenM / 2).at;
}

/** Where a tugboat waits to pull a berthed ship off: on its seaward side. */
function pullPlace(w: World, ship: Ship, cls: ShipClass, tugLenM: number): Vec2 {
  const quay = quayOf(w, ship.berthId);
  if (!quay || !w.map) return towPlace(ship, cls, tugLenM);
  const { out } = quayFrame(quay, w.map);
  return add(ship.pos, out, cls.beamM / 2 + rules.tugs.towGapM + tugLenM / 2);
}

/** Goes back over the sea to its place at the base, with nothing to do. */
function goHome(w: World, tug: Unit): void {
  delete tug.tugTask;
  tug.state = 'traveling';
  tug.route = seaRouteOrStraight(w, tug.pos, tugHome(w, tug), tugBeamM(tug.equipmentId));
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
    assign(w, tug, ship, 'escort', pullPlace(w, ship, cls, tugLengthM(tug)));
  }
  // Then the ships waiting at the anchorage (GDD 3.4.3).
  fetchWaiting(w);
  // A ship at a quay with no HMC makes way for a carrier still waiting (GDD 3.4.5.3).
  sendBack(w);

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
    if (ship.route.length === 0 && task.kind === 'escort' && !task.pulledOff) {
      // Off the quay: now over the sea to the base.
      task.pulledOff = true;
      const base = tugBase(w);
      ship.route = base ? seaRouteOrStraight(w, ship.pos, base.at, cls.beamM) : [];
    } else if (ship.route.length === 0 && task.kind === 'return' && !task.pulledOff) {
      // Off the quay: its stretch is free now; over the sea to a free anchor spot.
      task.pulledOff = true;
      delete ship.berthId;
      delete ship.berthAtM;
      const spot = freeAnchorSpot(w);
      if (spot) ship.anchorSpot = spot;
      ship.route = spot ? seaRouteOrStraight(w, ship.pos, spot, cls.beamM) : [];
    }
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
  return task.kind === 'fetch' ? ship.route.length === 1 : !task.pulledOff;
}

function startTow(w: World, tug: Unit, ship: Ship, task: TugTask): void {
  if (task.kind === 'fetch') {
    ship.state = 'towing';
    // The wait at the anchorage counts toward the SLA (GDD 3.4.6, Task 21). A ship
    // towed back to the anchorage (sendBack) adds its new wait to the first.
    ship.waitedS = (ship.waitedS ?? 0) + w.gameTime - (ship.anchoredSince ?? w.gameTime);
    delete ship.anchoredSince;
    delete ship.anchorSpot; // the spot is free for the next ship
    ship.heading = headingOf(towInDir(ship));
  } else {
    // First pulled straight off the quay, out to sea; then towed to the base.
    const quay = quayOf(w, ship.berthId);
    const out = quay && w.map ? quayFrame(quay, w.map).out : dirOf(ship.heading);
    const off = add(ship.pos, out, rules.ships.approachOffsetM);
    if (task.kind === 'escort') {
      closeVisit(w, ship);
      earnBerthFee(w, ship);
      ship.state = 'departing';
    } else {
      // Back to the anchorage: no visit, no fee. Its discharges wait until it berths again.
      ship.state = 'towing';
      dropDischarges(w, ship);
      delete ship.tally;
    }
    delete ship.berthedSince;
    delete task.pulledOff;
    ship.route = [off];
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
  const ahead = aheadOnRoute(ship, cls.lengthM / 2 + rules.tugs.towGapM + len / 2);
  tug.pos = ahead.at;
  tug.heading = headingOf(ahead.dir);
}

function finishTow(w: World, tug: Unit, ship: Ship, task: TugTask): void {
  delete ship.tugId;
  if (task.kind === 'fetch') {
    ship.state = 'berthed';
    ship.berthedSince = w.gameTime;
    w.events.push({ type: 'shipBerthed', shipId: ship.id });
    startTally(ship, w.gameTime);
    queueDischarge(w, ship);
  } else if (task.kind === 'return') {
    // Let go at its anchor spot: it waits to be fetched again.
    ship.state = 'anchored';
    ship.anchoredSince = w.gameTime;
    ship.route = [];
  } else {
    // Let go at the base: it sails out to the map edge on its own.
    delete ship.berthId;
    delete ship.berthAtM;
    ship.route = routeOut(w, ship);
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
