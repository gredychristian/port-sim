import { describe, expect, it } from 'vitest';
import {
  finestGridStep,
  formatDistance,
  gridOpacity,
  scaleBarLengthM,
  screenToGround,
} from './designScale';

describe('design view scale', () => {
  it('hides grid lines that are too close on screen and shows far ones fully', () => {
    expect(gridOpacity(10, 10)).toBe(0); // 1 px apart
    expect(gridOpacity(10, 0.1)).toBe(1); // 100 px apart
    const mid = gridOpacity(10, 0.5); // 20 px apart
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
  });

  it('names the finest grid that is fully shown', () => {
    expect(finestGridStep(0.1)).toBe(10);
    expect(finestGridStep(1)).toBe(100);
    expect(finestGridStep(20)).toBe(1000);
  });

  it('picks a round scale bar length that fits', () => {
    expect(scaleBarLengthM(1, 120)).toBe(100);
    expect(scaleBarLengthM(2, 120)).toBe(200);
    expect(scaleBarLengthM(5, 120)).toBe(500);
    expect(scaleBarLengthM(0.1, 120)).toBe(10);
    for (const mpp of [0.05, 0.37, 3.3, 25]) {
      const m = scaleBarLengthM(mpp, 120);
      expect(m / mpp).toBeLessThanOrEqual(120);
      expect(m / mpp).toBeGreaterThan(120 / 2.5);
    }
  });

  it('formats distances in m and km', () => {
    expect(formatDistance(500)).toBe('500 m');
    expect(formatDistance(2000)).toBe('2 km');
    expect(formatDistance(1500)).toBe('1,5 km');
  });

  it('maps screen points to the ground with north up', () => {
    const c = { x: 1000, z: -1000 };
    expect(screenToGround(400, 300, 800, 600, c, 2)).toEqual(c);
    expect(screenToGround(500, 300, 800, 600, c, 2)).toEqual({ x: 1200, z: -1000 }); // right = east
    expect(screenToGround(400, 200, 800, 600, c, 2)).toEqual({ x: 1000, z: -1200 }); // up = north
  });
});
