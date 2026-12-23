// Save format migrations (docs/architecture.md section 10).
//
// Every change to the shape of the save file raises SAVE_VERSION in
// serialize.ts and adds one function here: migrations[n] turns a version n
// save into a version n + 1 save. Loading an old save runs them in order,
// so a version 1 save goes 1 -> 2 -> 3 ... until it reaches SAVE_VERSION.

import { gameMapOf } from '../../shared/map';
import { encodeHeights } from '../../shared/terrain/heightmap';
import { NAME_LABEL } from '../../shared/naming';
import { hasStowage, StowGrid } from '../../shared/shipStowage';
import type { StructureShape, StructureType } from '../../shared/types';
import { flattenFootprints } from '../build';
import { equipmentItem } from '../equipment';
import { getMapPreset } from '../maps';
import { newHatches } from '../hatches';
import { defaultName, defaultShipName } from '../naming';
import { shipClassOf } from '../systems/ships';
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
  // Version 19 (object names, GDD 7.3.6): units, ships, and structures
  // have a kind and a name, and the save has the counters of the default
  // names. Older saves had none: see nameOldSave.
  18: (s) => ({ ...nameOldSave(s), version: 19 }),
  // Version 20 (Task 34, the detailed feeder): ships have hatch covers,
  // and a load's place on board says hold or deck. The feeder class is
  // feeder-1000 now, with its slots in a hold and on deck: see stowOldSave.
  19: (s) => ({ ...stowOldSave(s), version: 20 }),
  // Version 21 (Task 35, the HMC and its hook): an HMC keeps its hook
  // motion (units[].motion), and a cover on the quay its stack level; the
  // lift timers of the cranes (liftUntil of quay jobs and of covers) are
  // gone. See hookOldSave.
  20: (s) => ({ ...hookOldSave(s), version: 21 }),
  // Version 22 (Task 39, two 20 ft on one truck): a terminal truck keeps
  // its load as a list of jobs (units[].truckJobs) instead of jobId, and a
  // container on a truck may have its half of the chassis. See truckOldSave.
  21: (s) => ({ ...truckOldSave(s), version: 22 }),
  // Version 23 (Task 37, RTG and reach stacker at work): a yard machine
  // keeps its spreader motion (units[].yardMotion); the lift timers of
  // the yard jobs (liftUntil) are gone. A lift under way starts again
  // from where the container is (on the truck, the stack, or the machine).
  22: (s) => ({ ...yardOldSave(s), version: 23 }),
  // Version 24 (short roads): a unit driving off the road to its spot
  // keeps the spot (units[].parkAt) and when it last moved on its way
  // (units[].movedAt); a cargo owner's truck its spot (jobs[].truckTo).
  // All are new and optional: an older save has none of them.
  23: (s) => ({ ...s, version: 24 }),
  // Version 25: only a 40 ft container may be high cube (GDD 3.1): 20 ft
  // high cube containers become standard height. Ships' KPI tally may
  // carry when a container last moved (tally.movedAt; none = since berthing).
  24: (s) => ({ ...standardTwenties(s), version: 25 }),
  // Version 26 (carriers bring many units): a berthed carrier keeps when
  // its next unit comes off (cargo.nextAt). Older saves counted from its
  // berthing, one unit every 2 game hours: that time is kept.
  25: (s) => ({ ...nextUnloads(s), version: 26 }),
  // Version 27: structures may be truck pools, and a road may have two
  // lanes each way (lanes: 2). Older saves have neither: nothing to change.
  26: (s) => ({ ...s, version: 27 }),
  // Version 28: a tugboat may tow a ship from a quay with no HMC back to
  // the anchorage (units[].tugTask.kind 'return'). Older saves have none:
  // nothing to change.
  27: (s) => ({ ...s, version: 28 }),
  // Version 29: the speed is the number of game seconds per real second
  // (1x is real time now). The old 1x, 5x, and 10x were 60, 300, and 600
  // times real time.
  28: (s) => ({ ...s, speed: OLD_SPEEDS[Number(s.speed)] ?? s.speed, version: 29 }),
  // Version 30: the fastest speed is 1200x instead of 600x.
  29: (s) => ({ ...s, speed: Number(s.speed) === 600 ? 1200 : s.speed, version: 30 }),
  // Version 31: container yards are sized in slots and rows (GDD 4.3.3).
  // Every yard of an older save keeps its old layout (the 15 m drive lane)
  // until it is demolished, so no container moves: legacyLane.
  30: (s) => ({ ...legacyYards(s), version: 31 }),
  // A yard sized in slots and rows from before the end buffers (GDD 4.3.3) keeps its size,
  // so no container moves and it overlaps nothing: noEndBuffer.
  31: (s) => ({ ...unbufferedYards(s), version: 32 }),
};

