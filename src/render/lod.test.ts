import { describe, expect, it } from 'vitest';
import { chooseLod, distanceToBox, LOD0_MAX_DISTANCE_M, LOD_MARGIN_M } from './lod';

describe('chooseLod', () => {
  it('near is LOD0, far is LOD1', () => {
    expect(chooseLod(20, 1)).toBe(0);
    expect(chooseLod(LOD0_MAX_DISTANCE_M + 1, 1)).toBe(1);
    expect(chooseLod(2000, 0)).toBe(1);
  });

  it('keeps LOD0 a little past the limit, so it does not flicker', () => {
    const justPast = LOD0_MAX_DISTANCE_M + LOD_MARGIN_M / 2;
    expect(chooseLod(justPast, 0)).toBe(0);
    expect(chooseLod(justPast, 1)).toBe(1);
  });
});

describe('distanceToBox', () => {
  const box = { minX: 0, minY: 0, minZ: 0, maxX: 10, maxY: 5, maxZ: 10 };

  it('is 0 inside the box', () => {
    expect(distanceToBox(5, 2, 5, box)).toBe(0);
  });

  it('measures to the nearest side or corner', () => {
    expect(distanceToBox(5, 2, 13, box)).toBe(3);
    expect(distanceToBox(13, 9, 5, box)).toBe(5); // 3 across, 4 up
  });
});
