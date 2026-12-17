import { describe, expect, it } from 'vitest';
import {
  SECONDS_PER_DAY,
  SECONDS_PER_HOUR,
  SIM_DT,
  TIME_SCALE,
  addGameMonths,
  formatGameClock,
  formatDuration,
  formatGameDate,
  gameTimeToDate,
  type GameStartDate,
} from './time';

const START: GameStartDate = { year: 2027, month: 1, day: 1, hour: 6, minute: 0 };

describe('time', () => {
  it('uses a fixed 1 second step and 60x scale at 1x', () => {
    expect(SIM_DT).toBe(1);
    expect(TIME_SCALE).toBe(60);
    // 1 game day = 24 real minutes at 1x (GDD 3.2).
    expect(SECONDS_PER_DAY / TIME_SCALE / 60).toBe(24);
  });

  it('returns the start date at gameTime 0', () => {
    expect(gameTimeToDate(0, START)).toEqual({
      year: 2027,
      month: 1,
      day: 1,
      hour: 6,
      minute: 0,
      second: 0,
    });
  });

  it('adds game seconds to the start date', () => {
    const d = gameTimeToDate(90 * 60 + 5, START);
    expect([d.hour, d.minute, d.second]).toEqual([7, 30, 5]);
  });

  it('rolls over days, months and years', () => {
    // 18 hours after 06:00 on 1 Jan is midnight on 2 Jan.
    expect(gameTimeToDate(18 * SECONDS_PER_HOUR, START)).toMatchObject({ day: 2, hour: 0 });
    // 31 days later is 1 Feb.
    expect(gameTimeToDate(31 * SECONDS_PER_DAY, START)).toMatchObject({ month: 2, day: 1 });
    // 2027 is not a leap year: 365 days later is 1 Jan 2028.
    expect(gameTimeToDate(365 * SECONDS_PER_DAY, START)).toMatchObject({
      year: 2028,
      month: 1,
      day: 1,
    });
  });

  it('formats date and clock for the HUD', () => {
    const d = gameTimeToDate(31 * SECONDS_PER_DAY + 3 * SECONDS_PER_HOUR + 5 * 60, START);
    expect(formatGameDate(d)).toBe('1 Feb 2027');
    expect(formatGameClock(d)).toBe('09:05');
    expect(formatGameDate(gameTimeToDate(150 * SECONDS_PER_DAY, START))).toBe('31 Mei 2027');
  });

  it('formats a length of game time as hours and minutes', () => {
    expect(formatDuration(0)).toBe('0 j 00 m');
    expect(formatDuration(59)).toBe('0 j 00 m');
    expect(formatDuration(5 * 3600 + 7 * 60 + 30)).toBe('5 j 07 m');
    expect(formatDuration(24 * 3600)).toBe('24 j 00 m');
    expect(formatDuration(-10)).toBe('0 j 00 m');
  });

  it('adds calendar months, keeping the day and the clock', () => {
    expect(addGameMonths(0, 1, START)).toBe(31 * SECONDS_PER_DAY); // 1 Jan -> 1 Feb
    expect(addGameMonths(0, 3, START)).toBe((31 + 28 + 31) * SECONDS_PER_DAY); // -> 1 Apr
    const jan15 = 14 * SECONDS_PER_DAY + 4 * SECONDS_PER_HOUR; // 15 Jan 10:00
    expect(gameTimeToDate(addGameMonths(jan15, 1, START), START)).toMatchObject({
      month: 2,
      day: 15,
      hour: 10,
    });
    // 31 Jan + 1 month: February has no 31st, so its last day.
    const jan31 = 30 * SECONDS_PER_DAY;
    expect(gameTimeToDate(addGameMonths(jan31, 1, START), START)).toMatchObject({
      month: 2,
      day: 28,
    });
    // Across the year: 1 Dec 2027 + 2 months = 1 Feb 2028.
    const dec1 = addGameMonths(0, 11, START);
    expect(gameTimeToDate(addGameMonths(dec1, 2, START), START)).toMatchObject({
      year: 2028,
      month: 2,
      day: 1,
    });
  });
});
