// Container slots on board a ship (GDD 3.1.4 and 7.1.6, ships.json stowage).
//
// A ship's cargo space is a row of 40 ft bays from the bow. Each bay has a
// hold below its hatch cover and a deck on top of the cover. A stack (one
// row of one bay, in the hold or on deck) holds one container size: one
// 40 ft column, or two 20 ft columns (the forward and the aft half).
//
// In a container's loc (shared/types.ts ContainerLoc):
// - bay is in 20 ft bays from the bow: bay 2p + 0 is the forward half of
//   40 ft bay p, bay 2p + 1 the aft half; a 40 ft container has bay 2p.
// - tier 1 .. hold.tiers is in the hold, the tiers above it on deck (tier
//   hold.tiers + 1 stands on the hatch cover). A deck stack never stands
//   on a hold stack: the hatch cover is between them.
// - row counts across the hold (hold.rows) or across the deck (deck.rows),
//   row 0 on the -z side of the model.
//
// Positions here are in the ship's model space: x = along the ship (+x
// toward the bow, 0 = the middle of its length), z = across (0 = the
// center line), y = up from the keel. Heights need the model's sizes
// (ShipModelSpec), so a class without a model has no heights.
// No Three.js, no DOM: the sim and the render both use this.
import {
  CONTAINER_HEIGHT_M,
  CONTAINER_LENGTH_M,
  CONTAINER_WIDTH_M,
  HIGH_CUBE_HEIGHT_M,
} from './geometry';
import type { ContainerSize, ShipClass, ShipStowage, StowZone } from './types';

/** Length of one 40 ft bay plus the gap to the next, meters. */
export function bayPitchM(s: ShipStowage): number {
  return CONTAINER_LENGTH_M[40] + s.bayGapM;
}

/** Width of one row plus the gap to the next, meters. */
export function rowPitchM(s: ShipStowage): number {
  return CONTAINER_WIDTH_M + s.rowGapM;
}

/** TEU of all the slots of a ship: every stack full of 40 ft (or 20 ft) containers. */
export function stowageTeu(s: ShipStowage): number {
  return s.bays40 * (s.hold.rows * s.hold.tiers + s.deck.rows * s.deck.tiers) * 2;
}

/** True when the class has slots at all (the carrier has none). */
export function hasStowage(s: ShipStowage): boolean {
  return s.bays40 > 0 && s.hold.rows + s.deck.rows > 0;
}

/** True for a tier on deck (on the hatch cover); false in the hold. */
export function isDeckTier(s: ShipStowage, tier: number): boolean {
  return tier > s.hold.tiers;
}

/** The zone of a part of the bay: the hold or the deck. */
export function zoneOf(s: ShipStowage, deck: boolean): StowZone {
  return deck ? s.deck : s.hold;
}

/** The first and last tier of the hold or the deck. */
export function tierRange(s: ShipStowage, deck: boolean): { first: number; last: number } {
  return deck
    ? { first: s.hold.tiers + 1, last: s.hold.tiers + s.deck.tiers }
    : { first: 1, last: s.hold.tiers };
}

/** The 40 ft bay (its hatch) of a 20 ft bay number. */
export function bay40Of(bay: number): number {
  return Math.floor(bay / 2);
}

/** Middle of 40 ft bay p along the ship (model x). */
export function bay40X(cls: ShipClass, p: number): number {
  const s = cls.stowage;
  return cls.lengthM / 2 - s.firstBayFromBowM - (p + 0.5) * bayPitchM(s);
}

/** Middle of a container of this size at 20 ft bay `bay`, along the ship (model x). */
export function slotX(cls: ShipClass, bay: number, size: ContainerSize): number {
  const c = bay40X(cls, bay40Of(bay));
  if (size === 40) return c;
  const off = CONTAINER_LENGTH_M[40] / 2 - CONTAINER_LENGTH_M[20] / 2;
  return bay % 2 === 0 ? c + off : c - off; // the forward half first
}

