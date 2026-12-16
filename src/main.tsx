// Entry point: starts the sim worker (through bridge/), the Three.js
// renderer (render/, full-screen canvas in #scene), and React (HUD in #root,
// drawn on top of the canvas).
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AudioBus } from './audio/bus';
import { connectAudio } from './audio/routes';
import { onSnapshot, startSim } from './bridge/simClient';
import { createRenderer } from './render/renderer';
import { App } from './ui/App';
import './ui/store'; // starts listening to snapshots before the sim starts
import './ui/theme.css';

// Sounds for sim events. Browsers allow sound only after the first click
// or key press, so the AudioContext is made then.
const audio = new AudioBus();
connectAudio(audio, onSnapshot);
for (const type of ['pointerdown', 'keydown'] as const) {
  window.addEventListener(type, () => audio.unlock(), { once: true });
}

const scene = document.getElementById('scene');
if (!scene) throw new Error('#scene element not found in index.html');
createRenderer(scene);

const root = document.getElementById('root');
if (!root) throw new Error('#root element not found in index.html');

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// The seed may come from Math.random() here: only sim/ must be repeatable.
// Called once at module level (not in a React effect), so StrictMode does
// not start the game twice. ?perf=1 in the URL opens the perf test (Task 6).
const perf = new URLSearchParams(window.location.search).get('perf') === '1';
void startSim({
  mapId: 'surabaya',
  mode: 'sandbox',
  seed: Math.floor(Math.random() * 2 ** 31),
  perf,
});
