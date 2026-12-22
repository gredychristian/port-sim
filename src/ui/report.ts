// "Laporkan masalah" (GDD 7.3.8): for testers. Copies what helps to find a
// problem to the clipboard: the game version and build, the site, the
// mode, the game date, the browser, and the screen size, with a reminder
// to attach a save file. Nothing is sent anywhere: the tester pastes it
// into a message themselves. The new game screen and the top bar have the
// button.
import { reportText } from './reportText';
import { useGameStore } from './store';

/** The report of the game running now, in this browser. */
export function currentReport(): string {
  const s = useGameStore.getState();
  return reportText({
    version: __APP_VERSION__,
    build: __APP_BUILD__,
    mapId: s.newGameOpen ? null : s.mapId,
    mode: s.newGameOpen ? null : s.mode,
    gameTime: s.gameTime,
    startDate: s.startDate,
    userAgent: navigator.userAgent,
    window: { w: window.innerWidth, h: window.innerHeight },
    screen: { w: window.screen.width, h: window.screen.height },
    pixelRatio: Math.round(window.devicePixelRatio * 100) / 100,
  });
}

/** Puts text on the clipboard. False when the browser refuses. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Older browsers, or a page not served over https: the old way.
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    let ok: boolean;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }
}

/** The message shown after the copy, for the top bar notice and the new game screen. */
export interface ReportResult {
  ok: boolean;
  text: string;
}

/** Copies the report of the game running now. */
export async function copyReport(): Promise<ReportResult> {
  const ok = await copyText(currentReport());
  return ok
    ? {
        ok,
        text: 'Info game disalin. Tempel di pesan laporan, tulis apa yang terjadi, dan lampirkan file save (tombol Save). Tidak ada yang dikirim otomatis.',
      }
    : {
        ok,
        text: 'Browser menolak menyalin ke clipboard. Tulis versi game, peta, dan browser secara manual, lalu lampirkan file save.',
      };
}
