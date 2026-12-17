// System: single-call contracts (GDD 5.3, docs/architecture.md section 8,
// Task 21). In the MVP one contract = one ship call.
//
// - Offers. A shipping line (shipping-lines.json) offers one ship call:
//   when the ship comes, the TEU to discharge and to load, the stevedoring
//   tariff, the SLA, and the penalties. The next offer comes
//   rules.json contracts.offerGapH after the last one: rare at reputation 0,
//   often at 100, made a little longer or shorter at random. No new offer
//   while maxOpenOffers wait for an answer, nor on a map without a shipping
//   lane. An offer not answered by expiresAt is gone, without penalty.
// - Accept. The offer becomes a contract. The ship's id is kept at once,
//   so its export containers are booked on it now: their trucks come in
//   through the gate in a window before the ship (cargo.ts bookExports).
// - The ship. At arriveAt it appears at the map edge with its import
//   containers and sails to the anchorage (systems/ships.ts), where it
//   waits until the player sends a tugboat. It leaves for another port
//   after rules.json ships.maxAnchorWaitH.
// - Close. When the tugboat pulls the ship off the quay (the visit is
//   recorded, sim/kpi.ts), the contract is checked against its SLA: each
//   limit (wait at the anchorage, berth time) passed costs
//   latePenaltyPerHour per started hour (outcome late, or met). A ship
//   that left tired of waiting costs missPenalty (outcome missed). The
//   record goes to contracts.history: the SLA data the reputation reads
//   (Task 23: the records with closedAt = now were closed in this step).
//   A delay from the weather counts like any other; the record keeps how
//   much of the time the weather held the ship (weatherS, Task 24).
//
// Money: the containers of a contract pay its own stevedoring tariff
// (economy.ts earnStevedoring); storage and berth fee are the usual
// tariffs; penalties go to the ledger as 'penalty'. The tariffs and
// penalties come from prices.json contracts, the rest from rules.json
// contracts. Random numbers only through w.rng.
import type { CommandResult, ContractsView } from '../../shared/protocol';
import { SECONDS_PER_HOUR } from '../../shared/time';
import type {
  Contract,
  ContractOffer,
  ContractOutcome,
  ContractSla,
  ContractTerms,
  NumberRange,
  RulesData,
  Ship,
  ShippingLinesData,
  ShipsData,
  ShipVisit,
} from '../../shared/types';
import linesJson from '../../data/shipping-lines.json';
import rulesJson from '../../data/rules.json';
import shipsJson from '../../data/ships.json';
import { bookExports, loadImports } from '../cargo';
import { PRICES } from '../prices';
import type { World } from '../world';
import { seaHeld } from './deliveries';
import { post } from './economy';
import { MAX_SHIPS, spawnShip } from './ships';

const rules: RulesData = rulesJson;
const lines: ShippingLinesData = linesJson;
const shipsData: ShipsData = shipsJson;

const R = rules.contracts;
const P = PRICES.contracts;

/** Most closed contracts kept: the oldest are dropped (the save stays small). */
export const MAX_HISTORY = 100;

/** Closed contracts on the contract screen, newest first. */
export const HISTORY_SHOWN = 10;

const hours = (h: number) => Math.round(h * SECONDS_PER_HOUR);

/** A whole number in a range, both ends included. */
const wholeIn = (w: World, r: NumberRange) => w.rng.int(r.min, r.max + 1);

/** Rounds rupiah to whole thousands: tariffs read better. */
const thousands = (rp: number) => Math.round(rp / 1000) * 1000;

/**
 * Game seconds between two offers at this reputation (0..100), before the
 * random part: offerGapH.max at 0, offerGapH.min at 100, in a straight line.
 */
export function offerGapS(reputation: number): number {
  const r = Math.min(1, Math.max(0, reputation / 100));
  const { min, max } = R.offerGapH;
  return hours(max + (min - max) * r);
}

/** The SLA of a ship call: the wait it may have, and a berth time that grows with its TEU. */
export function slaFor(importTeu: number, exportTeu: number, maxWaitH: number): ContractSla {
  const berthH = Math.ceil(R.slaBerthBaseH + R.slaBerthPerTeuH * (importTeu + exportTeu));
  return { maxWaitS: hours(maxWaitH), maxBerthS: hours(berthH) };
}

