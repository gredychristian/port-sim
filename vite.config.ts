/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // Files in assets/ are served as-is: assets/models/hmc.glb -> /models/hmc.glb
  publicDir: 'assets',
  worker: {
    format: 'es',
  },
  test: {
    include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
    environment: 'node',
  },
});
