import { describe, expect, it } from 'vitest';
import { FpsSession, MAX_WINDOW_MS, WARMUP_MS } from './fps';

describe('FPS session numbers', () => {
  it('leaves out the warm-up, then averages over time and keeps the lowest window', () => {
    const s = new FpsSession();
    let t = 0;
    const window = (frames: number) => {
      t += 500;
      s.add(frames, 500, t);
    };
    // Warm-up: a slow start (loading) is not counted.
    while (t < WARMUP_MS) window(2);
    expect(s.stats).toBeNull();
    window(30); // 60 FPS, the first window after the warm-up
    window(15); // 30 FPS
    // The tab was hidden for a minute: one long window with one frame, not counted.
    t += 60_000;
    s.add(1, 60_000, t);
    expect(60_000).toBeGreaterThan(MAX_WINDOW_MS);
    window(30); // 60 FPS
    const stats = s.stats!;
    expect(stats.seconds).toBe(1.5);
    expect(stats.lowest).toBe(30);
    expect(stats.average).toBe(50);
  });
});
