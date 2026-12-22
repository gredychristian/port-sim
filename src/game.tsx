// The game: starts the sim worker (through bridge/), the Three.js renderer
// (render/, full-screen canvas in #scene), and React (HUD in #root, drawn
// on top of the canvas). Loaded by main.tsx.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AudioBus } from './audio/bus';
import { LOOP_SLOTS, connectAudio } from './audio/routes';
import { onSnapshot, startSim } from './bridge/simClient';
import { createRenderer } from './render/renderer';
import { App } from './ui/App';
import { startAutosave } from './ui/autosave';
import { useGameStore } from './ui/store'; // starts listening to snapshots before the sim starts
import '@fontsource-variable/roboto'; // the HUD font (GDD 7.3), bundled: no request to a font server
import './ui/theme.css';

// Sounds (docs/architecture.md section 11): sim events, the HUD buttons,
// and the music and port sound loops. Browsers allow sound only after the
// first click or key press, so the AudioContext is made then. Every slot is
// still empty in the MVP, so all of this is silent for now.
const audio = new AudioBus();
connectAudio(audio, onSnapshot);
const startSound = () => {
  window.removeEventListener('pointerdown', startSound);
  window.removeEventListener('keydown', startSound);
  audio.unlock();
  for (const slot of LOOP_SLOTS) audio.play(slot);
};
window.addEventListener('pointerdown', startSound);
window.addEventListener('keydown', startSound);
window.addEventListener('click', (e) => {
  if (e.target instanceof Element && e.target.closest('#root button')) audio.play('ui_click');
});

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

// A game starts from the new game screen (ui/panels/NewGameScreen.tsx),
// except the perf test (?perf=1 in the URL, Task 6): it starts at once, in
// Sandbox. The seed may come from Math.random() here: only sim/ must be
// repeatable. Called at module level (not in a React effect), so
// StrictMode does not start the game twice.
const perf = new URLSearchParams(window.location.search).get('perf') === '1';
// Autosave to the browser (GDD 8.3.3): every 2 real minutes, when the tab is hidden; not in the perf test.
if (!perf) startAutosave();
if (perf) {
  useGameStore.setState({ newGameOpen: false });
  void startSim({
    mapId: 'surabaya',
    mode: 'sandbox',
    seed: Math.floor(Math.random() * 2 ** 31),
    perf,
  });
}
