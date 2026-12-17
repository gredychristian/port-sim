import { describe, expect, it } from 'vitest';
import { berthStartM } from './berth';

/** Usable pieces (every 5 m) of a front lengthM long. */
const pieces = (lengthM: number, ok: (m: number) => boolean = () => true) =>
  Array.from({ length: Math.ceil(lengthM / 5) }, (_, i) => ok(i * 5 + 2.5));

describe('berthStartM', () => {
  it('starts at the beginning of an empty quay', () => {
    expect(berthStartM(pieces(200), 200, 180, [])).toBe(0);
  });

  it('is null when the quay is too short', () => {
    expect(berthStartM(pieces(170), 170, 180, [])).toBeNull();
  });

  it('skips pieces a ship may not lie along', () => {
    // 0..50 m not usable (land, or too shallow with checkDepth).
    const p = pieces(300, (m) => m >= 50);
    expect(berthStartM(p, 300, 180, [])).toBe(50);
    expect(berthStartM(p, 220, 180, [])).toBeNull();
  });

  it('starts right after a taken stretch', () => {
    const p = pieces(400);
    expect(berthStartM(p, 400, 180, [[0, 183]])).toBe(183);
    const full: [number, number][] = [
      [0, 183],
      [183, 363],
    ];
    expect(berthStartM(p, 400, 180, full)).toBeNull();
    // A gap between two ships too small for a third.
    const long = pieces(600);
    const two: [number, number][] = [
      [0, 180],
      [300, 480],
    ];
    expect(berthStartM(long, 600, 180, two)).toBeNull();
    expect(berthStartM(long, 600, 100, two)).toBe(180);
  });
});
