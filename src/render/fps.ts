// Small FPS counter in the corner. The renderer only creates it in dev mode.
export interface FpsCounter {
  frame(nowMs: number): void; // call once per rendered frame
  dispose(): void;
}

const UPDATE_MS = 500;

export function createFpsCounter(parent: HTMLElement): FpsCounter {
  const el = document.createElement('div');
  el.className = 'fps-counter';
  el.textContent = '-- FPS';
  parent.appendChild(el);

  let frames = 0;
  let since = performance.now();

  return {
    frame(nowMs) {
      frames++;
      const elapsed = nowMs - since;
      if (elapsed >= UPDATE_MS) {
        el.textContent = `${Math.round((frames * 1000) / elapsed)} FPS`;
        frames = 0;
        since = nowMs;
      }
    },
    dispose() {
      el.remove();
    },
  };
}
