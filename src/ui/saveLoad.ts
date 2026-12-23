// Save and Load buttons (Task 27, docs/architecture.md section 10): the
// top bar and the new game screen call these.
//
// Save: the sim turns the world into JSON (bridge saveGame), and the
// player gets it as a download named by the site and the game date.
// Load: the player picks a file, the sim checks it (version, migrations,
// every field) and replaces the world; the game goes on from there. A bad
// file changes nothing: the running game keeps going, and the reason is
// shown in words the player understands.
import { setDesignMode } from '../bridge/design';
import { setSelectedId } from '../bridge/selection';
import { loadGame, saveGame } from '../bridge/simClient';
import { gameTimeToDate } from '../shared/time';
import { downloadTextFile, openTextFile, type OpenedFile } from '../platform/files';
import { MAX_SAVE_BYTES, SAVE_ACCEPT, saveFileName } from './saveName';
import { pushNotice, setNextTutorial, useGameStore } from './store';
import { TUTORIAL_OFF } from './tutorial';

/** The message of an error from the worker or the browser. */
function messageOf(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e);
  return text || 'Kesalahan yang tidak diketahui.';
}

/** Downloads the running game as a save file. Shows the result as a notification. */
export async function saveToFile(): Promise<void> {
  const { fileBusy, mapId, startDate, gameTime } = useGameStore.getState();
  if (fileBusy || !mapId || !startDate) return;
  useGameStore.setState({ fileBusy: true });
  try {
    const json = await saveGame();
    const name = saveFileName(mapId, gameTimeToDate(gameTime, startDate));
    downloadTextFile(name, json);
    pushNotice({
      tone: 'info',
      title: 'Game disimpan',
      text: `${name}. Buka lagi lewat tombol Load.`,
    });
  } catch (e) {
    pushNotice({ tone: 'danger', title: 'Gagal menyimpan game', text: messageOf(e) });
  } finally {
    useGameStore.setState({ fileBusy: false });
  }
}

/**
 * Lets the player pick a save file and continues the game from it.
 * Resolves null when it worked or the player cancelled, else the reason it
 * failed (the caller shows it).
 */
export async function loadFromFile(): Promise<string | null> {
  if (useGameStore.getState().fileBusy) return null;
  let file: OpenedFile | null;
  try {
    // Not busy while the picker is open: older browsers never say it was closed.
    file = await openTextFile(SAVE_ACCEPT, MAX_SAVE_BYTES);
  } catch (e) {
    return messageOf(e);
  }
  if (!file || useGameStore.getState().fileBusy) return null; // cancelled
  useGameStore.setState({ fileBusy: true });
  try {
    setNextTutorial(TUTORIAL_OFF); // a save file never carries the tutorial (GDD 7.5.3)
    await loadGame(file.text);
    // A new world: leave the design mode, drop the selection and the screens.
    setDesignMode(false);
    setSelectedId(null);
    useGameStore.setState({ screen: null, newGameOpen: false });
    pushNotice({ tone: 'info', title: 'Game dimuat', text: `Lanjut dari ${file.name}.` });
    return null;
  } catch (e) {
    return `Gagal membuka "${file.name}": ${messageOf(e)}`;
  } finally {
    useGameStore.setState({ fileBusy: false });
  }
}

/** loadFromFile for the top bar: a failure is shown as a notification. */
export async function loadFromFileWithNotice(): Promise<void> {
  const error = await loadFromFile();
  if (error) {
    pushNotice({
      tone: 'danger',
      title: 'File save tidak bisa dibuka',
      text: `${error} Game yang sedang berjalan tidak berubah.`,
    });
  }
}
