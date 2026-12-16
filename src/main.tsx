// Entry point: starts the sim worker (through bridge/) and mounts React.
// A later task also creates the Three.js renderer (render/) here.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { startSim } from './bridge/simClient';
import { App } from './ui/App';
import './ui/store'; // starts listening to snapshots before the sim starts
import './ui/theme.css';

const root = document.getElementById('root');
if (!root) throw new Error('#root element not found in index.html');

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// The seed may come from Math.random() here: only sim/ must be repeatable.
// Called once at module level (not in a React effect), so StrictMode does
// not start the game twice.
void startSim({ mapId: 'surabaya', mode: 'sandbox', seed: Math.floor(Math.random() * 2 ** 31) });