/** Middle of row `row` of a zone with `rows` rows, across the ship (model z). */
export function rowZ(s: ShipStowage, rows: number, row: number): number {
  return (row - (rows - 1) / 2) * rowPitchM(s);
}

/** Middle of a slot on the ground plan (model x and z). */
export function slotXZ(
  cls: ShipClass,
  bay: number,
  row: number,
  tier: number,
  size: ContainerSize,
): { x: number; z: number } {
  const s = cls.stowage;
  const deck = isDeckTier(s, tier);
  return { x: slotX(cls, bay, size), z: rowZ(s, zoneOf(s, deck).rows, row) };
}

/** True when bay, row, and tier are a slot of the ship for this size. */
export function isShipSlot(
  s: ShipStowage,
  bay: number,
  row: number,
  tier: number,
  size: ContainerSize,
): boolean {
  if (![bay, row, tier].every(Number.isInteger)) return false;
  if (bay < 0 || bay >= s.bays40 * 2 || (size === 40 && bay % 2 !== 0)) return false;
  if (tier < 1 || tier > s.hold.tiers + s.deck.tiers) return false;
  const rows = zoneOf(s, isDeckTier(s, tier)).rows;
  return row >= 0 && row < rows;
}

/** Size of a hatch opening (and the hold under it), meters: along and across the ship. */
export function hatchOpeningM(s: ShipStowage): { lengthM: number; widthM: number } {
  return {
    lengthM: CONTAINER_LENGTH_M[40] + 2 * s.hatchMarginM,
    widthM: s.hold.rows * rowPitchM(s) - s.rowGapM + 2 * s.hatchMarginM,
  };
}

/** Room left between the covers of two neighbouring bays, meters. */
const COVER_SEAM_M = 0.05;

/**
 * Size of a hatch cover, meters: it rests on the coaming around the
 * opening, and is as wide as the deck stacks it carries. Along the ship it
 * overhangs the opening by the hatch margin, but never so far that it
 * touches the cover of the next bay.
 */
export function hatchCoverM(s: ShipStowage): { lengthM: number; widthM: number } {
  const open = hatchOpeningM(s);
  const deckW = s.deck.rows * rowPitchM(s) - s.rowGapM;
  const lengthM = Math.min(open.lengthM + 2 * s.hatchMarginM, bayPitchM(s) - COVER_SEAM_M);
  return { lengthM, widthM: Math.max(open.widthM, deckW) };
}

/** Height of the top of a closed hatch cover above the keel (model y), or null without a model. */
export function hatchTopY(cls: ShipClass): number | null {
  const m = cls.model;
  return m ? m.depthM + m.hatchCoamingM + m.hatchCoverM : null;
}

/**
 * Height of a ship's highest point above its keel: a full deck stack of
 * high cubes, the deckhouse with its mast, the funnel, or the fore mast.
 * Without a model: three drafts (a rough stand-in).
 */
export function shipTopM(cls: ShipClass): number {
  const m = cls.model;
  if (!m) return cls.draftM * 3;
  return Math.max(
    m.depthM + m.hatchCoamingM + m.hatchCoverM + cls.stowage.deck.tiers * HIGH_CUBE_HEIGHT_M,
    m.depthM + m.house.decks * m.house.deckHeightM + m.mast.heightM,
    m.depthM + m.funnel.heightM,
    m.depthM + m.forecastleHeightM + m.foreMast.heightM,
  );
}

/** Height of the bottom of tier 1 in the hold, or of the first deck tier (model y). */
export function stowBaseY(cls: ShipClass, deck: boolean): number | null {
  const m = cls.model;
  if (!m) return null;
  return deck ? m.depthM + m.hatchCoamingM + m.hatchCoverM : m.doubleBottomM;
}

/** Bottom of a tier with standard containers under it (model y), or null without a model. */
export function tierY(cls: ShipClass, tier: number): number | null {
  const s = cls.stowage;
  const deck = isDeckTier(s, tier);
  const base = stowBaseY(cls, deck);
  if (base === null) return null;
  return base + (tier - tierRange(s, deck).first) * CONTAINER_HEIGHT_M;
}

