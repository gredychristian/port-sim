import { describe, expect, it } from 'vitest';
import rules from '../src/data/rules.json';
import ships from '../src/data/ships.json';
import { largestShip, longestStretchM, quayFront, quayInfo } from '../src/shared/berth';
import { COAST_MAP } from '../src/shared/testing/coastMap';
import type { QuayShape } from '../src/shared/types';

const NORTH = Math.PI / 2;

/** A 30 m wide quay along the east coast (x = 2000), length running north. */
function quay(centerZ: number, lengthM: number, x = 2000): QuayShape {
  return { type: 'quay', center: { x, z: centerZ }, rotation: NORTH, lengthM, widthM: 30 };
}

describe('quay front', () => {
  it('is the long side over the water', () => {
    const front = quayFront(quay(-1500, 400), COAST_MAP, rules.berth);
    expect(front.edge.map((p) => p.x)).toEqual([2015, 2015]);
    expect(front.water).toHaveLength(80);
    expect(front.water.every((w) => w)).toBe(true);
  });

  it('marks the pieces where land lies in front', () => {
    // A quay set back 200 m inland (x = 1800): land all along its front.
    const inland = quayFront(quay(-1000, 300, 1800), COAST_MAP, rules.berth);
    expect(inland.water.every((w) => !w)).toBe(true);
  });

  it('gives the same answer for the same shape', () => {
    const q = quay(-1500, 400);
    expect(quayFront(q, COAST_MAP, rules.berth)).toBe(quayFront(q, COAST_MAP, rules.berth));
  });
});

describe('largest ship', () => {
  it('measures the longest usable stretch, with a short last piece', () => {
    expect(longestStretchM([true, true, false, true, true, true], 28)).toBe(13);
    expect(longestStretchM([false, false], 10)).toBe(0);
  });

  it('needs only ship length + safety length along water (sea depth is not used)', () => {
    const info = quayInfo(quay(-500, 300), COAST_MAP, rules.berth, ships.classes);
    expect(info.largest?.name).toBe('Feeder'); // Panamax needs 294 + 30 m
    const long = quayInfo(quay(-500, 420), COAST_MAP, rules.berth, ships.classes);
    expect(long.largest?.name).toBe('Neo-Panamax'); // 366 + 30 m; ULCV needs 430 m
    const front = quayFront(quay(-1500, 400), COAST_MAP, rules.berth);
    expect(largestShip(ships.classes, front, 300, rules.berth)?.name).toBe('Feeder');
  });
});
