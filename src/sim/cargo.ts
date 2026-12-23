// Import containers on board a ship (GDD 3.3 and 3.7, Task 18), and
// export containers booked on it (Task 19).
//
// A ship coming in brings import containers: as many TEU as its contract
// says (systems/contracts.ts). The sizes follow rules.json containerMix: teuShare40ft of the TEU in
// 40 ft containers, the rest in 20 ft.
//
// On board they stand in the ship's slots (ships.json stowage,
// shared/shipStowage.ts): 40 ft bays from the bow, each with a hold under
// its hatch cover and deck stacks on top of it (Task 34). A part deckShare
// of the TEU goes on deck, the rest in the hold. Each stack (bay, row, hold
// or deck) holds one size, and each zone fills tier by tier spread along
// the ship, so no container floats. The sizes, weights, and codes are
// random through w.rng, so the same seed gives the same ship.
//
// Owners (GDD 3.3.7): a ship carries other lines' containers too. Most are
// its own line's (a part drawn per ship from rules.json cargoOwners), the
// rest belong to 1 to otherLinesMax other lines, spread at random among
// all of them. A container's line (its color) and its code prefix follow
// its owner; its contract stays the ship's.
//
// Export containers (Task 19): a ship is booked with about teu TEU of them
// (its contract's exportTeu, booked when the contract is accepted, before
// the ship exists), sizes, weights, and codes picked the same way. Each
// waits at its shipper (loc outside) with a receive job: its truck comes in
// through the gate at a random time in a window before the ship comes
// (systems/gate.ts). Once in the yard, a load job takes it on board.
//
// Stowage plan for loading (simple and automatic, GDD 3.7.2): a container
// goes on the lowest stack on board that takes its size (one size per
// stack, as above; containers on their way there count), so none floats
// and the ship fills tier by tier. Which stacks may take one now follows
// the hatch covers (sim/hatches.ts): the hold of a bay only with its cover
// off (or about to come off), its deck only with the cover on.
//
// Also here: moving containers (the change goes to the main thread), and
// the discharge jobs of a ship that just berthed.
import { bay40Of, hasStowage, isDeckTier, stowAll, tierRange, zoneOf } from '../shared/shipStowage';
import type {
  Container,
  ContainerFlow,
  ContainerLoc,
  ContainerSize,
  NumberRange,
  RulesData,
  Ship,
  ShipStack,
  ShippingLinesData,
} from '../shared/types';
import linesJson from '../data/shipping-lines.json';
import rulesJson from '../data/rules.json';
import { containerCode } from './containerCode';
import { bayLoads, deckOpen, hatchesBusy, holdOpen, type BayLoads } from './hatches';
import { shipClassOf } from './systems/ships';
import type { World } from './world';

const rules: RulesData = rulesJson;
const lines: ShippingLinesData = linesJson;

/** Moves a container (in the sim) and tells the main thread. */
export function moveContainer(w: World, c: Container, loc: ContainerLoc): void {
  c.loc = loc;
  w.containers.relocated(c); // the yard stack index (sim/containerStore.ts)
  w.containerChanges.push({ type: 'move', id: c.id, loc: { ...loc } });
}

/** A container has left the terminal: it is removed from the game. */
export function removeContainer(w: World, c: Container): void {
  w.containers.delete(c.id);
  w.containerChanges.push({ type: 'remove', id: c.id });
}

/**
 * A ship has berthed: each import container on board becomes a discharge
 * job in the job queue (systems/jobs.ts), in id order.
 */
export function queueDischarge(w: World, ship: Ship): void {
  const queued = new Set(w.jobs.map((j) => j.containerId));
  for (const c of w.containers.values()) {
    if (c.loc.at !== 'ship' || c.loc.shipId !== ship.id || queued.has(c.id)) continue;
    w.jobs.push({
      id: w.nextId++,
      kind: 'discharge',
      containerId: c.id,
      stage: 'quay',
      shipId: ship.id,
    });
  }
}

/**
 * Ships with containers still to come off (on board, or in a crane's
 * hands), or export containers still to go on board (at their shipper, on
 * their way in, in the yard, or on their way to the ship), or with a hatch
 * cover not closed yet (sim/hatches.ts). A ship leaves only when it has
 * none of these (systems/tugs.ts).
 */
export function shipsAtWork(w: World): Set<number> {
  const out = new Set<number>();
  for (const s of w.ships) if (hatchesBusy(s)) out.add(s.id);
  for (const j of w.jobs) {
    if (j.shipId === undefined) continue;
    const busy =
      (j.kind === 'discharge' && j.stage === 'quay') ||
      j.kind === 'load' ||
      (j.kind === 'receive' && j.stage !== 'out'); // out: the empty truck drives off
    if (busy) out.add(j.shipId);
  }
  return out;
}

/** A random number in a range, rounded to tenths. */
function inRange(w: World, r: NumberRange): number {
  return Math.round((r.min + w.rng.next() * (r.max - r.min)) * 10) / 10;
}

