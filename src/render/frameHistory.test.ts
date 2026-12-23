import { describe, expect, it } from 'vitest';
import { FrameHistory } from './frameHistory';

type Poses = Map<number, number>; // id -> x

const at = (h: FrameHistory<Poses>, t: number, id: number) => {
  const p = h.around(t, (d) => d.get(id));
  return p ? p.a + (p.b - p.a) * p.f : null;
};

describe('frame history (render/frameHistory.ts)', () => {
  it('interpolates by game time between the frames around it', () => {
    const h = new FrameHistory<Poses>();
    h.push(10, new Map([[1, 0]]));
    h.push(13, new Map([[1, 30]]));
    h.push(14, new Map([[1, 40]]));
    expect(at(h, 11.5, 1)).toBeCloseTo(15, 9);
    expect(at(h, 13.5, 1)).toBeCloseTo(35, 9);
    expect(at(h, 5, 1)).toBe(0); // before the first frame: its first pose
    expect(at(h, 20, 1)).toBe(40); // after the last: its last pose
  });

  it('a snapshot with the same game time replaces the last frame', () => {
    const h = new FrameHistory<Poses>();
    h.push(10, new Map([[1, 0]]));
    h.push(11, new Map([[1, 5]]));
    h.push(11, new Map([[1, 8]]));
    expect(h.size).toBe(2);
    expect(at(h, 10.5, 1)).toBeCloseTo(4, 9);
  });

  it('an earlier game time (another world) starts over; only the last frames are kept', () => {
    const h = new FrameHistory<Poses>(4);
    for (let t = 0; t < 10; t++) h.push(t, new Map([[1, t]]));
    expect(h.size).toBe(4);
    h.push(3, new Map([[1, 99]]));
    expect(h.size).toBe(1);
    expect(at(h, 0, 1)).toBe(99);
  });

  it('a new object is drawn at its first pose; one gone stays at its last', () => {
    const h = new FrameHistory<Poses>();
    h.push(10, new Map([[1, 0]]));
    h.push(11, new Map([[1, 10]]));
    h.push(
      12,
      new Map([
        [1, 20],
        [2, 500],
      ]),
    );
    expect(at(h, 10.5, 2)).toBe(500);
    expect(at(h, 11.5, 2)).toBe(500);
    expect(at(h, 11.5, 3)).toBeNull();
  });
});
