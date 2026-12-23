// New game screen (GDD 2.4, Task 23): pick the site and the mode, then
// start; or continue a game from a save file (Task 27, ../saveLoad.ts), or
// from the browser's autosave (GDD 8.3.3, ../autosave.ts) when there is one.
// "Laporkan masalah" copies the facts of a bug report (GDD 7.3.8, ../report.ts).
// The Tutorial switch (GDD 7.5.2, on by default) sits above the how-to on
// the right; while it is on, the how-to keeps only the camera and time.
// Everything fits at 1366 x 768, also with the Lanjutkan button: the site
// and mode choices stand side by side.
// Shown when the page opens (not in the perf test, ?perf=1) and after a
// lost Career game. Starting asks the sim for a new world: the old one,
// if any, is replaced.
import { useEffect, useState } from 'react';
import { setDesignMode } from '../../bridge/design';
import { setSelectedId } from '../../bridge/selection';
import { startSim } from '../../bridge/simClient';
import { readAutosaveInfo, type AutosaveInfo } from '../../platform/autosave';
import { formatGameClock, formatGameDate, gameTimeToDate } from '../../shared/time';
import type { GameMode } from '../../shared/types';
import { Icon } from '../icons';
import { continueAutosave } from '../autosave';
import { copyReport, type ReportResult } from '../report';
import { SITES, siteName } from '../sites';
import { loadFromFile } from '../saveLoad';
import { setNextTutorial, useGameStore } from '../store';
import { TUTORIAL_NEW, TUTORIAL_OFF } from '../tutorial';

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

/** The camera and time keys: all the how-to says while the tutorial is on. */
function ControlsHelp() {
  return (
    <ul className="howto-keys">
      <li>
        <strong>Kamera.</strong> Seret klik kiri untuk geser, klik tengah untuk putar, scroll untuk
        zoom.
      </li>
      <li>
        <strong>Waktu.</strong> <kbd>Spasi</kbd> pause, <kbd>1</kbd> sampai <kbd>4</kbd> kecepatan
        1x, 60x (bawaan), 300x, 1200x.
      </li>
    </ul>
  );
}

/** The tutorial switch (GDD 7.5.2). */
function TutorialSwitch(props: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={props.on}
      className="tutorial-switch"
      onClick={() => props.onChange(!props.on)}
    >
      <span className="tutorial-switch-text">
        <strong>Tutorial</strong>
        <span>
          Dipandu langkah demi langkah sampai kapal pertama selesai dilayani. Cocok untuk pemain
          baru.
        </span>
      </span>
      <span className="switch-track" aria-hidden>
        <span className="switch-thumb" />
      </span>
    </button>
  );
}

/** Short how-to beside the choices (Task 29): the first screen a friend sees. */
function HowToPlay({ tutorial }: { tutorial: boolean }) {
  if (tutorial) {
    return (
      <div className="howto" aria-label="Cara bermain">
        <h3>Cara bermain</h3>
        <ControlsHelp />
        <p className="muted">Kartu tutorial di layar memandu sisanya.</p>
      </div>
    );
  }
  return (
    <div className="howto" aria-label="Cara bermain">
      <h3>Cara bermain</h3>
      <ol>
        <li>
          <strong>Bangun.</strong> Tekan <kbd>B</kbd> untuk mode desain. Gambar dermaga di garis
          pantai, container yard impor dan ekspor, gate, dan jalan dari jalan kota. Tekan Setujui.
        </li>
        <li>
          <strong>Beli alat.</strong> Di layar Alat: HMC, alat yard, truk, dan tugboat. Setelah
          tiba, klik alatnya dan tugaskan ke dermaga, container yard, atau pool.
        </li>
        <li>
          <strong>Layani kapal.</strong> Terima tawaran di layar Kontrak. Kapal yang tiba di
          anchorage dijemput tugboat secara otomatis. Klik kapalnya untuk melihat statusnya.
        </li>
        <li>
          <strong>Waktu.</strong> <kbd>Spasi</kbd> pause, <kbd>1</kbd> sampai <kbd>4</kbd> kecepatan
          1x (waktu nyata), 60x (bawaan), 300x, 1200x. Kecepatan kembali ke 60x saat ada kapal
          datang, kontrak baru, atau alat rusak.
        </li>
      </ol>
      <p className="muted">
        Kartu Langkah awal di kiri layar menuntun sampai kapal pertama. Kamera: seret klik kiri
        untuk geser, klik tengah untuk putar, scroll untuk zoom.
      </p>
    </div>
  );
}

