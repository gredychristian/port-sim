import { describe, expect, it } from 'vitest';
import { addGameMonths, SECONDS_PER_HOUR } from '../../shared/time';
import type { RulesData, WeatherState } from '../../shared/types';
import rulesJson from '../../data/rules.json';
import { Rng } from '../rng';
import {
  berthedShip,
  equippedTerminal,
  incomingShip,
  runUntil,
  seaWorld,
  setWeather,
} from '../testing/terminal';
import { createWorld, type World } from '../world';
import {
  cranesStopped,
  devStormSoon,
  isWetSeason,
  newWeather,
  rollSpell,
  stopsCranes,
  towsStopped,
  tugSpeedFactor,
  weather,
  weatherSeed,
  weatherView,
} from './weather';

const rules: RulesData = rulesJson;
const R = rules.weather;
const H = SECONDS_PER_HOUR;
const STATES: WeatherState[] = ['calm', 'rain', 'windy', 'storm'];

/** gameTime of the 15th of the month `months` months after the game start (1 Jan 2027). */
const midMonth = (months: number) => addGameMonths(14 * 24 * H, months, rules.startDate);

/**
 * Rolls `count` spells one after another, all in the season of gameTime
 * `at`: the share of time in each kind of weather, and the pairs (from ->
 * to) that came up.
 */
function chain(seed: number, at: number, count: number) {
  const rng = new Rng(seed);
  const time: Record<WeatherState, number> = { calm: 0, rain: 0, windy: 0, storm: 0 };
  const pairs = new Set<string>();
  let state: WeatherState = 'calm';
  let total = 0;
  for (let i = 0; i < count; i++) {
    const spell = rollSpell(rng, state, at);
    pairs.add(`${state}>${spell.state}`);
    time[spell.state] += spell.durationS;
    total += spell.durationS;
    state = spell.state;
  }
  const share = Object.fromEntries(STATES.map((s) => [s, time[s] / total])) as Record<
    WeatherState,
    number
  >;
  return { share, pairs, total };
}

/** Steps only the weather from spell to spell until gameTime `end`. */
function weatherUntil(w: World, end: number): void {
  while (w.gameTime < end) {
    w.gameTime = Math.min(end, w.weather.until);
    weather(w, 1);
  }
}

describe('seasons', () => {
  it('has the rainy season from November to April', () => {
    // The game starts on 1 January.
    expect(isWetSeason(0)).toBe(true);
    expect(isWetSeason(midMonth(3))).toBe(true); // April
    expect(isWetSeason(midMonth(4))).toBe(false); // May
    expect(isWetSeason(midMonth(6))).toBe(false); // July
    expect(isWetSeason(midMonth(9))).toBe(false); // October
    expect(isWetSeason(midMonth(10))).toBe(true); // November
  });
});

describe('weather chances per season (fixed seed)', () => {
  const wet = chain(24, midMonth(0), 20_000); // January
  const dry = chain(24, midMonth(6), 20_000); // July

  it('storms much more often in the rainy season', () => {
    expect(wet.share.storm).toBeGreaterThan(0.025);
    expect(dry.share.storm).toBeLessThan(0.01);
    expect(wet.share.storm).toBeGreaterThan(dry.share.storm * 8);
    // Rain and strong wind too; the dry season is mostly clear.
    expect(wet.share.rain).toBeGreaterThan(dry.share.rain * 2);
    expect(wet.share.windy).toBeGreaterThan(dry.share.windy);
    expect(dry.share.calm).toBeGreaterThan(0.85);
    expect(wet.share.calm).toBeLessThan(dry.share.calm - 0.1);
  });

  it('never brings a storm straight out of a clear sky, nor clears straight after one', () => {
    for (const { pairs } of [wet, dry]) {
      expect(pairs.has('calm>storm')).toBe(false);
      expect(pairs.has('storm>calm')).toBe(false);
      expect(pairs.has('rain>storm')).toBe(true);
      expect(pairs.has('windy>storm')).toBe(true);
    }
  });

  it('rolls the wind and the length in the ranges of rules.json, whole m/s and minutes', () => {
    const rng = new Rng(5);
    for (let i = 0; i < 2_000; i++) {
      const from = STATES[i % 4]!;
      const at = i % 2 === 0 ? midMonth(0) : midMonth(6);
      const s = rollSpell(rng, from, at);
      const season = isWetSeason(at) ? R.wet : R.dry;
      expect(Number.isInteger(s.windMs)).toBe(true);
      expect(s.windMs).toBeGreaterThanOrEqual(R.windMs[s.state].min);
      expect(s.windMs).toBeLessThanOrEqual(R.windMs[s.state].max);
      expect(s.durationS % 60).toBe(0);
      expect(s.durationS).toBeGreaterThanOrEqual(season.durationH[s.state].min * H);
      expect(s.durationS).toBeLessThanOrEqual(season.durationH[s.state].max * H);
    }
  });

  it('always stops the cranes in a storm, and only sometimes in strong wind', () => {
    expect(stopsCranes(R.windMs.storm.min)).toBe(true);
    expect(stopsCranes(R.windMs.windy.max)).toBe(true);
    expect(stopsCranes(R.windMs.windy.min)).toBe(false);
    expect(stopsCranes(R.windMs.rain.max)).toBe(false);
  });
});

