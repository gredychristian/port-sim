// Weather across the systems (Task 24): in a storm the HMCs stop (after
// putting down what they hold) and tugboats wait beside the ship; the time
// the weather held a ship counts toward its contract's SLA, so a storm can
// make it late and cost reputation; a save in a storm loads the same.
import { describe, expect, it } from 'vitest';
import { SECONDS_PER_HOUR } from '../src/shared/time';
import type { RulesData } from '../src/shared/types';
import rulesJson from '../src/data/rules.json';
import { loadWorld, saveWorld } from '../src/sim/save/serialize';
import { acceptContract, makeOffer } from '../src/sim/systems/contracts';
import { workHeld } from '../src/sim/systems/jobs';
import { addTug } from '../src/sim/systems/tugs';
import { weather } from '../src/sim/systems/weather';
import {
  berthedShip,
  equippedTerminal,
  exportTerminal,
  incomingShip,
  runUntil,
  setWeather,
  staffQuays,
  terminal,
} from '../src/sim/testing/terminal';
import { stepWorld } from '../src/sim/clock';
import type { World } from '../src/sim/world';

const rules: RulesData = rulesJson;
const R = rules.weather;
const H = SECONDS_PER_HOUR;

const run = (w: World, steps: number) => {
  for (let i = 0; i < steps; i++) stepWorld(w);
};

describe('cranes in a storm', () => {
  it('put down what they hold, then stand still until the wind drops', () => {
    const { w, hmc } = equippedTerminal(2);
    const ship = berthedShip(w, 20);
    runUntil(w, () => (ship.tally?.discharged ?? 0) >= 2);
    const jobsWithCrane = () => w.jobs.filter((j) => j.craneId !== undefined).length;
    const before = ship.tally!.discharged;
    const started = jobsWithCrane();

    setWeather(w, 'storm', R.craneMaxWindMs + 6, 3);
    expect(workHeld(w, ship)).toMatch(/HMC berhenti/);
    run(w, 3 * H - 10);
    // At most the move under way was finished; nothing new started.
    expect(ship.tally!.discharged).toBeLessThanOrEqual(before + 1);
    expect(jobsWithCrane()).toBeLessThanOrEqual(started);
    // No container left hanging from the crane.
    const held = [...w.containers.values()].filter(
      (c) => c.loc.at === 'unit' && c.loc.unitId === hmc.id,
    );
    expect(held).toEqual([]);
    expect(ship.weatherS).toBeGreaterThan(2.9 * H);

    // The wind drops: the work goes on to the end.
    runUntil(w, () => ship.state !== 'berthed');
    expect(ship.tally!.discharged).toBeGreaterThan(before + 1);
  });
});

describe('tugboats in strong wind and storm', () => {
  it('sail slower in strong wind, wait beside the ship in a storm, and tow once it drops', () => {
    const { w } = terminal();
    staffQuays(w); // a ship is fetched only to a quay with an HMC (GDD 3.4.5.1)
    const ship = incomingShip(w, 0);
    const tug = addTug(w);
    if (typeof tug === 'string') throw new Error(tug);
    runUntil(w, () => ship.state === 'anchored');

    expect(tug.tugTask).toEqual({ kind: 'fetch', shipId: ship.id }); // it set off by itself
    const moved = (steps: number) => {
      const from = { ...tug.pos };
      run(w, steps);
      return Math.hypot(tug.pos.x - from.x, tug.pos.z - from.z);
    };
    const calm = moved(10);
    setWeather(w, 'windy', R.tugSlowWindMs + 1, 4);
    const windy = moved(10);
    expect(windy).toBeCloseTo(calm * R.tugSlowFactor, 3);

    // A storm of 4 hours: the tugboat may reach the ship, but no tow starts.
    setWeather(w, 'storm', R.tugMaxWindMs + 4, 4);
    const stormFrom = w.gameTime;
    run(w, 4 * H - 1);
    expect(ship.state).toBe('anchored');
    expect(tug.route).toEqual([]); // there, waiting beside it
    expect(ship.weatherS).toBe(w.gameTime - stormFrom);

    runUntil(w, () => ship.state === 'berthed');
    expect(ship.weatherS).toBe(4 * H);
  });
});

describe('a contract held up by a storm', () => {
  it('counts the weather toward the SLA, records it, and costs reputation', () => {
    const { w } = exportTerminal(3);
    const offer = makeOffer(w, 2 * H);
    offer.importTeu = 4;
    offer.exportTeu = 2;
    offer.sla = { maxWaitS: 2 * H, maxBerthS: 100 * H };
    expect(acceptContract(w, offer.id).ok).toBe(true);
    const tug = addTug(w);
    if (typeof tug === 'string') throw new Error(tug);
    runUntil(w, () => w.ships.length > 0, 3 * H);
    const ship = w.ships[0]!;
    runUntil(w, () => ship.state === 'anchored');

    // The tugboat set off by itself at once, but a 5 hour storm holds it.
    expect(tug.tugTask).toEqual({ kind: 'fetch', shipId: ship.id });
    setWeather(w, 'storm', R.tugMaxWindMs + 4, 5);
    const start = w.reputation;
    runUntil(w, () => w.contracts.history.length > 0, 300_000);

    const record = w.contracts.history[0]!;
    expect(record.waitedS).toBeGreaterThanOrEqual(5 * H);
    expect(record.weatherS).toBe(5 * H);
    expect(record.outcome).toBe('late'); // the weather is no excuse
    expect(record.waitOverS).toBe(record.waitedS - 2 * H);
    expect(w.reputation).toBeLessThanOrEqual(start + rules.reputation.contractLate);
  });
});

describe('save and load in a storm', () => {
  it('gives the same JSON, and the weather goes on the same', () => {
    const { w } = equippedTerminal(1);
    berthedShip(w, 6);
    setWeather(w, 'storm', 27, 3);
    w.weather.next = { state: 'rain', windMs: 9, durationS: 5 * H };
    run(w, 600);
    const json = saveWorld(w, 'now');
    const loaded = loadWorld(json);
    expect(saveWorld(loaded, 'now')).toBe(json);
    expect(loaded.weather).toEqual(w.weather);
    expect(loaded.ships[0]!.weatherS).toBe(w.ships[0]!.weatherS);

    // Spell after spell, a month on: the same weather in both.
    for (const x of [w, loaded]) {
      const end = x.gameTime + 30 * 24 * H;
      while (x.gameTime < end) {
        x.gameTime = Math.min(end, x.weather.until);
        weather(x, 1);
      }
    }
    expect(loaded.weather).toEqual(w.weather);
    expect(loaded.weatherRng.getState()).toBe(w.weatherRng.getState());
  });
});
