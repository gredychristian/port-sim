import { describe, expect, it } from 'vitest';
import { Reservations } from './reservations';

// Node 5 is a junction, node 7 a joint (exactly two neighbours: 6 and 8).
const isJoint = (node: number) => node === 7;

describe('Reservations', () => {
  it('a junction holds one vehicle at a time', () => {
    const r = new Reservations(isJoint);
    expect(r.tryReserve(1, [{ node: 5, from: 1, to: 2 }])).toBe(true);
    expect(r.tryReserve(2, [{ node: 5, from: 3, to: 4 }])).toBe(false);
    expect(r.tryReserve(1, [{ node: 5, from: 1, to: 2 }])).toBe(true); // its own
    r.release(1, 5);
    expect(r.tryReserve(2, [{ node: 5, from: 3, to: 4 }])).toBe(true);
  });

  it('a joint lets two vehicles pass in opposite directions, not in the same one', () => {
    const r = new Reservations(isJoint);
    expect(r.tryReserve(1, [{ node: 7, from: 6, to: 8 }])).toBe(true);
    expect(r.tryReserve(2, [{ node: 7, from: 8, to: 6 }])).toBe(true);
    expect(r.tryReserve(3, [{ node: 7, from: 6, to: 8 }])).toBe(false);
    expect(r.holdersOf(7)).toEqual([1, 2]);
  });

  it('a joint lets the two lanes of a four-lane road pass side by side', () => {
    const r = new Reservations(isJoint);
    expect(r.tryReserve(1, [{ node: 7, from: 6, to: 8, lane: 0 }])).toBe(true);
    expect(r.tryReserve(2, [{ node: 7, from: 6, to: 8, lane: 1 }])).toBe(true);
    expect(r.tryReserve(3, [{ node: 7, from: 6, to: 8, lane: 1 }])).toBe(false);
    expect(r.tryReserve(4, [{ node: 7, from: 6, to: 8 }])).toBe(false);
    expect(r.tryReserve(5, [{ node: 5, from: 1, to: 2, lane: 0 }])).toBe(true);
    expect(r.tryReserve(6, [{ node: 5, from: 1, to: 2, lane: 1 }])).toBe(false); // a junction
  });

  it('a U-turn needs the node to itself, even at a joint', () => {
    const r = new Reservations(isJoint);
    expect(r.tryReserve(1, [{ node: 7, from: 6, to: 6 }])).toBe(true);
    expect(r.tryReserve(2, [{ node: 7, from: 8, to: 6 }])).toBe(false);
  });

  it('reserves all the nodes or none', () => {
    const r = new Reservations(isJoint);
    r.tryReserve(1, [{ node: 5, from: 1, to: 2 }]);
    const both = [
      { node: 7, from: 6, to: 8 },
      { node: 5, from: 7, to: 2 },
    ];
    expect(r.tryReserve(2, both)).toBe(false);
    expect(r.holds(2, 7)).toBe(false);
    r.releaseAll(1);
    expect(r.tryReserve(2, both)).toBe(true);
    expect(r.holds(2, 7) && r.holds(2, 5)).toBe(true);
  });
});
