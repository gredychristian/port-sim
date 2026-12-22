import { describe, expect, it } from 'vitest';
import { STRUCTURE_LEVELS } from '../shared/levels';
import type { Structure } from '../shared/types';
import { SurfaceIndex } from './surface';

const quay: Structure = {
  id: 1,
  kind: 'quay',
  name: 'Dermaga 1',
  type: 'quay',
  center: { x: 500, z: -500 },
  rotation: 0,
  lengthM: 200,
  widthM: 60,
};
const road: Structure = {
  id: 2,
  kind: 'road',
  name: 'Jalan 1',
  type: 'road',
  center: { x: 500, z: -560 },
  rotation: Math.PI / 2,
  lengthM: 100,
  widthM: 10,
  oneWay: false,
};
const yard: Structure = {
  id: 3,
  kind: 'yardBlock',
  name: 'Blok Yard 1',
  type: 'yardBlock',
  center: { x: 800, z: -800 },
  rotation: Math.PI / 6,
  lengthM: 120,
  widthM: 40,
  use: 'import',
};

describe('SurfaceIndex (what land units stand on)', () => {
  const s = new SurfaceIndex();
  s.setStructures([quay, road, yard]);

  it('gives the top of the structure there', () => {
    expect(s.topAt(450, -490)).toBe(STRUCTURE_LEVELS.quayTopY);
    expect(s.topAt(500, -590)).toBe(STRUCTURE_LEVELS.roadTopY);
    expect(s.topAt(800, -800)).toBe(STRUCTURE_LEVELS.yardTopY);
  });

  it('takes the highest where two overlap (a road onto the quay)', () => {
    expect(s.topAt(500, -525)).toBe(STRUCTURE_LEVELS.quayTopY);
  });

  it('follows a turned block, and gives the land beside the structures', () => {
    // 50 m along the turned block's length is inside; 50 m along x alone is not.
    expect(s.topAt(800 + 50 * Math.cos(Math.PI / 6), -800 - 50 * Math.sin(Math.PI / 6))).toBe(
      STRUCTURE_LEVELS.yardTopY,
    );
    expect(s.topAt(800, -800 + 45)).toBe(STRUCTURE_LEVELS.landY);
    expect(s.topAt(3000, -3000)).toBe(STRUCTURE_LEVELS.landY);
  });

  it('forgets the structures that are gone', () => {
    const t = new SurfaceIndex();
    t.setStructures([quay]);
    t.setStructures([]);
    expect(t.topAt(500, -500)).toBe(STRUCTURE_LEVELS.landY);
  });
});
