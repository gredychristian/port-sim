import { describe, expect, it } from 'vitest';
import { chassisLoadOffsets, chassisTwistlocksM, TWIN_GAP_M } from './chassis';
import { CONTAINER_LENGTH_M } from './geometry';

const L20 = CONTAINER_LENGTH_M[20];
const L40 = CONTAINER_LENGTH_M[40];

describe('containers on a 40 ft chassis', () => {
  it('puts one 40 ft in the middle of the deck', () => {
    expect(chassisLoadOffsets([{ id: 5, size: 40 }]).get(5)).toBe(0);
  });

  it('puts a lone 20 ft on the middle twistlocks', () => {
    expect(chassisLoadOffsets([{ id: 5, size: 20 }]).get(5)).toBe(0);
  });

  it('puts two 20 ft at the ends of the 40 ft slot, the twin gap between them', () => {
    const at = chassisLoadOffsets([
      { id: 9, size: 20 },
      { id: 4, size: 20 },
    ]);
    const front = at.get(4)!; // lower id at the front
    const rear = at.get(9)!;
    expect(front).toBeCloseTo(L40 / 2 - L20 / 2, 9);
    expect(rear).toBeCloseTo(-(L40 / 2 - L20 / 2), 9);
    // Their outer ends are the 40 ft slot's ends; they do not overlap.
    expect(front + L20 / 2).toBeCloseTo(L40 / 2, 9);
    expect(rear - L20 / 2).toBeCloseTo(-L40 / 2, 9);
    expect(front - L20 / 2 - (rear + L20 / 2)).toBeCloseTo(TWIN_GAP_M, 9);
    expect(TWIN_GAP_M).toBeCloseTo(0.076, 3);
  });

  it('has twistlocks under the corners of every way of loading', () => {
    const locks = chassisTwistlocksM();
    const near = (x: number) => locks.some((l) => Math.abs(l - x) < 1e-9);
    for (const sign of [-1, 1]) {
      expect(near((sign * L40) / 2)).toBe(true); // 40 ft
      expect(near((sign * L20) / 2)).toBe(true); // lone 20 ft
      expect(near((sign * TWIN_GAP_M) / 2)).toBe(true); // inner ends of two 20 ft
    }
    expect([...locks].sort((a, b) => a - b)).toEqual(locks);
  });
});