/** Site and game date of an autosave, e.g. "Surabaya, 12 Mar 2027 08:00". */
function autosaveLabel(info: AutosaveInfo): string {
  const site = siteName(info.mapId);
  const date = gameTimeToDate(info.gameTime, info.startDate);
  return `${site}, ${formatGameDate(date)} ${formatGameClock(date)}`;
}

export function NewGameScreen() {
  const open = useGameStore((s) => s.newGameOpen);
  const perf = useGameStore((s) => s.perf);
  const [siteId, setSiteId] = useState('surabaya');
  const [mode, setMode] = useState<GameMode>('sandbox');
  const [tutorial, setTutorial] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const fileBusy = useGameStore((s) => s.fileBusy);
  const [autosaved, setAutosaved] = useState<AutosaveInfo | null>(null);
  const [reported, setReported] = useState<ReportResult | null>(null);
  useEffect(() => {
    if (!open || perf) return;
    let live = true;
    // No autosave, or the browser cannot store one: no Lanjutkan button.
    readAutosaveInfo().then(
      (info) => live && setAutosaved(info),
      () => live && setAutosaved(null),
    );
    return () => {
      live = false;
    };
  }, [open, perf]);
  if (!open || perf) return null;

  const resume = async () => {
    setError(null);
    setLoadError(await continueAutosave());
  };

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
      setNextTutorial(tutorial ? TUTORIAL_NEW : TUTORIAL_OFF);
      // The seed may come from Math.random() here: only sim/ must be repeatable.
      await startSim({ mapId: siteId, mode, seed: Math.floor(Math.random() * 2 ** 31) });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="screen-backdrop start-backdrop">
      <div className="screen-card new-game" role="dialog" aria-label="Game baru">
        <div className="new-game-main">
          <div className="new-game-head">
            <button
              type="button"
              className="close-button"
              title="Kembali ke menu utama"
              aria-label="Kembali ke menu utama"
              onClick={() => useGameStore.setState({ startStage: 'title' })}
            >
              <Icon name="chevronLeft" />
            </button>
            <h1>Game baru</h1>
          </div>

          {autosaved && (
            <>
              <button
                type="button"
                className="screen-primary"
                disabled={busy || fileBusy}
                title="Lanjutkan game dari autosave terakhir di browser ini"
                onClick={() => void resume()}
              >
                Lanjutkan: {autosaveLabel(autosaved)}
              </button>
              <div className="screen-or">
                <span>atau mulai baru</span>
              </div>
            </>
          )}

          <h3>Lokasi</h3>
          <div className="choice-list choice-row">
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
          <div className="choice-list choice-row">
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

          <button
            type="button"
            className="screen-report"
            title="Salin info game dan browser ke clipboard untuk laporan. Tidak ada yang dikirim."
            onClick={() => void copyReport().then(setReported)}
          >
            <Icon name="flag" />
            Laporkan masalah
          </button>
          {reported && (
            <div
              className={
                reported.ok ? 'muted screen-report-note' : 'text-danger screen-report-note'
              }
              role="status"
            >
              {reported.text}
            </div>
          )}
        </div>
        <aside className="new-game-side">
          <TutorialSwitch on={tutorial} onChange={setTutorial} />
          <HowToPlay tutorial={tutorial} />
        </aside>
      </div>
    </div>
  );
}
