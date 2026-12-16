import { describe, expect, it } from 'vitest';
import { angleToDir, yardSlotCenter } from './geometry';
import type { YardBlock } from './types';

const SLOT = { slotLengthM: 6, rowWidthM: 2.5 };
const block = (rotation: number): YardBlock => ({
  id: 1,
  origin: { x: 100, z: -200 },
  rotation,
  bays: 10,
  rows: 4,
  use: 'import',
});

describe('angleToDir', () => {
  it('points east at 0 and north (-z) at 90 degrees', () => {
    expect(angleToDir(0).x).toBeCloseTo(1);
    expect(angleToDir(0).z).toBeCloseTo(0);
    expect(angleToDir(Math.PI / 2).x).toBeCloseTo(0);
    expect(angleToDir(Math.PI / 2).z).toBeCloseTo(-1);
  });
});

describe('yardSlotCenter', () => {
  it('puts a 20 ft container in the middle of its slot', () => {
    const p = yardSlotCenter(block(0), SLOT, 0, 0, 20);
    expect(p.x).toBeCloseTo(103); // half a slot east
    expect(p.z).toBeCloseTo(-201.25); // half a row north
  });

  it('puts a 40 ft container across two bays', () => {
    const p = yardSlotCenter(block(0), SLOT, 2, 1, 40);
    expect(p.x).toBeCloseTo(100 + 3 * 6);
    expect(p.z).toBeCloseTo(-200 - 1.5 * 2.5);
  });

  it('follows the block rotation', () => {
    const p = yardSlotCenter(block(Math.PI / 2), SLOT, 0, 0, 20);
    expect(p.x).toBeCloseTo(100 - 1.25); // rows go west when bays go north
    expect(p.z).toBeCloseTo(-203);
  });
});