/** Version 31 -> 32: every yard sized in slots and rows has no end buffers (noEndBuffer). */
function unbufferedYards(s: RawSave): RawSave {
  const structures = rawList(s.structures);
  if (!structures) return s;
  return {
    ...s,
    structures: structures.map((x) =>
      isRawObject(x) && x.type === 'yardBlock' && x.legacyLane !== true
        ? { ...x, noEndBuffer: true }
        : x,
    ),
  };
}

/** Version 30 -> 31: every yard block is an old yard (legacyLane). */
function legacyYards(s: RawSave): RawSave {
  const structures = rawList(s.structures);
  if (!structures) return s;
  return {
    ...s,
    structures: structures.map((x) =>
      isRawObject(x) && x.type === 'yardBlock' ? { ...x, legacyLane: true } : x,
    ),
  };
}

/** Version 28 -> 29: the old speed numbers (multiples of 60x) as game seconds per real second. */
const OLD_SPEEDS: Readonly<Record<number, number>> = { 0: 0, 1: 60, 5: 300, 10: 600 };

/** Version 25 -> 26: berthed carriers get cargo.nextAt, as the old saves worked it out. */
function nextUnloads(s: RawSave): RawSave {
  const ships = rawList(s.ships);
  if (!ships) return s;
  const OLD_UNLOAD_S = 2 * 3600; // rules.json deliveries.unloadPerUnitH before version 26
  return {
    ...s,
    ships: ships.map((x) => {
      const cargo = isRawObject(x.cargo) ? x.cargo : null;
      if (!cargo || x.state !== 'berthed' || typeof x.berthedSince !== 'number') return x;
      if (typeof cargo.unloaded !== 'number' || cargo.count === 0) return x;
      const nextAt = x.berthedSince + (cargo.unloaded + 1) * OLD_UNLOAD_S;
      return { ...x, cargo: { ...cargo, nextAt } };
    }),
  };
}

/** Version 24 -> 25: a 20 ft container is never high cube. */
function standardTwenties(s: RawSave): RawSave {
  const containers = rawList(s.containers);
  if (!containers) return s;
  return {
    ...s,
    containers: containers.map((c) =>
      c.size === 20 && c.highCube === true ? { ...c, highCube: false } : c,
    ),
  };
}

/** Version 22 -> 23: yard jobs lose their lift timer. */
function yardOldSave(s: RawSave): RawSave {
  const jobs = rawList(s.jobs);
  if (!jobs) return s;
  return {
    ...s,
    jobs: jobs.map((j) => {
      if (j.liftUntil === undefined) return j;
      const rest = { ...j };
      delete rest.liftUntil;
      return rest;
    }),
  };
}

/** Version 21 -> 22: a terminal truck's jobId becomes its load list (one job). */
function truckOldSave(s: RawSave): RawSave {
  const units = rawList(s.units);
  if (!units) return s;
  return {
    ...s,
    units: units.map((u) => {
      if (equipmentItem(String(u.equipmentId))?.kind !== 'terminalTruck') return u;
      const { jobId, ...rest } = u;
      return jobId === undefined ? rest : { ...rest, truckJobs: [jobId] };
    }),
  };
}

/**
 * Version 20 -> 21: crane lifts under way start again from where the load
 * is. A cover on a crane's spreader goes back where it came from (onto
 * the quay at its place, or onto its hold), and a crane that was coming
 * for a cover lets it be: the job queue hands the move out again. An HMC
 * left working without a container job is free.
 */
