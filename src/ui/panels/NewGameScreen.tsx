// New game screen (GDD 2.4, Task 23): pick the site and the mode, then
// start; or continue a game from a save file (Task 27, ../saveLoad.ts).
// Shown when the page opens (not in the perf test, ?perf=1) and after a
// lost Career game. Starting asks the sim for a new world: the old one,
// if any, is replaced.
import { useState } from 'react';
import { setDesignMode } from '../../bridge/design';
import { setSelectedId } from '../../bridge/selection';
import { startSim } from '../../bridge/simClient';
import type { GameMode } from '../../shared/types';
import { Icon } from '../icons';
import { loadFromFile } from '../saveLoad';
import { useGameStore } from '../store';

interface Site {
  id: string; // map preset id (src/data/maps/<id>.json)
  name: string;
  about: string;
  ready: boolean; // false: its map preset is not built yet
}

// The UI cannot read src/data/: the sites are listed here. A site needs
// its map preset (tools/build-map) before it can be played.
const SITES: Site[] = [
  {
    id: 'surabaya',
    name: 'Surabaya',
    about: 'Pesisir Selat Madura. Laut dangkal, lahan pantai yang luas.',
    ready: true,
  },
  {
    id: 'batam',
    name: 'Batam',
    about: 'Pesisir utara Pulau Batam, menghadap Selat Singapura. Laut dalam dekat pantai.',
    ready: true,
  },
];

const MODES: { mode: GameMode; name: string; about: string }[] = [
  {
    mode: 'sandbox',
    name: 'Sandbox',
    about:
      'Uang tak terbatas dan tidak bisa kalah. Denda, kerusakan, dan reputasi tetap berjalan dan tercatat.',
  },
  {
    mode: 'career',
    name: 'Career',
    about:
      'Ekonomi penuh dengan modal awal. Kalah bila bangkrut, atau bila reputasi di bawah batas terlalu lama sehingga izin operasi dicabut.',
  },
];

export function NewGameScreen() {
  const open = useGameStore((s) => s.newGameOpen);
  const perf = useGameStore((s) => s.perf);
  const [siteId, setSiteId] = useState('surabaya');
  const [mode, setMode] = useState<GameMode>('sandbox');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const fileBusy = useGameStore((s) => s.fileBusy);
  if (!open || perf) return null;

  const load = async () => {
    setError(null);
    setLoadError(await loadFromFile());
  };

  const start = async () => {
    setBusy(true);
    setError(null);
    setLoadError(null);
    try {
      setDesignMode(false);
      setSelectedId(null);
      useGameStore.setState({ screen: null, notices: [] });
      // The seed may come from Math.random() here: only sim/ must be repeatable.
      await startSim({ mapId: siteId, mode, seed: Math.floor(Math.random() * 2 ** 31) });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="screen-backdrop">
      <div className="screen-card" role="dialog" aria-label="Game baru">
        <h1>Game baru</h1>

        <h3>Lokasi</h3>
        <div className="choice-list">
          {SITES.map((site) => (
            <button
              key={site.id}
              type="button"
              className={siteId === site.id ? 'choice selected' : 'choice'}
              aria-pressed={siteId === site.id}
              disabled={!site.ready}
              onClick={() => setSiteId(site.id)}
            >
              <strong>{site.name}</strong>
              <span>{site.about}</span>
            </button>
          ))}
        </div>

        <h3>Mode</h3>
        <div className="choice-list">
          {MODES.map((m) => (
            <button
              key={m.mode}
              type="button"
              className={mode === m.mode ? 'choice selected' : 'choice'}
              aria-pressed={mode === m.mode}
              onClick={() => setMode(m.mode)}
            >
              <strong>{m.name}</strong>
              <span>{m.about}</span>
            </button>
          ))}
        </div>

        {error && <div className="text-danger">Gagal memulai: {error}</div>}
        <button
          type="button"
          className="screen-primary"
          disabled={busy || fileBusy}
          onClick={start}
        >
          {busy ? 'Memulai…' : 'Mulai'}
        </button>

        <div className="screen-or">
          <span>atau</span>
        </div>
        <button
          type="button"
          className="screen-secondary"
          disabled={busy || fileBusy}
          title="Buka file save (.portsave) dari komputer"
          onClick={() => void load()}
        >
          <Icon name="upload" />
          {fileBusy ? 'Membuka…' : 'Lanjutkan dari file save'}
        </button>
        {loadError && (
          <div className="text-danger screen-load-error" role="alert">
            {loadError}
          </div>
        )}
      </div>
    </div>
  );
}
