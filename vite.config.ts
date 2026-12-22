/// <reference types="vitest/config" />
import { execSync } from 'node:child_process';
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

// The commit the game was built from (short hash), for bug reports (ui/report.ts).
// 'dev' when git is not there.
function buildId(): string {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
  } catch {
    return 'dev';
  }
}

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
    __APP_BUILD__: JSON.stringify(buildId()),
  },
  // Files in assets/ are served as-is: assets/models/hmc.glb -> /models/hmc.glb
  publicDir: 'assets',
  build: {
    // Vite 8 bundles with Rolldown: rolldownOptions replaces rollupOptions,
    // and codeSplitting.groups replaces manualChunks (both deprecated).
    rolldownOptions: {
      output: {
        // Big libraries go in their own chunks: each stays under the 500 kB
        // warning, and a browser keeps them cached when only the game code
        // changes. three is split in two: three.core.js (scene, math,
        // geometry) and the rest (three.module.js, the WebGL renderer, with
        // the addons such as MapControls). A group pulls in what its modules
        // import, so the higher priority keeps three.core.js out of 'three'.
        codeSplitting: {
          groups: [
            {
              name: 'three-core',
              test: /[\\/]node_modules[\\/]three[\\/]build[\\/]three\.core\.js$/,
              priority: 3,
            },
            { name: 'three', test: /[\\/]node_modules[\\/]three[\\/]/, priority: 2 },
            {
              name: 'react',
              test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/,
              priority: 1,
            },
            { name: 'vendor', test: /[\\/]node_modules[\\/]/, priority: 0 },
          ],
        },
      },
    },
  },
  worker: {
    format: 'es',
  },
  test: {
    include: ['src/**/*.test.ts', 'tests/**/*.test.ts', 'tools/**/*.test.ts'],
    environment: 'node',
  },
}));