describe('a new game', () => {
  it('starts clear, with no strong wind or storm in the calm start', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const w = createWorld({ mapId: 'none', mode: 'sandbox', seed });
      expect(w.weather.state).toBe('calm');
      let firstRough: number | null = null;
      const end = 30 * 24 * H;
      while (w.gameTime < end && firstRough === null) {
        w.gameTime = w.weather.until;
        weather(w, 1);
        if (w.weather.state === 'windy' || w.weather.state === 'storm')
          firstRough = w.weather.since;
      }
      if (firstRough !== null) expect(firstRough).toBeGreaterThanOrEqual(R.calmStartH * H);
    }
  });

  it('gets the same weather from the same seed, whatever the other random numbers do', () => {
    const a = createWorld({ mapId: 'none', mode: 'sandbox', seed: 99 });
    const b = createWorld({ mapId: 'none', mode: 'sandbox', seed: 99 });
    for (let i = 0; i < 1_000; i++) b.rng.next(); // other systems draw numbers
    const rngBefore = a.rng.getState();
    weatherUntil(a, 60 * 24 * H);
    weatherUntil(b, 60 * 24 * H);
    expect(a.weather).toEqual(b.weather);
    expect(a.weatherRng.getState()).toBe(b.weatherRng.getState());
    // The weather never draws from the game's main random numbers.
    expect(a.rng.getState()).toBe(rngBefore);
    expect(newWeather(new Rng(weatherSeed(99)))).toEqual(
      createWorld({ mapId: 'none', mode: 'sandbox', seed: 99 }).weather,
    );
  });
});

describe('changes and warnings', () => {
  it('sends weatherChanged when the weather turns, and the warning warnAheadH before a storm', () => {
    const w = seaWorld();
    w.weather = {
      state: 'rain',
      windMs: 8,
      since: 0,
      until: 10 * H,
      next: { state: 'storm', windMs: 28, durationS: 4 * H },
      warned: false,
    };
    const events = () => w.events.splice(0).filter((e) => e.type.startsWith('weather'));

    w.gameTime = 10 * H - R.warnAheadH * H - 1;
    weather(w, 1);
    expect(events()).toEqual([]);
    expect(weatherView(w).forecast).toBeNull();

    w.gameTime += 1;
    weather(w, 1);
    expect(events()).toEqual([{ type: 'weatherWarning', state: 'storm', windMs: 28, at: 10 * H }]);
    expect(weatherView(w).forecast).toEqual({
      state: 'storm',
      windMs: 28,
      at: 10 * H,
      cranesStop: true,
      towsStop: true,
    });
    w.gameTime += 60;
    weather(w, 1);
    expect(events()).toEqual([]); // once

    w.gameTime = 10 * H;
    weather(w, 1);
    expect(events()).toEqual([{ type: 'weatherChanged', state: 'storm' }]);
    expect(w.weather).toMatchObject({ state: 'storm', windMs: 28, since: 10 * H, until: 14 * H });
    expect(cranesStopped(w)).toBe(true);
    expect(towsStopped(w)).toBe(true);
    expect(tugSpeedFactor(w)).toBe(R.tugSlowFactor);
    // After a storm: never straight to clear.
    expect(['rain', 'windy']).toContain(w.weather.next.state);
  });

  it('does not warn about weather that leaves the cranes working', () => {
    const w = seaWorld();
    w.weather = {
      state: 'calm',
      windMs: 3,
      since: 0,
      until: 10 * H,
      next: { state: 'rain', windMs: 9, durationS: 4 * H },
      warned: false,
    };
    w.gameTime = 9 * H;
    weather(w, 1);
    expect(w.events.filter((e) => e.type === 'weatherWarning')).toEqual([]);
    expect(weatherView(w).forecast).toMatchObject({ state: 'rain', cranesStop: false });
  });

  it('dev tool: a storm in one hour, warned at once', () => {
    const w = seaWorld();
    w.gameTime = 3 * H;
    devStormSoon(w);
    weather(w, 1);
    expect(w.events).toContainEqual({
      type: 'weatherWarning',
      state: 'storm',
      windMs: R.windMs.storm.max,
      at: 4 * H,
    });
  });
});

describe('time held by the weather', () => {
  it('counts a ship at anchor while no tow may start, not in lighter wind', () => {
    const w = seaWorld();
    const ship = incomingShip(w, 0);
    runUntil(w, () => ship.state === 'anchored');
    setWeather(w, 'windy', R.craneMaxWindMs + 1, 1); // cranes stop, tows still go
    for (let i = 0; i < 100; i++) weather(w, 1);
    expect(ship.weatherS ?? 0).toBe(0);
    setWeather(w, 'storm', R.tugMaxWindMs + 1, 1);
    for (let i = 0; i < 100; i++) weather(w, 1);
    expect(ship.weatherS).toBe(100);
  });

  it('counts a berthed ship with work left while its cranes stand still', () => {
    const { w } = equippedTerminal(1);
    const ship = berthedShip(w, 4);
    setWeather(w, 'windy', R.craneMaxWindMs + 1, 1);
    for (let i = 0; i < 50; i++) weather(w, 1);
    expect(ship.weatherS).toBe(50);
  });
});
