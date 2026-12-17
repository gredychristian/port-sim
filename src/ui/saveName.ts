// Save file names and limits (docs/architecture.md section 10). Pure, so
// it is tested without the browser.
import type { GameDate } from '../shared/time';

/** The save file extension. */
export const SAVE_EXT = '.portsave';

/** File types the Load picker shows: our saves, and JSON (a renamed save). */
export const SAVE_ACCEPT = `${SAVE_EXT},.json,application/json`;

/** Larger files are refused before reading (a big game is a few MB). */
export const MAX_SAVE_BYTES = 100_000_000;

const pad2 = (n: number) => String(n).padStart(2, '0');

/** "surabaya-2027-03-14.portsave": the site and the game date. */
export function saveFileName(mapId: string, date: GameDate): string {
  const site =
    mapId
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'game';
  return `${site}-${date.year}-${pad2(date.month)}-${pad2(date.day)}${SAVE_EXT}`;
}
