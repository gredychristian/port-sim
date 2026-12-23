// Time constants and game date formatting (docs/architecture.md section 6, GDD 3.2).
//
// gameTime is a whole number of game seconds since the game started. It is
// never a Date. To show a date, add gameTime to the start date from
// rules.json. Dates are computed in UTC so the result is the same on every
// computer, whatever its time zone.

/** Game seconds per sim step. The step is fixed so results are the same on any computer. */
export const SIM_DT = 1;

/**
 * Real milliseconds between the worker's loop ticks, and so between
 * snapshots (20 Hz). Here so the render's drawing clock uses the same number.
 */
export const TICK_MS = 50;

export const SECONDS_PER_MINUTE = 60;
export const SECONDS_PER_HOUR = 3600;
export const SECONDS_PER_DAY = 86400;

/** Game start moment, as written in rules.json. month is 1..12. */
export interface GameStartDate {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

/** A calendar moment in the game. month is 1..12. */
export interface GameDate {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

/** Converts gameTime (game seconds since start) to a calendar date. */
export function gameTimeToDate(gameTime: number, start: GameStartDate): GameDate {
  const startMs = Date.UTC(start.year, start.month - 1, start.day, start.hour, start.minute);
  const d = new Date(startMs + Math.floor(gameTime) * 1000);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: d.getUTCSeconds(),
  };
}

/**
 * gameTime the same calendar moment `months` game months after gameTime,
 * e.g. 15 Jan 10:00 + 1 month = 15 Feb 10:00. A day past the end of the
 * target month becomes its last day (31 Jan + 1 month = 28 Feb).
 */
export function addGameMonths(gameTime: number, months: number, start: GameStartDate): number {
  const startMs = Date.UTC(start.year, start.month - 1, start.day, start.hour, start.minute);
  const d = new Date(startMs + Math.floor(gameTime) * 1000);
  const monthIndex = d.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), monthIndex + 1, 0)).getUTCDate();
  const target = Date.UTC(
    d.getUTCFullYear(),
    monthIndex,
    Math.min(d.getUTCDate(), lastDay),
    d.getUTCHours(),
    d.getUTCMinutes(),
    d.getUTCSeconds(),
  );
  return (target - startMs) / 1000;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

const pad2 = (n: number) => String(n).padStart(2, '0');

/** Date for the HUD, e.g. "1 Jan 2027". */
export function formatGameDate(date: GameDate): string {
  return `${date.day} ${MONTHS[date.month - 1]} ${date.year}`;
}

/** A length of game time for panels, e.g. "5 j 07 m" (hours and minutes, seconds dropped). */
export function formatDuration(seconds: number): string {
  const minutes = Math.floor(Math.max(0, seconds) / SECONDS_PER_MINUTE);
  return `${Math.floor(minutes / 60)} j ${pad2(minutes % 60)} m`;
}

/** Clock for the HUD, e.g. "06:00". */
export function formatGameClock(date: GameDate): string {
  return `${pad2(date.hour)}:${pad2(date.minute)}`;
}
