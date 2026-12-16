/// <reference types="vitest/config" />
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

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
  plugins: [react()],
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
