// System: seasonal weather (GDD 5.5, Task 24).
//
// The weather comes in spells: clear (calm), rain, strong wind (windy), or
// a storm, each with its wind (whole m/s) and how long it lasts. The next
// spell is rolled as soon as one starts, so the game knows it ahead: the
// HUD shows it as a forecast, and a weatherWarning comes warnAheadH game
// hours before weather that stops the cranes.
//
// It only comes when it makes sense (GDD 5.5.1), all in rules.json weather:
// - the rainy season (wetMonths, November to April) has more rain, wind,
//   and storms, and shorter clear spells; the dry season has few storms;
// - a storm never comes straight out of a clear sky: only after rain or
//   strong wind (a kind missing from a `next` list never follows it);
// - a new game has no strong wind and no storm for calmStartH game hours.
//
// What the wind does (read by the other systems through the helpers here):
// - above craneMaxWindMs the HMCs stop (systems/cranes.ts): a lift under
//   way is finished and a container in the crane's hands is put down,
//   then nothing new starts until the wind drops;
// - above tugSlowWindMs tugboats, and the ships they tow, sail slower;
// - above tugMaxWindMs no tow starts (systems/tugs.ts): the tugboat waits
//   beside the ship; a carrier does not start berthing (systems/deliveries.ts).
//
// The time a ship is held in port by the weather (at anchor while no tow
// may start, berthed while its cranes stand still) adds up in
// ship.weatherS, and goes into its contract record (systems/contracts.ts).
// It counts toward the SLA like any other delay, so a storm can make a
// contract late and lower the reputation (systems/reputation.ts).
//
// The weather draws its own random numbers (World.weatherRng, seeded from
// the game seed): the same seed always gives the same weather, whatever
// the player does, and it never shifts the numbers of the other systems.
// Runs first in stepWorld (docs/architecture.md section 6).
import type { WeatherView } from '../../shared/protocol';
import type {
  RulesData,
  WeatherNow,
  WeatherRules,
  WeatherSpell,
  WeatherState,
} from '../../shared/types';
import { gameTimeToDate, SECONDS_PER_HOUR } from '../../shared/time';
import rulesJson from '../../data/rules.json';
import { shipsAtWork } from '../cargo';
import { Rng } from '../rng';
import type { World } from '../world';

const rules: RulesData = rulesJson;
const R: WeatherRules = rules.weather;

const WARN_AHEAD_S = Math.round(R.warnAheadH * SECONDS_PER_HOUR);
const CALM_START_S = Math.round(R.calmStartH * SECONDS_PER_HOUR);

/** Kinds of weather that never come in the calm start of a new game. */
const ROUGH: readonly WeatherState[] = ['windy', 'storm'];

/** Seed of the weather's own random numbers, from the game seed. */
export function weatherSeed(seed: number): number {
  return (seed ^ 0x9e3779b9) >>> 0;
}

/** True when gameTime falls in the rainy season (rules.json weather.wetMonths). */
export function isWetSeason(gameTime: number): boolean {
  return R.wetMonths.includes(gameTimeToDate(gameTime, rules.startDate).month);
}

/** The HMCs stop in this wind (m/s). */
export function stopsCranes(windMs: number): boolean {
  return windMs > R.craneMaxWindMs;
}

/** No tow starts in this wind (m/s). */
export function stopsTows(windMs: number): boolean {
  return windMs > R.tugMaxWindMs;
}

/** The HMCs stand still now. */
export function cranesStopped(w: World): boolean {
  return stopsCranes(w.weather.windMs);
}

/** No tow may start now. */
export function towsStopped(w: World): boolean {
  return stopsTows(w.weather.windMs);
}

/** Speed of tugboats and the ships they tow now, as a part of their normal speed. */
export function tugSpeedFactor(w: World): number {
  return w.weather.windMs > R.tugSlowWindMs ? R.tugSlowFactor : 1;
}

/** A whole number in [range.min, range.max]. */
function wholeIn(rng: Rng, range: { min: number; max: number }): number {
  return range.min + rng.int(0, range.max - range.min + 1);
}

/** Game seconds in [min, max] hours, in whole minutes. */
function lengthIn(rng: Rng, hours: { min: number; max: number }): number {
  const h = hours.min + rng.next() * (hours.max - hours.min);
  return Math.max(60, Math.round((h * SECONDS_PER_HOUR) / 60) * 60);
}