function hookOldSave(s: RawSave): RawSave {
  const out: RawSave = { ...s };
  const jobs = rawList(s.jobs);
  if (jobs) {
    out.jobs = jobs.map((j) => {
      if (j.stage !== 'quay' || j.liftUntil === undefined) return j;
      const rest = { ...j };
      delete rest.liftUntil;
      return rest;
    });
  }
  const ships = rawList(s.ships);
  if (ships) {
    out.ships = ships.map((x) => {
      const hatches = rawList(x.hatches);
      if (!hatches) return x;
      return {
        ...x,
        hatches: hatches.map((h) => {
          const rest = { ...h };
          delete rest.liftUntil;
          delete rest.craneId;
          if (rest.state === 'lifted') rest.state = rest.pos ? 'onQuay' : 'closed';
          if (rest.state === 'closed') {
            delete rest.pos;
            delete rest.heading;
          }
          return rest;
        }),
      };
    });
  }
  const units = rawList(s.units);
  if (units) {
    out.units = units.map((u) =>
      equipmentItem(String(u.equipmentId))?.kind === 'hmc' &&
      u.state === 'working' &&
      u.jobId === undefined
        ? { ...u, state: 'idle' }
        : u,
    );
  }
  return out;
}

/** Ship classes renamed since: old id -> new id. */
export const RENAMED_CLASSES: Readonly<Record<string, string>> = { 'feeder-1700': 'feeder-1000' };

const classIdNow = (id: unknown): string => {
  const s = String(id);
  return RENAMED_CLASSES[s] ?? s;
};

type RawObject = Record<string, unknown>;

/** The objects of a saved list, or null when it is not a list (the load check names it). */
function rawList(v: unknown): RawObject[] | null {
  return Array.isArray(v) ? (v as RawObject[]) : null;
}

/** In id order, without changing the list. */
function byId(list: readonly RawObject[], id: (x: RawObject) => unknown = (x) => x.id) {
  return [...list].sort((a, b) => Number(id(a)) - Number(id(b)));
}

/**
 * Version 18 -> 19: default names in id order, counted per kind as a new
 * game counts them ("HMC 1", "Dermaga 2"). Ships count per class together
 * with the ships of accepted contracts that have not come yet (their id is
 * kept already), and each accepted contract takes its ship's name ("Feeder
 * 3"). Offers lose their ship name: the name comes at acceptance now.
 * Closed contracts and finished visits keep the name they had. Data the
 * load check refuses anyway (an unknown type) is left as it is.
 */
function nameOldSave(s: RawSave): RawSave {
  const counters: Record<string, number> = {};
  const out: RawSave = { ...s };

  const structures = rawList(s.structures);
  if (structures) {
    const names = new Map<unknown, string>();
    for (const x of byId(structures)) {
      const type = x.type as StructureType;
      if (type in NAME_LABEL) names.set(x.id, defaultName(counters, type));
    }
    out.structures = structures.map((x) =>
      names.has(x.id) ? { ...x, kind: x.type, name: names.get(x.id) } : x,
    );
  }

  const units = rawList(s.units);
  if (units) {
    const named = new Map<unknown, RawObject>();
    for (const u of byId(units)) {
      const kind = equipmentItem(String(u.equipmentId))?.kind;
      if (kind) named.set(u.id, { ...u, kind, name: defaultName(counters, kind) });
    }
    out.units = units.map((u) => named.get(u.id) ?? u);
  }

  const ships = rawList(s.ships) ?? [];
  const contracts = isRawObject(s.contracts) ? s.contracts : null;
  const active = rawList(contracts?.active) ?? [];
  // Every ship to name: those in the game, and those of accepted contracts still to come.
  const shipIds = new Set(ships.map((x) => x.id));
  const toCome = active.filter((c) => !shipIds.has(c.shipId));
  const shipNames = new Map<unknown, string>();
  for (const x of byId([...ships, ...toCome.map((c) => ({ id: c.shipId, classId: c.classId }))])) {
    shipNames.set(x.id, defaultShipName(counters, classIdNow(x.classId)));
  }
  if (rawList(s.ships)) {
    out.ships = ships.map((x) => ({ ...x, kind: 'ship', name: shipNames.get(x.id) }));
  }
  if (contracts) {
    out.contracts = {
      ...contracts,
      offers:
        rawList(contracts.offers)?.map((o) => {
          const rest = { ...o };
          delete rest.shipName;
          return rest;
        }) ?? contracts.offers,
      active:
        rawList(contracts.active)?.map((c) => ({
          ...c,
          shipName: shipNames.get(c.shipId) ?? c.shipName,
        })) ?? contracts.active,
    };
  }

  out.nameCounters = counters;
  return out;
}

