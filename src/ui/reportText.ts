// The text of the bug report (GDD 7.3.8, ./report.ts copies it): pure, so
// a test can check it without a browser.
import { formatGameClock, formatGameDate, gameTimeToDate } from '../shared/time';
import type { GameStartDate } from '../shared/time';
import type { GameMode } from '../shared/types';
import { siteName } from './sites';

/** What the report says. */
export interface ReportInput {
  version: string; // package.json version
  build: string; // the commit the game was built from
  mapId: string | null; // null: no game yet
  mode: GameMode | null;
  gameTime: number;
  startDate: GameStartDate | null;
  userAgent: string;
  window: { w: number; h: number }; // CSS pixels
  screen: { w: number; h: number };
  pixelRatio: number;
}

const MODE_NAME: Record<GameMode, string> = { sandbox: 'Sandbox', career: 'Career' };

/** The report text: facts first, then room for what happened, then the save file reminder. */
export function reportText(r: ReportInput): string {
  const date = r.startDate ? gameTimeToDate(r.gameTime, r.startDate) : null;
  const playing = r.mapId !== null;
  return [
    'Laporan masalah Port Sim',
    '',
    `Versi game: ${r.version} (build ${r.build})`,
    `Peta: ${playing ? siteName(r.mapId!) : 'belum ada game'}`,
    `Mode: ${playing && r.mode ? MODE_NAME[r.mode] : '-'}`,
    `Tanggal game: ${playing && date ? `${formatGameDate(date)} ${formatGameClock(date)}` : '-'}`,
    `Browser: ${r.userAgent}`,
    `Ukuran layar: jendela ${r.window.w} x ${r.window.h}, layar ${r.screen.w} x ${r.screen.h}, skala ${r.pixelRatio}`,
    '',
    'Apa yang terjadi:',
    '',
    'Langkah sampai masalah muncul:',
    '',
    playing
      ? 'Lampirkan file save (tombol Save di bar atas) agar masalahnya bisa diulang.'
      : 'Bila masalah muncul di dalam game, lampirkan juga file save-nya (tombol Save di bar atas).',
  ].join('\n');
}
