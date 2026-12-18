// Save format migrations (docs/architecture.md section 10).
//
// Every change to the shape of the save file raises SAVE_VERSION in
// serialize.ts and adds one function here: migrations[n] turns a version n
// save into a version n + 1 save. Loading an old save runs them in order,
// so a version 1 save goes 1 -> 2 -> 3 ... until it reaches SAVE_VERSION.

import { gameMapOf } from '../../shared/map';
import { encodeHeights } from '../../shared/terrain/heightmap';
import type { StructureShape } from '../../shared/types';
import { flattenFootprints } from '../build';
import { equipmentItem } from '../equipment';
import { getMapPreset } from '../maps';
import { weatherSeed } from '../systems/weather';

/** A parsed save file before it is checked: plain JSON data. */
export type RawSave = Record<string, unknown>;

export type Migration = (save: RawSave) => RawSave;

export const migrations: Record<number, Migration> = {
  // Version 2 (Task 10, design mode): structures built by applyPlan.
  // Older saves had none.
  1: (s) => ({ ...s, version: 2, structures: [] }),
  // Version 3 (Task 12): structures may be yard blocks, which also have a
  // use. Older saves had none, so their data stays as it is.
  2: (s) => ({ ...s, version: 3 }),
  // Version 4 (Task 13): structures may be roads (with oneWay) and gates.
  // Older saves had none. The road graph is never saved.
  3: (s) => ({ ...s, version: 4 }),
  // Version 5 (Task 15): ships sailing in, at anchor, or leaving.
  // Older saves had none.
  4: (s) => ({ ...s, version: 5, ships: [] }),
  // Version 6 (Task 16): units (for now tugboats), and ships towed to,
  // lying at, or taken out from a quay. Older saves had no units.
  5: (s) => ({ ...s, version: 6, units: [] }),
  // Version 7 (Task 17): bought equipment. Orders still on their way,
  // units may have a post, and ships may be carriers with cargo. Older
  // saves had no orders.
  6: (s) => ({ ...s, version: 7, orders: [] }),
  // Version 8 (Task 18): containers (on ships, in the yard, on trucks)
  // and the job queue that moves them. Older saves had none.
  7: (s) => ({ ...s, version: 8, containers: [], jobs: [] }),
  // Version 9 (Task 19): export containers (at their shippers: loc
  // outside), receive and load jobs, ships' KPI tally, and the KPI of the
  // finished ship visits. Older saves had none of them.
  8: (s) => ({ ...s, version: 9, visits: [] }),
  // Version 10 (Task 20, economy): the ledger (money in and out per game
  // day and kind) and the running cost not paid yet. Older saves had none.
  9: (s) => ({
    ...s,
    version: 10,
    economy: { ...(s.economy as Record<string, unknown>), ledger: [], opCostDue: 0 },
  }),
  // Version 11 (Task 21, contracts): offers, accepted contracts, closed
  // ones, and when the next offer comes. Older saves had none: the first
  // offer comes one game hour after loading.
  10: (s) => ({
    ...s,
    version: 11,
    contracts: { offers: [], active: [], history: [], nextOfferAt: (s.gameTime as number) + 3600 },
  }),
  // Version 12 (Task 22, maintenance): breakdowns and work accidents, and
  // units may wait for a service, be in one, be broken, and carry the risk
  // they ran up. Older saves had no incidents; their units keep their data.
  11: (s) => ({ ...s, version: 12, incidents: [] }),
  // Version 13 (Task 23, reputation and modes): the reputation's low
  // streak (Career warnings) and whether a Career game was lost. Before,
  // the reputation was a placeholder 0 nothing moved: older saves start at
  // 50 (rules.json reputation.start when this was written), not low, not lost.
  12: (s) => ({
    ...s,
    version: 13,
    reputation: { value: 50, lowSince: null, warnedMonths: 0 },
    gameOver: null,
  }),
  // Version 14 (Task 24, weather): the weather now, the next spell, and
  // the weather's own random numbers; ships may carry the time the weather
  // held them, and contract records that time. Older saves had no weather:
  // a clear spell of 6 game hours from loading, then rain, the random
  // numbers from the seed as in a new game. Their records: no weather time.
  13: (s) => {
    const now = s.gameTime as number;
    // A broken contracts part is left as it is: the load check names it.
    const contracts = s.contracts as Record<string, unknown> | undefined;
    const history = contracts?.history;
    return {
      ...s,
      version: 14,
      contracts: Array.isArray(history)
        ? {
            ...contracts,
            history: history.map((r: unknown) => ({ ...(r as object), weatherS: 0 })),
          }
        : s.contracts,
      weather: {
        state: 'calm',
        windMs: 3,
        since: now,
        until: now + 6 * 3600,
        next: { state: 'rain', windMs: 6, durationS: 3 * 3600 },
        warned: false,
        rngState: weatherSeed(s.seed as number),
      },
    };
  },
  // Version 15 (Task 25, upgrades): the ids of the upgrades bought. Older saves had none.
  14: (s) => ({ ...s, version: 15, upgrades: [] }),
  // Version 16 (Task 25, upgrade levels): units have their own speed
  // upgrade level, and the terminal upgrades are id -> level. Of the two
  // version 15 upgrades, "hmc-speed-1" (+20% for every HMC) becomes level
  // 2 (+20%) of every HMC, and "yard-tier-1" level 1 of yardTier.
  15: (s) => {
    const ids = Array.isArray(s.upgrades) ? (s.upgrades as unknown[]) : [];
    const hmcFaster = ids.includes('hmc-speed-1');
    return {
      ...s,
      version: 16,
      upgrades: ids.includes('yard-tier-1') ? { yardTier: 1 } : {},
      units:
        hmcFaster && Array.isArray(s.units)
          ? (s.units as Record<string, unknown>[]).map((u) =>
              equipmentItem(String(u.equipmentId))?.kind === 'hmc' ? { ...u, speedLevel: 2 } : u,
            )
          : s.units,
    };
  },
  // Version 17 (curved roads): a road may have a bend point. Older saves
  // had straight roads only, so their data stays as it is.
  16: (s) => ({ ...s, version: 17 }),
  // Version 18 (made-up terrain, ships on the sea grid): the map's terrain
  // is saved. Older saves had none: it is made again from the preset of
  // their map, with the ground under their structures flattened (as if
  // they were just built). A map with no preset in this game: null. An
  // escort tow whose ship is already off the quay (its route no longer
  // starts with the pull-off point) is marked pulledOff.
  17: (s) => {
    const preset = getMapPreset(String(s.mapId));
    let terrain: { size: number; heightsDm: string } | null = null;
    if (preset) {
      const map = gameMapOf(preset);
      const structures = Array.isArray(s.structures) ? (s.structures as StructureShape[]) : [];
      flattenFootprints(map.terrain, structures);
      terrain = { size: map.terrain.size, heightsDm: encodeHeights(map.terrain) };
    }
    const ships = Array.isArray(s.ships) ? (s.ships as Record<string, unknown>[]) : [];
    const units = Array.isArray(s.units)
      ? (s.units as Record<string, unknown>[]).map((u) => {
          const task = u.tugTask as Record<string, unknown> | undefined;
          if (task?.kind !== 'escort') return u;
          const ship = ships.find((x) => x.id === task.shipId);
          const route = Array.isArray(ship?.route) ? ship.route : [];
          // Before, the escort route was [pull-off point, base]: one point left = off the quay.
          return ship?.state === 'departing' && route.length < 2
            ? { ...u, tugTask: { ...task, pulledOff: true } }
            : u;
        })
      : s.units;
    return { ...s, version: 18, terrain, units };
  },
};

/** Runs the migrations from the save's version up to target. */
export function migrate(
  save: RawSave,
  target: number,
  table: Record<number, Migration> = migrations,
): RawSave {
  let s = save;
  while ((s.version as number) < target) {
    const from = s.version as number;
    const step = table[from];
    if (!step) throw new Error(`Tidak ada migrasi save dari versi ${from}.`);
    s = step(s);
    if (s.version !== from + 1) {
      throw new Error(`Migrasi save versi ${from} harus menghasilkan versi ${from + 1}.`);
    }
  }
  return s;
}