/**
 * Container sizes for about teu TEU (random through w.rng): a 40 ft
 * container is 2 TEU, so with a TEU share s in 40 ft, a container is
 * 40 ft with chance s / (2 - s).
 */
function pickSizes(w: World, teu: number): ContainerSize[] {
  const share = rules.containerMix.teuShare40ft;
  const p40 = share / (2 - share);
  const sizes: ContainerSize[] = [];
  let left = teu;
  while (left > 0) {
    const size: ContainerSize = left >= 2 && w.rng.next() < p40 ? 40 : 20;
    sizes.push(size);
    left -= size / 20;
  }
  return sizes;
}

/**
 * The owner (shipping line id) of each of count containers on a ship of
 * line lineId, random through w.rng (GDD 3.3.7). round(count x own share)
 * are the ship's line's, the share drawn in rules.json cargoOwners
 * ownShareMin..ownShareMax; the rest go to 1 to otherLinesMax other lines
 * (each picked one gets at least one), at random places in the list. Small
 * loads may have no other line at all, so the ship's line is always the
 * biggest owner.
 */
export function pickOwners(w: World, lineId: string, count: number): string[] {
  const r = rules.cargoOwners;
  const owners: string[] = new Array<string>(count).fill(lineId);
  const share = r.ownShareMin + w.rng.next() * (r.ownShareMax - r.ownShareMin);
  const others = count - Math.round(count * share);
  const pool = lines.lines.map((l) => l.id).filter((id) => id !== lineId);
  const most = Math.min(r.otherLinesMax, pool.length, others);
  if (most <= 0) return owners;
  // Which other lines: a partial shuffle of the pool.
  const n = w.rng.int(1, most + 1);
  for (let i = 0; i < n; i++) {
    const j = w.rng.int(i, pool.length);
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  // Which containers: a partial shuffle of the places.
  const places = owners.map((_, i) => i);
  for (let i = 0; i < others; i++) {
    const j = w.rng.int(i, count);
    [places[i], places[j]] = [places[j]!, places[i]!];
    // The first n places get one line each, so every picked line has one.
    owners[places[i]!] = pool[i < n ? i : w.rng.int(0, n)]!;
  }
  return owners;
}

/**
 * A new container of line lineId, booked on a ship (code, high cube, and
 * weight random through w.rng). Its code prefix is its line's. Only a
 * 40 ft container may be high cube (GDD 3.1): a 20 ft one is always
 * standard height. It joins w.containers and is sent to the main thread as
 * added.
 */
function newContainer(
  w: World,
  ship: BookedShip,
  lineId: string,
  size: ContainerSize,
  flow: ContainerFlow,
  loc: ContainerLoc,
): Container {
  const owner = lines.lines.find((l) => l.id === lineId)?.kodePrefix ?? 'XXX';
  const c: Container = {
    id: w.nextId++,
    code: containerCode(`${owner}U`, w.rng.int(0, 1_000_000)),
    size,
    highCube: size === 40 && w.rng.next() < rules.imports.highCubeShare,
    weightT: inRange(w, size === 40 ? rules.imports.weight40T : rules.imports.weight20T),
    flow,
    lineId,
    contractId: ship.contractId,
    loc,
  };
  w.containers.set(c.id, c);
  w.containerChanges.push({ type: 'add', container: { ...c, loc: { ...c.loc } } });
  return c;
}

/**
 * Puts about teu TEU of import containers on board a ship (as many as fit
 * in its grid), and returns them. They join w.containers and are sent to
 * the main thread as added.
 */
export function loadImports(w: World, ship: Ship, teu: number): Container[] {
  const cls = shipClassOf(ship.classId);
  if (!cls || !hasStowage(cls.stowage)) return [];
  const sizes = pickSizes(w, teu);
  const places = stowAll(cls.stowage, sizes);
  const fits = places.filter((p) => p !== null).length;
  const owners = pickOwners(w, ship.lineId, fits); // only those on board count
  const out: Container[] = [];
  sizes.forEach((size, i) => {
    const place = places[i];
    if (!place) return; // the ship is full
    out.push(
      newContainer(w, ship, owners[out.length]!, size, 'import', {
        at: 'ship',
        shipId: ship.id,
        bay: place.bay,
        row: place.row,
        tier: place.tier,
      }),
    );
  });
  return out;
}

/** What booking containers needs of a ship: it may not have come yet (its id is kept by its contract). */
export type BookedShip = Pick<Ship, 'id' | 'lineId' | 'contractId'>;

/**
 * Books about teu TEU of export containers on a ship, and returns them.
 * They wait at their shippers (loc outside); each gets a receive job whose
 * truck sets off at a random game time in [fromS, untilS] (systems/gate.ts).
 */
export function bookExports(
  w: World,
  ship: BookedShip,
  teu: number,
  fromS: number,
  untilS: number,
): Container[] {
  const sizes = pickSizes(w, teu);
  const owners = pickOwners(w, ship.lineId, sizes.length);
  const out: Container[] = [];
  for (const [i, size] of sizes.entries()) {
    const c = newContainer(w, ship, owners[i]!, size, 'export', { at: 'outside' });
    w.jobs.push({
      id: w.nextId++,
      kind: 'receive',
      containerId: c.id,
      stage: 'waiting',
      shipId: ship.id,
      startAt: Math.round(fromS + w.rng.next() * (untilS - fromS)),
    });
    out.push(c);
  }
  return out;
}

// ---- Stowage plan for loading ----

/** One place on board where a container of a size may go now, and the height of its column. */
export interface StowSpot extends ShipStack {
  height: number; // containers in that column now, those on their way included
  /** A hold place whose cover is still on: the cover has to come off first. */
  opens: boolean;
}

/**
 * Where on board a container of this size may go now: on each stack (bay,
 * row, hold or deck) that holds this size or nothing, the lower of its
 * columns (a 40 ft container: the stack's first bay), if below the zone's
 * top tier. Containers on board and those on their way (load jobs with
 * toShip) count. The hatch covers decide which stacks may take one now
 * (sim/hatches.ts): a hold with its cover on the quay, or with its cover
 * on but nothing on or planned for its deck (opens); a deck with its cover
 * on and nothing to come out of or planned for its hold. A cover a crane
 * is moving takes nothing new on either side, except a hold being opened.
 */
export function stowSpots(w: World, ship: Ship, size: ContainerSize, loads?: BayLoads): StowSpot[] {
  const cls = shipClassOf(ship.classId);
  if (!cls || !hasStowage(cls.stowage)) return [];
  const st = cls.stowage;
  const bl = loads ?? bayLoads(w, ship, cls);
  // Per stack ("deck:bay40:row"): its size, and the height of each of its two columns.
  const sizes = new Map<string, ContainerSize>();
  const heights = new Map<string, [number, number]>();
  const add = (bay: number, row: number, deck: boolean, s: ContainerSize) => {
    const k = `${deck ? 1 : 0}:${bay40Of(bay)}:${row}`;
    sizes.set(k, s);
    const h = heights.get(k) ?? [0, 0];
    h[bay % 2 === 0 ? 0 : 1] += 1;
    heights.set(k, h);
  };
  for (const c of w.containers.values()) {
    if (c.loc.at === 'ship' && c.loc.shipId === ship.id) {
      add(c.loc.bay, c.loc.row, isDeckTier(st, c.loc.tier), c.size);
    }
  }
  for (const j of w.jobs) {
    if (j.kind !== 'load' || j.shipId !== ship.id || !j.toShip) continue;
    const c = w.containers.get(j.containerId);
    if (c && c.loc.at !== 'ship') add(j.toShip.bay, j.toShip.row, j.toShip.deck, c.size);
  }
  const hatches = ship.hatches ?? [];
  const out: StowSpot[] = [];
  for (const deck of [false, true]) {
    const zone = zoneOf(st, deck);
    for (let p = 0; p < st.bays40; p++) {
      const h = hatches[p];
      let opens = false;
      if (deck) {
        if (!deckOpen(h) || bl.holdImports[p]! > 0 || bl.toHold[p]! > 0) continue;
      } else if (!holdOpen(h)) {
        // A cover still on its hold: open it only with nothing on or planned for its deck.
        const opening = h?.state === 'closed' || (h?.state === 'lifted' && !h.pos);
        if (!h || !opening || bl.deck[p]! > 0 || bl.toDeck[p]! > 0) continue;
        opens = h.state === 'closed' && h.craneId === undefined;
      }
      for (let row = 0; row < zone.rows; row++) {
        const k = `${deck ? 1 : 0}:${p}:${row}`;
        const s = sizes.get(k);
        if (s !== undefined && s !== size) continue;
        const [h0, h1] = heights.get(k) ?? [0, 0];
        const half = size === 40 || h0 <= h1 ? 0 : 1;
        const height = half === 0 ? h0 : h1;
        if (height < zone.tiers) out.push({ bay: p * 2 + half, row, deck, height, opens });
      }
    }
  }
  return out;
}

/** The tier a container goes to on top of its stack on board now (in the hold or on deck). */
export function topTierOf(w: World, ship: Ship, to: ShipStack): number {
  const cls = shipClassOf(ship.classId);
  const first = cls ? tierRange(cls.stowage, to.deck).first : 1;
  let tier = first;
  for (const o of w.containers.values()) {
    if (o.loc.at !== 'ship' || o.loc.shipId !== ship.id) continue;
    if (o.loc.bay !== to.bay || o.loc.row !== to.row) continue;
    if (cls && isDeckTier(cls.stowage, o.loc.tier) !== to.deck) continue;
    tier = Math.max(tier, o.loc.tier + 1);
  }
  return tier;
}
