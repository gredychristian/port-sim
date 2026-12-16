// ESLint config (flat config format).
// Besides the usual TypeScript checks, this file enforces the import
// boundaries from docs/architecture.md section 4: which folder may import
// which. Breaking a boundary shows up as an error in `npm run lint`.
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import prettier from 'eslint-config-prettier';
import globals from 'globals';

// Import patterns for each folder under src/. They match relative paths
// such as '../sim/world' or '../../render/renderer'.
const folder = (name) => [`**/${name}`, `**/${name}/**`];
const SIM = folder('sim');
const RENDER = folder('render');
const UI = folder('ui');
const BRIDGE = folder('bridge');
const AUDIO = folder('audio');
const DATA = folder('data');
const PLATFORM = folder('platform');
const THREE = ['three', 'three/**'];
const REACT = ['react', 'react/**', 'react-dom', 'react-dom/**', 'zustand', 'zustand/**'];
const COMLINK = ['comlink'];

// Builds a no-restricted-imports rule that forbids the given patterns.
const forbid = (...groups) => [
  'error',
  {
    patterns: [
      {
        group: groups.flat(),
        message: 'Import ini melanggar batas folder. Lihat docs/architecture.md bagian 4.',
      },
    ],
  },
];

export default tseslint.config(
  { ignores: ['dist', 'node_modules', 'assets', 'coverage'] },

  js.configs.recommended,
  ...tseslint.configs.recommended,

  // Browser code (main thread): React hooks rules.
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },

  // Node scripts and config files.
  {
    files: ['*.{js,ts}', 'tools/**/*.{js,ts}'],
    languageOptions: { globals: globals.node },
  },

  // ---- Import boundaries (docs/architecture.md section 4) ----

  // shared/: imports nothing outside shared/.
  {
    files: ['src/shared/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': forbid(
        SIM,
        RENDER,
        UI,
        BRIDGE,
        AUDIO,
        DATA,
        PLATFORM,
        THREE,
        REACT,
        COMLINK,
      ),
    },
  },

  // sim/: runs in the Web Worker. Only shared/ and data/.
  // No DOM, no Three.js, no React, no Math.random() (use sim/rng.ts).
  {
    files: ['src/sim/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.worker },
    rules: {
      'no-restricted-imports': forbid(RENDER, UI, BRIDGE, AUDIO, PLATFORM, THREE, REACT),
      'no-restricted-globals': [
        'error',
        { name: 'document', message: 'sim/ berjalan di worker: tidak ada DOM.' },
        { name: 'window', message: 'sim/ berjalan di worker: tidak ada window.' },
      ],
      'no-restricted-properties': [
        'error',
        {
          object: 'Math',
          property: 'random',
          message: 'Pakai sim/rng.ts (random dengan seed), bukan Math.random().',
        },
      ],
    },
  },

  // render/: shared/, bridge/, three. Not sim/ or React.
  {
    files: ['src/render/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': forbid(SIM, UI, AUDIO, DATA, PLATFORM, REACT),
    },
  },

  // ui/: shared/, bridge/, React. Not sim/ or Three.js.
  {
    files: ['src/ui/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': forbid(SIM, RENDER, AUDIO, DATA, THREE),
    },
  },

  // bridge/: shared/ and comlink. The worker is created from a URL,
  // never imported, so sim/ stays out of the main bundle.
  {
    files: ['src/bridge/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': forbid(SIM, RENDER, UI, AUDIO, DATA, PLATFORM, THREE, REACT),
    },
  },

  // audio/: shared/ and bridge/. Not sim/.
  {
    files: ['src/audio/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': forbid(SIM, RENDER, UI, DATA, PLATFORM, THREE, REACT),
    },
  },

  // Turn off formatting rules that Prettier handles.
  prettier,
);
