import { describe, expect, it } from 'vitest';
import {
  MAX_WHEEL_PX,
  PINCH_FACTOR,
  SmoothZoom,
  ZOOM_PER_PX,
  ZOOM_SMOOTH_SEC,
  wheelToZoom,
} from './wheelZoom';

const PIXEL = 0;
const LINE = 1;

describe('wheelToZoom', () => {
  it('zooms out on scroll down and in on scroll up', () => {
    expect(wheelToZoom(100, PIXEL, false)).toBeGreaterThan(0);
    expect(wheelToZoom(-100, PIXEL, false)).toBeLessThan(0);
  });

  it('makes one mouse notch about 14 %', () => {
    expect(Math.exp(-wheelToZoom(-100, PIXEL, false))).toBeCloseTo(1.14, 2);
  });

  it('treats a Firefox line notch like a pixel notch', () => {
    expect(wheelToZoom(3, LINE, false)).toBeCloseTo(wheelToZoom(48, PIXEL, false));
  });

  it('scales up touchpad pinch (ctrl + wheel)', () => {
    expect(wheelToZoom(5, PIXEL, true)).toBeCloseTo(5 * PINCH_FACTOR * ZOOM_PER_PX);
  });

  it('caps one fast spin so it does not leap', () => {
    expect(wheelToZoom(5000, PIXEL, false)).toBeCloseTo(MAX_WHEEL_PX * ZOOM_PER_PX);
  });
});

describe('SmoothZoom', () => {
  it('spreads one notch over several frames instead of one jump', () => {
    const z = new SmoothZoom();
    z.add(0.14);
    const first = z.step(1 / 60);
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(0.14 * 0.5); // not all at once
    let total = first;
    for (let i = 0; i < 120; i++) total += z.step(1 / 60);
    expect(total).toBeCloseTo(0.14, 4); // all of it after 2 s
    expect(z.remaining).toBe(0);
  });

  it('gives the same zoom for the same time, whatever the frame rate', () => {
    const a = new SmoothZoom();
    const b = new SmoothZoom();
    a.add(1);
    b.add(1);
    const at60 = a.step(1 / 60) + a.step(1 / 60);
    const at30 = b.step(1 / 30);
    expect(at60).toBeCloseTo(at30, 10);
  });

  it('adds many small touchpad events into one smooth zoom', () => {
    const z = new SmoothZoom();
    let done = 0;
    for (let i = 0; i < 30; i++) {
      z.add(wheelToZoom(-4, PIXEL, false)); // a touchpad stream: tiny deltas
      done += z.step(1 / 60);
    }
    for (let i = 0; i < 120; i++) done += z.step(1 / 60);
    expect(done).toBeCloseTo(30 * -4 * ZOOM_PER_PX, 4);
  });

  it('does about 63 % in one time constant', () => {
    const z = new SmoothZoom();
    z.add(1);
    expect(z.step(ZOOM_SMOOTH_SEC)).toBeCloseTo(1 - Math.exp(-1));
  });

  it('drops the rest on clear and ignores a zero or negative frame time', () => {
    const z = new SmoothZoom();
    z.add(1);
    expect(z.step(0)).toBe(0);
    expect(z.step(-1)).toBe(0);
    z.clear();
    expect(z.step(1)).toBe(0);
  });
});