/**
 * The spell that follows weather `from`, starting at gameTime startAt: by
 * the weights of the season at that time, without strong wind or storm in
 * the calm start of a game. Three random numbers.
 */
export function rollSpell(rng: Rng, from: WeatherState, startAt: number): WeatherSpell {
  const season = isWetSeason(startAt) ? R.wet : R.dry;
  const early = startAt < CALM_START_S;
  const choices = (Object.entries(season.next[from]) as [WeatherState, number][]).filter(
    ([s, weight]) => weight > 0 && !(early && ROUGH.includes(s)),
  );
  const total = choices.reduce((sum, [, weight]) => sum + weight, 0);
  let pick = rng.next() * total;
  let state: WeatherState = choices.length > 0 ? choices[choices.length - 1]![0] : 'calm';
  for (const [s, weight] of choices) {
    if (pick < weight) {
      state = s;
      break;
    }
    pick -= weight;
  }
  return {
    state,
    windMs: wholeIn(rng, R.windMs[state]),
    durationS: lengthIn(rng, season.durationH[state]),
  };
}

/** The weather of a new game: a clear spell from gameTime 0, and the one after it. */
export function newWeather(rng: Rng): WeatherNow {
  const season = isWetSeason(0) ? R.wet : R.dry;
  const windMs = wholeIn(rng, R.windMs.calm);
  const until = lengthIn(rng, season.durationH.calm);
  return {
    state: 'calm',
    windMs,
    since: 0,
    until,
    next: rollSpell(rng, 'calm', until),
    warned: false,
  };
}

/** One step: the next spell when this one ends, the warning, and the time ships are held. */
export function weather(w: World, dt: number): void {
  const now = w.weather;
  while (w.gameTime >= now.until) {
    const before = now.state;
    const spell = now.next;
    now.state = spell.state;
    now.windMs = spell.windMs;
    now.since = now.until;
    now.until = now.since + spell.durationS;
    now.next = rollSpell(w.weatherRng, spell.state, now.until);
    now.warned = false;
    if (spell.state !== before) w.events.push({ type: 'weatherChanged', state: spell.state });
  }
  // Warn once, warnAheadH before weather that stops the cranes (not while they already stand still).
  if (
    !now.warned &&
    w.gameTime >= now.until - WARN_AHEAD_S &&
    stopsCranes(now.next.windMs) &&
    !stopsCranes(now.windMs)
  ) {
    now.warned = true;
    w.events.push({
      type: 'weatherWarning',
      state: now.next.state,
      windMs: now.next.windMs,
      at: now.until,
    });
  }
  countHeld(w, dt);
}

/**
 * Adds dt to ship.weatherS of each ship the weather holds now: at anchor
 * while no tow may start, berthed with work left while the cranes stand
 * still, berthed and done while no tow may start. Not carriers (no contract).
 */
function countHeld(w: World, dt: number): void {
  const cranes = cranesStopped(w);
  const tows = towsStopped(w);
  if (!cranes && !tows) return;
  let atWork: Set<number> | null = null;
  for (const ship of w.ships) {
    if (ship.cargo) continue;
    let held = false;
    if (ship.state === 'anchored') held = tows;
    else if (ship.state === 'berthed') {
      atWork ??= shipsAtWork(w);
      held = atWork.has(ship.id) ? cranes : tows;
    }
    if (held) ship.weatherS = (ship.weatherS ?? 0) + dt;
  }
}

/** The weather for the HUD: now, what it stops, and the forecast in the warning window. */
export function weatherView(w: World): WeatherView {
  const n = w.weather;
  const soon = w.gameTime >= n.until - WARN_AHEAD_S;
  return {
    state: n.state,
    windMs: n.windMs,
    until: n.until,
    cranesStopped: stopsCranes(n.windMs),
    towsStopped: stopsTows(n.windMs),
    tugsSlowed: n.windMs > R.tugSlowWindMs,
    forecast: soon
      ? {
          state: n.next.state,
          windMs: n.next.windMs,
          at: n.until,
          cranesStop: stopsCranes(n.next.windMs),
          towsStop: stopsTows(n.next.windMs),
        }
      : null,
  };
}

/** Dev tool: a storm in one game hour (the warning comes at once), lasting four. */
export function devStormSoon(w: World): void {
  const n = w.weather;
  n.until = w.gameTime + SECONDS_PER_HOUR;
  n.next = { state: 'storm', windMs: R.windMs.storm.max, durationS: 4 * SECONDS_PER_HOUR };
  n.warned = false;
}
