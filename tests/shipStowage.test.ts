import { describe, expect, it } from 'vitest';
import shipsJson from '../src/data/ships.json';
import { CONTAINER_HEIGHT_M, CONTAINER_LENGTH_M, CONTAINER_WIDTH_M } from '../src/shared/geometry';
import {
  hatchCoverM,
  hatchOpeningM,
  isShipSlot,
  slotXZ,
  stowAll,
  stowageTeu,
  tierY,
} from '../src/shared/shipStowage';
import type { ContainerSize, ShipClass, ShipsData } from '../src/shared/types';

const ships: ShipsData = shipsJson;
const feeder = ships.classes.find((c) => c.id === 'feeder-1000')!;

/** Every slot of a class for one size: bay, row, tier. */
function slots(cls: ShipClass, size: ContainerSize): [number, number, number][] {
  const s = cls.stowage;
  const out: [number, number, number][] = [];
  for (let bay = 0; bay < s.bays40 * 2; bay++) {
    for (let tier = 1; tier <= s.hold.tiers + s.deck.tiers; tier++) {
      for (let row = 0; row < Math.max(s.hold.rows, s.deck.rows); row++) {
        if (isShipSlot(s, bay, row, tier, size)) out.push([bay, row, tier]);
      }
    }
  }
  return out;
}

/** The box a container fills in its slot (model space). */
function box(cls: ShipClass, bay: number, row: number, tier: number, size: ContainerSize) {
  const p = slotXZ(cls, bay, row, tier, size);
  const y = tierY(cls, tier)!;
  const hl = CONTAINER_LENGTH_M[size] / 2;
  const hw = CONTAINER_WIDTH_M / 2;
  return {
    x0: p.x - hl,
    x1: p.x + hl,
    z0: p.z - hw,
    z1: p.z + hw,
    y0: y,
    y1: y + CONTAINER_HEIGHT_M,
  };
}

describe('ship stowage', () => {
  it('the feeder holds about 1,000 TEU, like the real ship it follows (10 percent)', () => {
    const teu = stowageTeu(feeder.stowage);
    expect(Math.abs(teu - 1000)).toBeLessThanOrEqual(100);
    expect(feeder.lengthM).toBeCloseTo(147, 0);
    expect(feeder.beamM).toBeCloseTo(23, 0);
    expect(feeder.draftM).toBeCloseTo(8.5, 1);
    // 40 ft bays (two 20 ft each), rows and tiers apart for the hold and the deck.
    expect(feeder.stowage.hold.rows).not.toBe(feeder.stowage.deck.rows);
    expect(feeder.refModel).toBeTruthy();
  });

  it('every class has slots within 10 percent of its capacity (the carrier none)', () => {
    for (const cls of ships.classes) {
      const teu = stowageTeu(cls.stowage);
      expect(Math.abs(teu - cls.capacityTeu) / cls.capacityTeu).toBeLessThanOrEqual(0.1);
    }
    expect(stowageTeu(ships.carrier.stowage)).toBe(0);
  });

  it('no two slots of the feeder overlap, and all lie inside the hull and the holds', () => {
    const m = feeder.model!;
    const cover = hatchCoverM(feeder.stowage);
    const open = hatchOpeningM(feeder.stowage);
    const clashes: string[] = []; // one expect at the end: half a million calls is slow
    for (const size of [20, 40] as const) {
      const list = slots(feeder, size).map(([bay, row, tier]) => box(feeder, bay, row, tier, size));
      // 20 ft slots: two per 40 ft slot.
      expect(list).toHaveLength((stowageTeu(feeder.stowage) * (size === 20 ? 1 : 0.5)) | 0);
      for (let i = 0; i < list.length; i++) {
        const a = list[i]!;
        expect(Math.abs(a.z0)).toBeLessThanOrEqual(feeder.beamM / 2);
        expect(a.x1).toBeLessThanOrEqual(
          feeder.lengthM / 2 - feeder.stowage.firstBayFromBowM + 1e-6,
        );
        if (a.y0 < m.depthM) {
          // In the hold: inside the hatch opening, below the cover.
          expect(Math.abs(a.z0)).toBeLessThanOrEqual(open.widthM / 2);
          expect(a.y1 + (2.9 - CONTAINER_HEIGHT_M) * 4).toBeLessThanOrEqual(
            m.depthM + m.hatchCoamingM + 1e-6,
          );
        } else {
          // On deck: on the cover, no wider than it.
          expect(a.y0).toBeGreaterThanOrEqual(m.depthM + m.hatchCoamingM + m.hatchCoverM - 1e-6);
          expect(Math.max(Math.abs(a.z0), Math.abs(a.z1))).toBeLessThanOrEqual(
            cover.widthM / 2 + 1e-6,
          );
        }
        for (let j = i + 1; j < list.length; j++) {
          const b = list[j]!;
          const apart =
            a.x1 <= b.x0 + 1e-6 ||
            b.x1 <= a.x0 + 1e-6 ||
            a.z1 <= b.z0 + 1e-6 ||
            b.z1 <= a.z0 + 1e-6 ||
            a.y1 <= b.y0 + 1e-6 ||
            b.y1 <= a.y0 + 1e-6;
          if (!apart) clashes.push(`${size} ft: slot ${i} dan ${j}`);
        }
      }
    }
    expect(clashes).toEqual([]);
  });

  it('stows tier by tier, a part deckShare on deck, never twice in one place', () => {
    const sizes: ContainerSize[] = Array.from({ length: 200 }, (_, i) => (i % 3 === 0 ? 20 : 40));
    const places = stowAll(feeder.stowage, sizes);
    expect(places.every((p) => p !== null)).toBe(true);
    const keys = places.flatMap((p, i) => {
      const cols = sizes[i] === 40 ? [p!.bay, p!.bay + 1] : [p!.bay];
      return cols.map((b) => `${b}:${p!.row}:${p!.tier}`);
    });
    expect(new Set(keys).size).toBe(keys.length);
    const teu = (deck: boolean) =>
      places.reduce((n, p, i) => n + (p!.deck === deck ? sizes[i]! / 20 : 0), 0);
    expect(teu(true) / (teu(true) + teu(false))).toBeCloseTo(feeder.stowage.deckShare, 1);
  });
});