// ---- Stowing a list of containers (imports on a new ship, old saves) ----

/** One stack while stowing: its size (0 = empty yet) and the height of each of its two columns. */
interface GridStack {
  p: number; // 40 ft bay
  row: number;
  size: 0 | ContainerSize;
  heights: [number, number]; // the forward column (a 40 ft stack uses it), the aft one
}

/** A place found by StowGrid. */
export interface StowPlace {
  bay: number;
  row: number;
  tier: number;
  deck: boolean;
}

/**
 * The stacks of a ship while containers are stowed one by one, tier by
 * tier: each goes on the lowest stack of its zone that takes its size (one
 * size per stack), the stacks nearest the bow and row 0 first on a tie, so
 * the load spreads along the whole ship.
 */
export class StowGrid {
  private zones: Record<'hold' | 'deck', GridStack[]>;

  constructor(private readonly s: ShipStowage) {
    const make = (z: StowZone): GridStack[] =>
      Array.from({ length: s.bays40 * z.rows }, (_, i) => ({
        p: i % s.bays40,
        row: Math.floor(i / s.bays40),
        size: 0,
        heights: [0, 0],
      }));
    this.zones = { hold: make(s.hold), deck: make(s.deck) };
  }

  /** Counts a container already standing at bay, row, tier (in any order of tiers). */
  mark(bay: number, row: number, tier: number, size: ContainerSize): void {
    const deck = isDeckTier(this.s, tier);
    const stack = this.stackAt(deck, bay40Of(bay), row);
    if (!stack) return;
    stack.size = size;
    const half: 0 | 1 = size === 40 || bay % 2 === 0 ? 0 : 1;
    const h = tier - tierRange(this.s, deck).first + 1;
    stack.heights[half] = Math.max(stack.heights[half], h);
  }

  /** Puts a container in the zone asked for (or the other one when it is full); null = the ship is full. */
  place(size: ContainerSize, deck: boolean): StowPlace | null {
    return this.placeIn(size, deck) ?? this.placeIn(size, !deck);
  }

  private stackAt(deck: boolean, p: number, row: number): GridStack | undefined {
    return this.zones[deck ? 'deck' : 'hold'][row * this.s.bays40 + p];
  }

  private placeIn(size: ContainerSize, deck: boolean): StowPlace | null {
    const tiers = zoneOf(this.s, deck).tiers;
    let best: { stack: GridStack; half: 0 | 1; h: number } | null = null;
    for (const stack of this.zones[deck ? 'deck' : 'hold']) {
      if (stack.size !== 0 && stack.size !== size) continue;
      const half = size === 40 || stack.heights[0] <= stack.heights[1] ? 0 : 1;
      const h = stack.heights[half];
      // A 40 ft container needs both columns at the same height (both empty: one size per stack).
      if (h < tiers && (!best || h < best.h)) best = { stack, half, h };
    }
    if (!best) return null;
    const { stack, half, h } = best;
    stack.size = size;
    stack.heights[half] = h + 1;
    return {
      bay: stack.p * 2 + half,
      row: stack.row,
      tier: tierRange(this.s, deck).first + h,
      deck,
    };
  }
}

/**
 * Stows containers (sizes in order) in a ship: a part deckShare of the TEU
 * on deck, the rest in the hold, each zone tier by tier (StowGrid). Places
 * in the same order; null for one that did not fit.
 */
export function stowAll(s: ShipStowage, sizes: readonly ContainerSize[]): (StowPlace | null)[] {
  const grid = new StowGrid(s);
  let total = 0;
  let onDeck = 0;
  return sizes.map((size) => {
    const teu = size / 20;
    const deck = onDeck < s.deckShare * (total + teu);
    const place = grid.place(size, deck);
    if (place) {
      total += teu;
      if (place.deck) onDeck += teu;
    }
    return place;
  });
}
