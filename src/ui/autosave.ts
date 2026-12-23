// Autosave (GDD 8.3.3): the running game is saved to the browser's one
// autosave slot (platform/autosave.ts) every 2 real minutes and when the
// tab is hidden (switched away from, minimized, or about to close). The
// new game screen offers to continue from it (continueAutosave). The
// autosave's summary also keeps the tutorial (GDD 7.5.3), so it goes on too.
// While a game runs, closing the tab first asks the player (the browser's
// own warning).
//
// An autosave that fails never stops the game: it is shown once as a
// notification, and tried again at the next turn.
import { setDesignMode } from '../bridge/design';
import { setSelectedId } from '../bridge/selection';
import { loadGame, saveGame } from '../bridge/simClient';
import { readAutosave, readAutosaveInfo, writeAutosave } from '../platform/autosave';
import { pushNotice, setNextTutorial, useGameStore } from './store';
import { tutorialFromAutosave } from './tutorial';

/** Real milliseconds between autosaves. */
export const AUTOSAVE_EVERY_MS = 2 * 60 * 1000;

let started = false;
let saving = false;
let warned = false; // the last autosave failed and the player was told

/** True while a game runs (not the new game screen, not the perf test). */
function gameRunning(): boolean {
  const s = useGameStore.getState();
  return s.mapId !== null && s.startDate !== null && !s.newGameOpen && !s.perf;
}

/** Saves the running game to the autosave slot. Never throws. */
export async function autosave(): Promise<void> {
  const s = useGameStore.getState();
  if (saving || s.fileBusy || !gameRunning() || !s.mapId || !s.startDate) return;
  saving = true;
  try {
    const { mapId, startDate, gameTime } = s;
    const json = await saveGame();
    // The tutorial as it is when the save text is ready (the player may have read a card meanwhile).
    const { active, seen } = useGameStore.getState().tutorial;
    await writeAutosave(json, {
      mapId,
      startDate,
      gameTime,
      savedAt: Date.now(),
      tutorial: { active, seen: [...seen] },
    });
    warned = false;
  } catch (e) {
    if (!warned) {
      warned = true;
      pushNotice({
        tone: 'warning',
        title: 'Autosave gagal',
        text: `${e instanceof Error ? e.message : String(e)} Game tetap berjalan. Simpan manual lewat tombol Save.`,
      });
    }
  } finally {
    saving = false;
  }
}

/** Starts the autosave timer, the save when the tab is hidden, and the warning on close. Once. */
export function startAutosave(): void {
  if (started) return;
  started = true;
  window.setInterval(() => void autosave(), AUTOSAVE_EVERY_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void autosave();
  });
  window.addEventListener('beforeunload', (e) => {
    if (!gameRunning()) return;
    // The browser shows its own question ("Leave site?"); the text cannot be set.
    e.preventDefault();
    e.returnValue = '';
  });
}

/**
 * Continues the game from the autosave. Resolves null when it worked, else
 * the reason it failed (the caller shows it).
 */
export async function continueAutosave(): Promise<string | null> {
  if (useGameStore.getState().fileBusy) return null;
  useGameStore.setState({ fileBusy: true });
  try {
    const json = await readAutosave();
    if (!json) return 'Autosave tidak ditemukan.';
    // The tutorial goes on where it was; an older autosave has none: off.
    const info = await readAutosaveInfo().catch(() => null);
    setNextTutorial(tutorialFromAutosave(info));
    await loadGame(json);
    // A new world: leave the design mode, drop the selection and the screens.
    setDesignMode(false);
    setSelectedId(null);
    useGameStore.setState({ screen: null, newGameOpen: false });
    pushNotice({ tone: 'info', title: 'Game dilanjutkan', text: 'Lanjut dari autosave terakhir.' });
    return null;
  } catch (e) {
    return `Autosave tidak bisa dibuka: ${e instanceof Error ? e.message : String(e)}`;
  } finally {
    useGameStore.setState({ fileBusy: false });
  }
}
