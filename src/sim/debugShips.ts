// Dev tools (docs/architecture.md section 14, Tasks 16 and 21): free
// tugboats at once at the base, without waiting for a delivery, and a
// contract offer at once whose ship comes soon (ships come only from
// contracts, systems/contracts.ts). Only in dev mode (devAddTug and
// devOfferContract are refused in a production build).
import type { RulesData } from '../shared/types';
import { SECONDS_PER_HOUR } from '../shared/time';
import rulesJson from '../data/rules.json';
import { makeOffer } from './systems/contracts';
import { seaHeld } from './systems/deliveries';
import { addTug, isTug } from './systems/tugs';
import type { World } from './world';

const rules: RulesData = rulesJson;

/** Most free tugboats from the dev tool. */
export const MAX_DEBUG_TUGS = 10;

/**
 * devOfferContract: an offer now, whatever the number of open offers,
 * its ship arriving rules.json contracts.devArriveAfterH from now.
 * Returns the offer's id, or why not.
 */
export function addDebugOffer(w: World): number | string {
  const held = seaHeld(w);
  if (held) return held;
  return makeOffer(w, rules.contracts.devArriveAfterH * SECONDS_PER_HOUR).id;
}

/**
 * devAddTug: a free tugboat, idle at the base (Task 16: for now the first
 * tugboats come free through the dev tool; buying is Task 17). Returns its
 * id, or why not.
 */
export function addDebugTug(w: World): number | string {
  if (w.units.filter(isTug).length >= MAX_DEBUG_TUGS) {
    return `Paling banyak ${MAX_DEBUG_TUGS} tugboat gratis.`;
  }
  const tug = addTug(w);
  return typeof tug === 'string' ? tug : tug.id;
}
