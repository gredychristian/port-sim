// Small FPS counter in the corner. The renderer creates it on the dev
// server, and in any build with ?fps=1 in the URL (Task 29: measuring a
// 30 minute session on GitHub Pages, docs/perf-notes.md). Besides the
// FPS now it shows the session so far: the average, the lowest half
// second, and how long it has run.
export interface FpsCounter {
  frame(nowMs: number): void; // call once per rendered frame
  dispose(): void;
}

const UPDATE_MS = 500;
/** The first seconds (loading, shaders compiling) are left out of the session numbers. */
export const WARMUP_MS = 10_000;
/** A longer window means the tab was hidden (no frames are drawn then): not counted. */
export const MAX_WINDOW_MS = 2_000;

/** Session numbers from the half-second windows. No DOM, so Vitest can test it. */
export class FpsSession {
  private frames = 0;
  private ms = 0;
  private lowest = Infinity;
  private startMs: number | null = null;

  /** One finished window: frames drawn in elapsedMs, ending at nowMs. */
  add(frames: number, elapsedMs: number, nowMs: number): void {
    this.startMs ??= nowMs - elapsedMs;
    if (elapsedMs > MAX_WINDOW_MS) return;
    if (nowMs - elapsedMs - this.startMs < WARMUP_MS) return; // starts in the warm-up
    this.frames += frames;
    this.ms += elapsedMs;
    this.lowest = Math.min(this.lowest, (frames * 1000) / elapsedMs);
  }

  /** Average and lowest FPS since the warm-up; null before any window counted. */
  get stats(): { average: number; lowest: number; seconds: number } | null {
    if (this.ms === 0) return null;
    return {
      average: (this.frames * 1000) / this.ms,
      lowest: this.lowest,
      seconds: this.ms / 1000,
    };
  }
}

function clock(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function createFpsCounter(parent: HTMLElement): FpsCounter {
  const el = document.createElement('div');
  el.className = 'fps-counter';
  el.textContent = '-- FPS';
  el.title = 'FPS sekarang · rata-rata dan terendah sejak 10 detik pertama · lama sesi';
  parent.appendChild(el);

  const session = new FpsSession();
  let frames = 0;
  let since = performance.now();

  return {
    frame(nowMs) {
      frames++;
      const elapsed = nowMs - since;
      if (elapsed >= UPDATE_MS) {
        session.add(frames, elapsed, nowMs);
        const now = Math.round((frames * 1000) / elapsed);
        const s = session.stats;
        el.textContent = s
          ? `${now} FPS · rata-rata ${Math.round(s.average)} · terendah ${Math.round(s.lowest)} · ${clock(s.seconds)}`
          : `${now} FPS`;
        frames = 0;
        since = nowMs;
      }
    },
    dispose() {
      el.remove();
    },
  };
}
