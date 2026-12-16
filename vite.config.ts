/// <reference types="vitest/config" />
import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Dev server: every code change reloads the whole page; only CSS is
 * swapped in place.
 *
 * The game keeps state in modules that run once per page: the sim worker
 * (bridge/simClient.ts), the Zustand store, and listeners that ui/ and
 * render/ register on bridge/. Hot-swapping (HMR) runs such a module
 * again without removing the old copy, so old and new code would run side
 * by side (for example two different handlers for one mouse event).
 */
function fullReloadOnCodeChange(): Plugin {
  return {
    name: 'port-sim:full-reload-on-code-change',
    hotUpdate({ file }) {
      if (this.environment.name !== 'client' || file.endsWith('.css')) return;
      this.environment.hot.send({ type: 'full-reload' });
      return []; // nothing to hot-swap: the page reloads
    },
  };
}

// Game version from package.json, written into save files (gameVersion).
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string;
};

// https://vite.dev/config/
export default defineConfig(({ command, isPreview }) => ({
  // GitHub Pages serves the game at https://gredychristian.github.io/port-sim/,
  // so the production build and `npm run preview` (which serves that build)
  // need that sub-path. The dev server stays at /.
  // In code, build asset URLs with import.meta.env.BASE_URL, not a leading '/'.
  base: command === 'build' || isPreview ? '/port-sim/' : '/',
  plugins: [fullReloadOnCodeChange(), react()],
  // Replaced with the text at build time, also inside the worker and in tests.
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  // Files in assets/ are served as-is: assets/models/hmc.glb -> /models/hmc.glb
  publicDir: 'assets',
  worker: {
    format: 'es',
  },
  test: {
    include: ['src/**/*.test.ts', 'tests/**/*.test.ts', 'tools/**/*.test.ts'],
    environment: 'node',
  },
}));