/** The penalty of a served ship call: per started hour over each SLA limit. */
export function latePenalty(
  terms: Pick<ContractTerms, 'sla' | 'latePenaltyPerHour'>,
  waitedS: number,
  berthS: number,
): { waitOverS: number; berthOverS: number; penalty: number } {
  const waitOverS = Math.max(0, waitedS - terms.sla.maxWaitS);
  const berthOverS = Math.max(0, berthS - terms.sla.maxBerthS);
  const late = Math.ceil(waitOverS / SECONDS_PER_HOUR) + Math.ceil(berthOverS / SECONDS_PER_HOUR);
  return { waitOverS, berthOverS, penalty: late * terms.latePenaltyPerHour };
}

/** A ship name no ship, offer, or contract of the game has yet; with a number when all are taken. */
function freeName(w: World): string {
  const used = new Set([
    ...w.ships.map((s) => s.name),
    ...w.contracts.offers.map((o) => o.shipName),
    ...w.contracts.active.map((c) => c.shipName),
  ]);
  const free = shipsData.names.filter((n) => !used.has(n));
  if (free.length > 0) return free[w.rng.int(0, free.length)]!;
  const base = shipsData.names[w.rng.int(0, shipsData.names.length)]!;
  let n = 2;
  while (used.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

/**
 * A new offer of a random shipping line, its ship arriving arriveAfterS
 * from now (default: random in rules.json contracts.arriveAfterH, whole hours).
 */
export function makeOffer(w: World, arriveAfterS?: number): ContractOffer {
  const line = lines.lines[w.rng.int(0, lines.lines.length)]!;
  const importTeu = wholeIn(w, line.importTeu);
  const exportTeu = wholeIn(w, line.exportTeu);
  const arriveAt = w.gameTime + (arriveAfterS ?? hours(wholeIn(w, R.arriveAfterH)));
  const { min, max } = P.rateFactor;
  const factor = min + w.rng.next() * (max - min);
  const base = PRICES.tariffs.stevedoringPerBox;
  const offer: ContractOffer = {
    lineId: line.id,
    classId: R.shipClassId,
    shipName: freeName(w),
    arriveAt,
    importTeu,
    exportTeu,
    stevedoringPerBox: { 20: thousands(base[20] * factor), 40: thousands(base[40] * factor) },
    sla: slaFor(importTeu, exportTeu, wholeIn(w, R.slaWaitH)),
    latePenaltyPerHour: P.latePenaltyPerHour,
    missPenalty: (importTeu + exportTeu) * P.missPenaltyPerTeu,
    id: w.nextId++,
    offeredAt: w.gameTime,
    expiresAt: Math.min(w.gameTime + hours(R.offerValidH), arriveAt),
  };
  w.contracts.offers.push(offer);
  w.events.push({ type: 'contractOffer', offerId: offer.id });
  return offer;
}

/** The terms of an offer or a contract, without the rest. */
function termsOf(t: ContractTerms): ContractTerms {
  return {
    lineId: t.lineId,
    classId: t.classId,
    shipName: t.shipName,
    arriveAt: t.arriveAt,
    importTeu: t.importTeu,
    exportTeu: t.exportTeu,
    stevedoringPerBox: { ...t.stevedoringPerBox },
    sla: { ...t.sla },
    latePenaltyPerHour: t.latePenaltyPerHour,
    missPenalty: t.missPenalty,
  };
}

/**
 * acceptContract: the offer becomes a contract. Its ship's id is kept now,
 * and its export containers are booked on it: their trucks come in
 * rules.json contracts.exportsBeforeH before the ship (never before now).
 * The answer's id is the contract (the offer's id).
 */
export function acceptContract(w: World, offerId: number): CommandResult {
  const offer = w.contracts.offers.find((o) => o.id === offerId);
  if (!offer) return { ok: false, reason: 'Tawaran ini sudah tidak berlaku.' };
  w.contracts.offers = w.contracts.offers.filter((o) => o !== offer);
  const contract: Contract = {
    ...termsOf(offer),
    id: offer.id,
    acceptedAt: w.gameTime,
    shipId: w.nextId++,
    arrived: false,
  };
  w.contracts.active.push(contract);
  const until = Math.max(w.gameTime, contract.arriveAt - hours(R.exportsBeforeH.min));
  const from = Math.min(
    until,
    Math.max(w.gameTime, contract.arriveAt - hours(R.exportsBeforeH.max)),
  );
  bookExports(
    w,
    { id: contract.shipId, lineId: contract.lineId, contractId: contract.id },
    contract.exportTeu,
    from,
    until,
  );
  return { ok: true, id: contract.id };
}

/** rejectContract: the offer is gone, without penalty. */
export function rejectContract(w: World, offerId: number): CommandResult {
  const before = w.contracts.offers.length;
  w.contracts.offers = w.contracts.offers.filter((o) => o.id !== offerId);
  if (w.contracts.offers.length === before) {
    return { ok: false, reason: 'Tawaran ini sudah tidak berlaku.' };
  }
  return { ok: true };
}

/** The contract's ship comes in at the map edge, with its import containers. false = not yet (no room). */
function bringShip(w: World, c: Contract): boolean {
  if (w.ships.length >= MAX_SHIPS) return false;
  const ship = spawnShip(w, {
    id: c.shipId,
    classId: c.classId,
    lineId: c.lineId,
    name: c.shipName,
    contractId: c.id,
  });
  if (typeof ship === 'string') return false;
  loadImports(w, ship, c.importTeu);
  return true;
}

/** Closes a contract: the SLA check, the penalty, and its record. */
function close(w: World, c: Contract, ship: Ship | undefined): void {
  const missed = !ship || ship.leftAngry === true;
  let waitedS = ship?.waitedS ?? 0;
  let berthS = 0;
  if (ship && !missed) {
    // The visit was recorded this step, when the tugboat pulled it off.
    let visit: ShipVisit | undefined;
    for (let i = w.visits.length - 1; i >= 0 && !visit; i--) {
      if (w.visits[i]!.shipId === ship.id) visit = w.visits[i];
    }
    waitedS = visit?.waitedS ?? waitedS;
    berthS = visit?.berthS ?? 0;
  }
  const { waitOverS, berthOverS, penalty: late } = latePenalty(c, waitedS, berthS);
  const penalty = missed ? c.missPenalty : late;
  const outcome: ContractOutcome = missed ? 'missed' : penalty > 0 ? 'late' : 'met';
  post(w, 'penalty', -penalty);
  w.contracts.history.push({
    id: c.id,
    lineId: c.lineId,
    shipName: c.shipName,
    shipId: c.shipId,
    outcome,
    waitedS,
    berthS,
    waitOverS,
    berthOverS,
    weatherS: ship?.weatherS ?? 0, // held by the weather: counted all the same (systems/weather.ts)
    penalty,
    closedAt: w.gameTime,
  });
  const h = w.contracts.history;
  if (h.length > MAX_HISTORY) h.splice(0, h.length - MAX_HISTORY);
}

/** One step: offers come and expire, contract ships come in, served or missed contracts close. */
export function contracts(w: World): void {
  const k = w.contracts;
  if (k.offers.some((o) => o.expiresAt <= w.gameTime)) {
    k.offers = k.offers.filter((o) => o.expiresAt > w.gameTime);
  }
  if (w.gameTime >= k.nextOfferAt) {
    if (k.offers.length < R.maxOpenOffers && seaHeld(w) === null) makeOffer(w);
    const jitter = 1 + (w.rng.next() * 2 - 1) * R.offerGapJitter;
    k.nextOfferAt =
      w.gameTime + Math.max(SECONDS_PER_HOUR, Math.round(offerGapS(w.reputation) * jitter));
  }

  let closed: Contract[] | null = null;
  for (const c of k.active) {
    if (!c.arrived) {
      if (w.gameTime >= c.arriveAt && bringShip(w, c)) c.arrived = true;
      continue;
    }
    const ship = w.ships.find((s) => s.id === c.shipId);
    // Done: pulled off the quay (departing), or gone tired of waiting.
    if (ship && ship.state !== 'departing') continue;
    close(w, c, ship);
    (closed ??= []).push(c);
  }
  if (closed) {
    const gone = closed;
    k.active = k.active.filter((c) => !gone.includes(c));
  }
}

/** The contracts for the contract screen. */
export function contractsView(w: World): ContractsView {
  return {
    offers: w.contracts.offers.map((o) => ({ ...o, ...termsOf(o) })),
    active: w.contracts.active.map((c) => ({ ...c, ...termsOf(c) })),
    history: w.contracts.history
      .slice(-HISTORY_SHOWN)
      .reverse()
      .map((r) => ({ ...r })),
  };
}
