import { describe, expect, it } from 'vitest';
import rules from '../src/data/rules.json';
import ships from '../src/data/ships.json';
import { largestShip, longestDeepStretchM, quayFront, quayInfo } from '../src/shared/berth';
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
    expect(front.depthsM).toHaveLength(80);
    expect(new Set(front.depthsM)).toEqual(new Set([13]));
  });

  it('gives the same answer for the same shape', () => {
    const q = quay(-1500, 400);
    expect(quayFront(q, COAST_MAP, rules.berth)).toBe(quayFront(q, COAST_MAP, rules.berth));
  });
});

describe('largest ship', () => {
  it('measures the longest deep enough stretch, with a short last piece', () => {
    expect(longestDeepStretchM([10, 10, 0, 10, 10, 10], 28, 5)).toBe(13);
    expect(longestDeepStretchM([1, 2], 10, 5)).toBe(0);
  });

  it('needs ship length + safety length and draft + margin (GDD 3.4.7)', () => {
    // 13 m deep all along 400 m: Panamax (294 + 30 m, 12 + 1 m) fits,
    // Neo-Panamax (15 + 1 m) is too deep.
    const info = quayInfo(quay(-1500, 400), COAST_MAP, rules.berth, ships.classes);
    expect(info.largest?.name).toBe('Panamax');
    // The same depth, but only 300 m: Panamax needs 324 m.
    expect(largestShip(ships.classes, Array(60).fill(13), 300, rules.berth)?.name).toBe('Feeder');
  });

  it('uses the deep part of a quay that is partly shallow', () => {
    // z -1200..-800: 13 m north of -1000 (200 m), 8 m south of it.
    const info = quayInfo(quay(-1000, 400), COAST_MAP, rules.berth, ships.classes);
    expect(info.minDepthM).toBe(8);
    expect(info.maxDepthM).toBe(13);
    expect(info.largest?.name).toBe('Feeder'); // 200 m >= 150 + 30 m
  });

  it('finds no ship where the water is too shallow', () => {
    const info = quayInfo(quay(-500, 300), COAST_MAP, rules.berth, ships.classes);
    expect(info.maxDepthM).toBe(8); // Feeder needs 9 + 1 m
    expect(info.largest).toBeNull();
  });
});