/**
 * Version 19 -> 20:
 * - Renamed classes (RENAMED_CLASSES) in ships, contracts, and the name
 *   counters (two counters for one class keep the higher number).
 * - Every ship of a class with holds gets its covers, all closed.
 * - The containers on board are stowed again in the new slots (StowGrid),
 *   lowest tier first so none floats: imports in the hold if they were in
 *   it, exports on deck. Loads on their way to a ship keep a place on its
 *   deck (toShip.deck): with every cover closed, the deck takes them.
 */
function stowOldSave(s: RawSave): RawSave {
  const out: RawSave = { ...s };
  const renameIn = (list: unknown) =>
    rawList(list)?.map((x) =>
      x.classId === undefined ? x : { ...x, classId: classIdNow(x.classId) },
    ) ?? list;
  const ships = rawList(renameIn(s.ships)) ?? [];
  if (rawList(s.ships)) {
    out.ships = ships.map((x) => {
      const cls = shipClassOf(String(x.classId));
      const hatches = cls ? newHatches(cls) : undefined;
      return hatches ? { ...x, hatches } : x;
    });
  }
  if (isRawObject(s.contracts)) {
    const c = s.contracts;
    out.contracts = {
      ...c,
      offers: renameIn(c.offers),
      active: renameIn(c.active),
      history: renameIn(c.history),
    };
  }
  if (isRawObject(s.nameCounters)) {
    const counters: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(s.nameCounters)) {
      const key = k.startsWith('ship:') ? `ship:${classIdNow(k.slice(5))}` : k;
      const old = counters[key];
      counters[key] = typeof old === 'number' && typeof v === 'number' ? Math.max(old, v) : v;
    }
    out.nameCounters = Object.fromEntries(
      Object.entries(counters).sort(([a], [b]) => (a < b ? -1 : 1)),
    );
  }

  const containers = rawList(s.containers);
  const jobs = rawList(s.jobs);
  if (!containers) return out;
  const OLD_HOLD_TIERS = 4; // feeder-1700: tiersBelow
  const loc = (c: RawObject) => (isRawObject(c.loc) ? c.loc : null);
  const restowed = new Map<unknown, RawObject>();
  const places = new Map<unknown, RawObject>(); // load job id -> its new place on board
  for (const ship of out.ships ? (out.ships as RawObject[]) : []) {
    const cls = shipClassOf(String(ship.classId));
    if (!cls || !hasStowage(cls.stowage)) continue;
    const grid = new StowGrid(cls.stowage);
    const onBoard = containers
      .filter((c) => loc(c)?.at === 'ship' && loc(c)?.shipId === ship.id)
      .sort((a, b) => Number(loc(a)!.tier) - Number(loc(b)!.tier) || Number(a.id) - Number(b.id));
    for (const c of onBoard) {
      const size = c.size === 40 ? 40 : 20;
      const deck = c.flow === 'export' || Number(loc(c)!.tier) > OLD_HOLD_TIERS;
      const place = grid.place(size, deck);
      if (!place) continue; // no room: the load check names it
      restowed.set(c.id, {
        ...c,
        loc: { at: 'ship', shipId: ship.id, bay: place.bay, row: place.row, tier: place.tier },
      });
    }
    const byId = new Map(containers.map((c) => [c.id, c]));
    for (const j of jobs ?? []) {
      if (j.kind !== 'load' || j.shipId !== ship.id || !isRawObject(j.toShip)) continue;
      const c = byId.get(j.containerId);
      if (!c || loc(c)?.at === 'ship') continue;
      const place = grid.place(c.size === 40 ? 40 : 20, true);
      if (place) places.set(j.id, { bay: place.bay, row: place.row, deck: place.deck });
    }
  }
  out.containers = containers.map((c) => restowed.get(c.id) ?? c);
  if (jobs) {
    out.jobs = jobs.map((j) => {
      if (!isRawObject(j.toShip)) return j;
      return { ...j, toShip: places.get(j.id) ?? { ...j.toShip, deck: true } };
    });
  }
  return out;
}

function isRawObject(v: unknown): v is RawObject {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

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
