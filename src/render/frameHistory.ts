// The last few snapshot frames of a layer, by their game time
// (docs/architecture.md section 6, "Kehalusan gerak di layar"). The movers
// and ships layers draw each object between the two frames around the
// drawing clock's moverTime (render/renderClock.ts), by game time, not by
// arrival time.
//
// A snapshot with the same gameTime as the last frame (at 1x, 19 of 20)
// replaces it instead of adding a frame. A smaller gameTime means another
// world (a load): the history starts over.
//
// Pure: no Three.js, no DOM.

export interface TimedFrame<T> {
  gameTime: number;
  data: T;
}

/** The poses of one object in the two frames around a time, and how far between them. */
export interface Around<T, P> {
  a: P;
  b: P;
  aFrame: T;
  bFrame: T;
  f: number; // 0 at a, 1 at b
}

/** Frames kept by default: enough for the tick lag at 1200x and a late snapshot or two. */
export const FRAMES_KEPT = 8;

export class FrameHistory<T> {
  private frames: TimedFrame<T>[] = [];
  private readonly out = {} as Around<T, unknown>;

  constructor(private readonly max = FRAMES_KEPT) {}

  push(gameTime: number, data: T): void {
    const last = this.frames[this.frames.length - 1];
    if (last && gameTime === last.gameTime) {
      this.frames[this.frames.length - 1] = { gameTime, data };
      return;
    }
    if (last && gameTime < last.gameTime) this.frames = [];
    this.frames.push({ gameTime, data });
    if (this.frames.length > this.max) this.frames.shift();
  }

  clear(): void {
    this.frames = [];
  }

  get latest(): TimedFrame<T> | null {
    return this.frames[this.frames.length - 1] ?? null;
  }

  get size(): number {
    return this.frames.length;
  }

  /**
   * The poses of one object around game time t (pick finds it in a frame).
   * Before the first frame: its first pose; after the last: its last pose.
   * An object not in the older frame yet is at its first pose (the first
   * frame it is in); one gone from the newer frame stays at its pose in
   * the older. Null when it is in no frame from there on. The result is
   * reused by the next call: read it at once.
   */
  around<P>(t: number, pick: (data: T) => P | undefined): Around<T, P> | null {
    const fr = this.frames;
    if (fr.length === 0) return null;
    const out = this.out as Around<T, P>;
    // The last frame at or before t (0 when t is before them all).
    let i = fr.length - 1;
    while (i > 0 && fr[i]!.gameTime > t) i--;
    const fa = fr[i]!;
    const fb = fr[i + 1];
    let pa = pick(fa.data);
    if (!fb || t <= fa.gameTime) {
      // At or past the last frame, or before the first: one pose.
      if (pa === undefined) {
        // Not there yet: its first pose after this frame.
        for (let j = i + 1; j < fr.length && pa === undefined; j++) {
          pa = pick(fr[j]!.data);
          if (pa !== undefined) out.aFrame = fr[j]!.data;
        }
        if (pa === undefined) return null;
      } else {
        out.aFrame = fa.data;
      }
      out.a = pa;
      out.b = pa;
      out.bFrame = out.aFrame;
      out.f = 0;
      return out;
    }
    const pb = pick(fb.data);
    if (pa === undefined && pb === undefined) {
      for (let j = i + 2; j < fr.length; j++) {
        const p = pick(fr[j]!.data);
        if (p !== undefined) {
          out.a = p;
          out.b = p;
          out.aFrame = fr[j]!.data;
          out.bFrame = fr[j]!.data;
          out.f = 0;
          return out;
        }
      }
      return null;
    }
    if (pa === undefined) {
      // New: drawn at its first pose.
      out.a = pb!;
      out.b = pb!;
      out.aFrame = fb.data;
      out.bFrame = fb.data;
      out.f = 0;
      return out;
    }
    if (pb === undefined) {
      out.a = pa;
      out.b = pa;
      out.aFrame = fa.data;
      out.bFrame = fa.data;
      out.f = 0;
      return out;
    }
    out.a = pa;
    out.b = pb;
    out.aFrame = fa.data;
    out.bFrame = fb.data;
    const span = fb.gameTime - fa.gameTime;
    out.f = span > 0 ? Math.min(1, Math.max(0, (t - fa.gameTime) / span)) : 1;
    return out;
  }
}
