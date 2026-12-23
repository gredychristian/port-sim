import { describe, expect, it } from 'vitest';
import { gameMapOf } from '../../shared/map';
import type { Container, Unit } from '../../shared/types';
import { YARD_SLOT_LENGTH_M, yardSlotCenter } from '../../shared/geometry';
import { yardEndBufferM, yardSize } from '../../shared/yard';
import rules from '../../data/rules.json';
import { stepWorld } from '../clock';
import { applyPlan, yardBlocksOf } from '../build';
import { applyCommand } from '../commands';
import { getMapPreset } from '../maps';
import { newUnitName } from '../naming';
import { acceptContract, makeOffer } from '../systems/contracts';
import { isShipSlot } from '../../shared/shipStowage';
import { bookExports, loadImports } from '../cargo';
import { shipClassOf, spawnShip } from '../systems/ships';
import { weatherSeed } from '../systems/weather';
import {
  QUAY,
  addUnit,
  berthedShip,
  equippedTerminal,
  makeLegacyYard,
  runUntil,
  terminal,
} from '../testing/terminal';
import { testYard } from '../testing/yards';
import { createWorld, type World } from '../world';
import {
  SAVE_FORMAT,
  SAVE_VERSION,
  loadPlayableWorld,
  loadWorld,
  parseSave,
  saveWorld,
} from './serialize';

const SAVED_AT = '2026-12-20T10:00:00.000Z';

/** A world that has run a while, so no field still has its start value. */
function playedWorld(): World {
  const w = createWorld({ mapId: 'surabaya', mode: 'career', seed: 12345 });
  for (let i = 0; i < 500; i++) stepWorld(w);
  for (let i = 0; i < 7; i++) w.rng.next();
  w.speed = 300;
  w.nextId = 42;
  w.money = -1_500_000;
  w.ledger = [
    { day: 0, kind: 'stevedoring', amount: 2_750_000 },
    { day: 0, kind: 'operations', amount: -1_100_000 },
  ];
  w.opCostDue = 123_456;
  w.reputation = 63;
  w.structures = [
    {
      id: 40,
      type: 'testBox',
      kind: 'testBox',
      name: 'Kotak Uji 1',
      center: { x: 1234.5, z: -876.25 },
      rotation: 0.3,
      lengthM: 100,
      widthM: 60,
    },
    {
      id: 41,
      type: 'trestle',
      kind: 'trestle',
      name: 'Trestle 1',
      center: { x: 2120, z: -1500 },
      rotation: 0,
      lengthM: 260,
      widthM: 10,
    },
    {
      id: 42,
      type: 'quay',
      kind: 'quay',
      name: 'Dermaga 1',
      center: { x: 2260, z: -1500 },
      rotation: 1.5,
      lengthM: 200,
      widthM: 30,
    },
    {
      id: 39,
      type: 'yardBlock',
      kind: 'yardBlock',
      name: 'Blok Yard 1',
      center: { x: 1500, z: -800 },
      rotation: 0.25,
      lengthM: 180,
      widthM: 45,
      use: 'export',
    },
    {
      id: 38,
      type: 'road',
      kind: 'road',
      name: 'Jalan 1',
      center: { x: 1500, z: -760 },
      rotation: 0.25,
      lengthM: 120.5,
      widthM: 10,
      oneWay: true,
    },
    {
      id: 37,
      type: 'gate',
      kind: 'gate',
      name: 'Gate 1',
      center: { x: 1400, z: -700 },
      rotation: 3,
      lengthM: 30,
      widthM: 36,
    },
  ];
  w.yardBlocks = yardBlocksOf(w.structures);
  w.ships = [
    {
      id: 30,
      classId: 'feeder-1000',
      lineId: 'lembayung',
      contractId: 0,
      kind: 'ship',
      name: 'MV Lembayung',
      state: 'approaching',
      pos: { x: 5700.25, z: -13500.5 },
      heading: 4.6,
      route: [
        { x: 6185.3, z: -9953.2 },
        { x: 6627.1, z: -8847.3 },
      ],
      anchorSpot: { x: 6627.1, z: -8847.3 },
    },
    {
      id: 31,
      classId: 'feeder-1000',
      lineId: 'arunika',
      contractId: 0,
      kind: 'ship',
      name: 'MV Arunika',
      state: 'anchored',
      pos: { x: 7027.1, z: -8847.3 },
      heading: 5.1,
      route: [],
      anchorSpot: { x: 7027.1, z: -8847.3 },
      anchoredSince: 120,
    },
    {
      id: 32,
      classId: 'feeder-1000',
      lineId: 'kencana',
      contractId: 0,
      kind: 'ship',
      name: 'MV Kencana',
      state: 'departing',
      pos: { x: 6300, z: -9700 },
      heading: 1.9,
      route: [{ x: 5522.6, z: -14974.1 }],
      leftAngry: true,
    },
    {
      id: 33,
      classId: 'feeder-1000',
      lineId: 'nirwana',
      contractId: 0,
      kind: 'ship',
      name: 'MV Nirwana',
      state: 'towing',
      pos: { x: 3000.5, z: -1800 },
      heading: 2.2,
      route: [
        { x: 2700, z: -1600 },
        { x: 2700, z: -1500 },
        { x: 2289.5, z: -1500 },
      ],
      waitedS: 5400,
      berthId: 42,
      berthAtM: 90,
      tugId: 34,
    },
    {
      id: 35,
      classId: 'feeder-1000',
      lineId: 'kencana',
      contractId: 0,
      kind: 'ship',
      name: 'MV Selat Biru',
      state: 'berthed',
      pos: { x: 2289.5, z: -1410 },
      heading: 1.5708,
      route: [],
      waitedS: 0,
      berthId: 42,
      berthAtM: 180,
      berthedSince: 300,
    },
  ];
  w.units = [
    {
      id: 34,
      equipmentId: 'tug-asd-28',
      kind: 'tug',
      name: 'Tugboat 1',
      state: 'working',
      pos: { x: 3100.25, z: -1850 },
      heading: 2.2,
      condition: 0.97,
      hoursUsed: 12.5,
      boughtAt: 60,
      route: [],
      tugTask: { kind: 'fetch', shipId: 33 },
    },
    {
      id: 36,
      equipmentId: 'tug-asd-28',
      kind: 'tug',
      name: 'Tugboat 2',
      state: 'traveling',
      pos: { x: 6000, z: -9900 },
      heading: 0.4,
      condition: 1,
      hoursUsed: 0,
      boughtAt: 200,
      route: [{ x: 6185.3, z: -9953.2 }],
    },
  ];
  return w;
}

const withField = (json: string, field: string, value: unknown): string =>
  JSON.stringify({ ...JSON.parse(json), [field]: value });

describe('save', () => {
  it('save -> load -> save gives the same JSON', () => {
    const first = saveWorld(playedWorld(), SAVED_AT);
    const second = saveWorld(loadWorld(first), SAVED_AT);
    expect(second).toBe(first);
  });

  it('writes format, version, and the clock', () => {
    const data = JSON.parse(saveWorld(playedWorld(), SAVED_AT));
    expect(data).toMatchObject({
      format: SAVE_FORMAT,
      version: SAVE_VERSION,
      savedAtReal: SAVED_AT,
      mapId: 'surabaya',
      mode: 'career',
      seed: 12345,
      gameTime: 500,
      step: 500,
      speed: 300,
      nextId: 42,
      economy: {
        money: -1_500_000,
        ledger: [
          { day: 0, kind: 'stevedoring', amount: 2_750_000 },
          { day: 0, kind: 'operations', amount: -1_100_000 },
        ],
        opCostDue: 123_456,
      },
      reputation: { value: 63, lowSince: null, warnedMonths: 0 },
      gameOver: null,
      structures: [
        { id: 40, type: 'testBox', lengthM: 100, widthM: 60 },
        { id: 41, type: 'trestle' },
        { id: 42, type: 'quay' },
        { id: 39, type: 'yardBlock', use: 'export' },
        { id: 38, type: 'road', oneWay: true },
        { id: 37, type: 'gate' },
      ],
    });
    expect(typeof data.gameVersion).toBe('string');
  });

  it('a loaded game continues with the same random numbers', () => {
    const original = playedWorld();
    const loaded = loadWorld(saveWorld(original, SAVED_AT));
    const take = (w: World) => Array.from({ length: 20 }, () => w.rng.next());
    expect(take(loaded)).toEqual(take(original));
  });

  it('a loaded game has the same ships', () => {
    const original = playedWorld();
    const loaded = loadWorld(saveWorld(original, SAVED_AT));
    expect(loaded.ships).toEqual(original.ships);
    expect(loaded.ships.map((s) => s.state)).toEqual([
      'approaching',
      'anchored',
      'departing',
      'towing',
      'berthed',
    ]);
  });

  it('a loaded game has the same ledger and running cost not paid yet', () => {
    const loaded = loadWorld(saveWorld(playedWorld(), SAVED_AT));
    expect(loaded.ledger).toEqual(playedWorld().ledger);
    expect(loaded.opCostDue).toBe(123_456);
  });

  it('loads a version 9 save (before the ledger) with an empty ledger', () => {
    const v9 = JSON.parse(saveWorld(playedWorld(), SAVED_AT));
    v9.economy = { money: v9.economy.money };
    v9.version = 9;
    const loaded = loadWorld(JSON.stringify(v9));
    expect(loaded.money).toBe(-1_500_000);
    expect(loaded.ledger).toEqual([]);
    expect(loaded.opCostDue).toBe(0);
  });

  it('rejects a ledger line of an unknown kind or with a broken amount', () => {
    const json = saveWorld(playedWorld(), SAVED_AT);
    const economy = JSON.parse(json).economy;
    const line = { day: 0, kind: 'stevedoring', amount: 1 };
    const withLine = (l: unknown) => withField(json, 'economy', { ...economy, ledger: [l] });
    expect(() => parseSave(withLine({ ...line, kind: 'lottery' }))).toThrow(
      '"economy.ledger[0].kind"',
    );
    expect(() => parseSave(withLine({ ...line, amount: 0.5 }))).toThrow(
      '"economy.ledger[0].amount"',
    );
    expect(() => parseSave(withField(json, 'economy', { ...economy, opCostDue: -1 }))).toThrow(
      '"economy.opCostDue"',
    );
  });

  it('loads a version 24 save with 20 ft high cube containers as standard height ones', () => {
    const w = playedWorld();
    const ship = spawnShip(w, {
      classId: 'feeder-1000',
      lineId: 'lembayung',
      name: 'X',
      contractId: 0,
    });
    if (typeof ship === 'string') throw new Error(ship);
    loadImports(w, ship, 100);
    const v24 = JSON.parse(saveWorld(w, SAVED_AT));
    v24.version = 24;
    for (const c of v24.containers) c.highCube = true; // the old games drew it for both sizes
    const loaded = loadWorld(JSON.stringify(v24));
    const list = [...loaded.containers.values()];
    expect(list.some((c) => c.size === 20)).toBe(true);
    expect(list.filter((c) => c.size === 20).every((c) => !c.highCube)).toBe(true);
    expect(list.filter((c) => c.size === 40).every((c) => c.highCube)).toBe(true);
    const json = saveWorld(loaded, SAVED_AT);
    expect(saveWorld(loadWorld(json), SAVED_AT)).toBe(json);
  });

  it('loads a version 4 save (before ships) with no ships', () => {
    const v4 = JSON.parse(saveWorld(playedWorld(), SAVED_AT));
    delete v4.ships;
    v4.version = 4;
    expect(loadWorld(JSON.stringify(v4)).ships).toEqual([]);
  });

  it('a loaded game has the same units (tugboats)', () => {
    const original = playedWorld();
    expect(loadWorld(saveWorld(original, SAVED_AT)).units).toEqual(original.units);
  });

  it('loads a version 5 save (before units) with no units', () => {
    const v5 = JSON.parse(saveWorld(playedWorld(), SAVED_AT));
    delete v5.units;
    v5.version = 5;
    expect(loadWorld(JSON.stringify(v5)).units).toEqual([]);
  });

  it('saves the fields of ships and units in one order, whatever order the sim set them in', () => {
    const w = playedWorld();
    const towing = w.ships[3]!;
    // Set last: tugId, then berthId (the type order is berthId before tugId).
    const { berthId, ...rest } = towing;
    w.ships[3] = { ...rest, berthId };
    const json = saveWorld(w, SAVED_AT);
    expect(saveWorld(loadWorld(json), SAVED_AT)).toBe(json);
    expect(Object.keys(JSON.parse(json).ships[3])).toEqual(Object.keys(towing));
  });

  it('rejects a unit in an unknown state or with an unknown tugboat task', () => {
    const data = JSON.parse(saveWorld(playedWorld(), SAVED_AT));
    data.units[1].state = 'flying';
    expect(() => loadWorld(JSON.stringify(data))).toThrow(
      'File save rusak: isi "units[1].state" tidak valid.',
    );
    const badTask = JSON.parse(saveWorld(playedWorld(), SAVED_AT));
    badTask.units[0].tugTask.kind = 'race';
    expect(() => loadWorld(JSON.stringify(badTask))).toThrow('"units[0].tugTask.kind"');
  });

  it('rejects a ship in an unknown state or without a route', () => {
    const data = JSON.parse(saveWorld(playedWorld(), SAVED_AT));
    data.ships[1].state = 'sunk';
    expect(() => loadWorld(JSON.stringify(data))).toThrow(
      'File save rusak: isi "ships[1].state" tidak valid.',
    );
    const noRoute = JSON.parse(saveWorld(playedWorld(), SAVED_AT));
    delete noRoute.ships[0].route;
    expect(() => loadWorld(JSON.stringify(noRoute))).toThrow('"ships[0].route"');
  });

  it('a loaded game has the same structures', () => {
    const original = playedWorld();
    expect(loadWorld(saveWorld(original, SAVED_AT)).structures).toEqual(original.structures);
  });

  it('rebuilds the yard blocks of the yard structures on load (they are not saved)', () => {
    const original = playedWorld();
    const data = JSON.parse(saveWorld(original, SAVED_AT));
    expect(data.yardBlocks).toBeUndefined();
    const loaded = loadWorld(JSON.stringify(data));
    expect(loaded.yardBlocks).toEqual(original.yardBlocks);
    expect(loaded.yardBlocks).toHaveLength(1);
    expect(loaded.yardBlocks[0]).toMatchObject({ id: 39, use: 'export' });
  });

  it('loads a version 3 save (before roads and gates) as it is', () => {
    const v3 = JSON.parse(saveWorld(playedWorld(), SAVED_AT));
    v3.structures = v3.structures.filter(
      (s: { type: string }) => !['road', 'gate'].includes(s.type),
    );
    v3.version = 3;
    const loaded = loadWorld(JSON.stringify(v3));
    expect(loaded.structures.map((s) => s.id)).toEqual([40, 41, 42, 39]);
    expect(loaded.roadGraph.links).toHaveLength(1); // the trestle
  });

  it('rejects a road without a known direction', () => {
    const data = JSON.parse(saveWorld(playedWorld(), SAVED_AT));
    delete data.structures[4].oneWay;
    expect(() => loadWorld(JSON.stringify(data))).toThrow(
      'File save rusak: isi "structures[4].oneWay" tidak valid.',
    );
  });

  it('keeps the bend point of a curved road through save and load', () => {
    const data = JSON.parse(saveWorld(playedWorld(), SAVED_AT));
    data.structures[4].bend = { x: 123.5, z: -456.25 };
    const json = JSON.stringify(data);
    const loaded = loadWorld(json);
    const curved = loaded.structures[4]!;
    expect(curved.type === 'road' && curved.bend).toEqual({ x: 123.5, z: -456.25 });
    // save -> load -> save gives the same JSON, the bend included.
    expect(saveWorld(loaded, SAVED_AT)).toBe(json);
  });

  it('loads a version 16 save (straight roads only) as it is', () => {
    const v16 = JSON.parse(saveWorld(playedWorld(), SAVED_AT));
    v16.version = 16;
    const loaded = loadWorld(JSON.stringify(v16));
    expect(loaded.structures.every((s) => s.type !== 'road' || s.bend === undefined)).toBe(true);
  });

  it('rejects a road with a broken bend point', () => {
    const data = JSON.parse(saveWorld(playedWorld(), SAVED_AT));
    data.structures[4].bend = { x: 'east', z: 0 };
    expect(() => loadWorld(JSON.stringify(data))).toThrow(
      'File save rusak: isi "structures[4].bend.x" tidak valid.',
    );
  });

  it('loads a version 2 save (before yard blocks) as it is', () => {
    const v2 = JSON.parse(saveWorld(playedWorld(), SAVED_AT));
    v2.structures = v2.structures.filter((s: { type: string }) =>
      ['testBox', 'quay', 'trestle'].includes(s.type),
    );
    v2.version = 2;
    const loaded = loadWorld(JSON.stringify(v2));
    expect(loaded.structures.map((s) => s.id)).toEqual([40, 41, 42]);
    expect(loaded.yardBlocks).toEqual([]);
  });

  it('rejects a yard block without a known use', () => {
    const data = JSON.parse(saveWorld(playedWorld(), SAVED_AT));
    data.structures[3].use = 'transit';
    expect(() => loadWorld(JSON.stringify(data))).toThrow(
      'File save rusak: isi "structures[3].use" tidak valid.',
    );
  });

  it('loads a version 1 save (before structures) with no structures', () => {
    const v1 = JSON.parse(saveWorld(playedWorld(), SAVED_AT));
    delete v1.structures;
    v1.version = 1;
    const loaded = loadWorld(JSON.stringify(v1));
    expect(loaded.structures).toEqual([]);
    expect(loaded.gameTime).toBe(500);
  });

  it('a loaded game keeps running from the saved time', () => {
    const loaded = loadWorld(saveWorld(playedWorld(), SAVED_AT));
    stepWorld(loaded);
    expect(loaded.gameTime).toBe(501);
    expect(loaded.step).toBe(501);
  });
});

describe('load checks the file', () => {
  const good = saveWorld(playedWorld(), SAVED_AT);

  it('rejects text that is not JSON', () => {
    expect(() => parseSave('not json')).toThrow('bukan JSON');
  });

  it('rejects JSON that is not a port-sim save', () => {
    expect(() => parseSave('{"hello":1}')).toThrow('bukan file save port-sim');
    expect(() => parseSave('[1,2]')).toThrow('bukan file save port-sim');
  });

  it('rejects a save from a newer game version', () => {
    expect(() => parseSave(withField(good, 'version', SAVE_VERSION + 1))).toThrow('lebih baru');
  });

  it('rejects a bad version number', () => {
    expect(() => parseSave(withField(good, 'version', 0))).toThrow('versi tidak dikenal');
    expect(() => parseSave(withField(good, 'version', '1'))).toThrow('versi tidak dikenal');
  });

  it('names the field that is wrong', () => {
    expect(() => parseSave(withField(good, 'speed', 3))).toThrow('"speed"');
    expect(() => parseSave(withField(good, 'gameTime', 1.5))).toThrow('"gameTime"');
    expect(() => parseSave(withField(good, 'mode', 'arcade'))).toThrow('"mode"');
    expect(() => parseSave(withField(good, 'nextId', 0))).toThrow('"nextId"');
    expect(() => parseSave(withField(good, 'economy', null))).toThrow('"economy"');
    expect(() => parseSave(withField(good, 'reputation', { value: 101 }))).toThrow(
      '"reputation.value"',
    );
    expect(() => parseSave(withField(good, 'structures', null))).toThrow('"structures"');
    const box = JSON.parse(good).structures[0];
    expect(() => parseSave(withField(good, 'structures', [{ ...box, widthM: 0 }]))).toThrow(
      '"structures[0].widthM"',
    );
    expect(() => parseSave(withField(good, 'structures', [{ ...box, type: 'ufo' }]))).toThrow(
      '"structures[0].type"',
    );
  });

  it('the game refuses a save of a map it does not have, and loads one it has', () => {
    expect(() => loadPlayableWorld(withField(good, 'mapId', 'atlantis'))).toThrow(
      'Peta "atlantis"',
    );
    expect(loadPlayableWorld(good).mapId).toBe('surabaya');
  });
});

describe('equipment in the save (version 7)', () => {
  /** playedWorld with posted units, an order on its way, and a carrier with cargo. */
  function equippedWorld(): World {
    const w = playedWorld();
    w.units.push(
      {
        id: 43,
        equipmentId: 'hmc-lhm-420',
        kind: 'hmc',
        name: 'HMC 1',
        state: 'idle',
        pos: { x: 2250, z: -1500 },
        heading: 1.5,
        condition: 1,
        hoursUsed: 0,
        boughtAt: 100,
        post: { at: 'quay', quayId: 42 },
      },
      {
        id: 44,
        equipmentId: 'rtg-6-1',
        kind: 'rtg',
        name: 'RTG Barat',
        state: 'traveling',
        pos: { x: 1600, z: -800 },
        heading: 0.25,
        condition: 1,
        hoursUsed: 0,
        boughtAt: 100,
        post: { at: 'yard', blockId: 39 },
      },
      {
        id: 45,
        equipmentId: 'terminal-truck',
        kind: 'terminalTruck',
        name: 'Truk 1',
        state: 'idle',
        pos: { x: 1400, z: -700 },
        heading: 0,
        condition: 1,
        hoursUsed: 0,
        boughtAt: 120,
        post: { at: 'pool' },
      },
    );
    w.orders = [{ id: 46, equipmentId: 'reach-stacker-45', count: 3, orderedAt: 400, sent: 2 }];
    w.ships.push({
      id: 47,
      classId: 'heavy-lift-carrier',
      lineId: '',
      contractId: 0,
      kind: 'ship',
      name: 'Kapal angkut berat 1',
      state: 'anchored',
      pos: { x: 4000, z: -3500 },
      heading: 1.57,
      route: [],
      anchorSpot: { x: 4000, z: -3500 },
      anchoredSince: 450,
      cargo: { equipmentId: 'rtg-6-1', count: 2, unloaded: 0, boughtAt: 300 },
    });
    w.nextId = 48;
    return w;
  }

  it('save -> load -> save gives the same JSON, with orders, posts, and cargo', () => {
    const original = equippedWorld();
    const first = saveWorld(original, SAVED_AT);
    const loaded = loadWorld(first);
    expect(saveWorld(loaded, SAVED_AT)).toBe(first);
    expect(loaded.orders).toEqual(original.orders);
    expect(loaded.units).toEqual(original.units);
    expect(loaded.ships).toEqual(original.ships);
  });

  it('loads a version 6 save (before orders) with no orders', () => {
    const v6 = JSON.parse(saveWorld(playedWorld(), SAVED_AT));
    delete v6.orders;
    v6.version = 6;
    expect(loadWorld(JSON.stringify(v6)).orders).toEqual([]);
  });

  it('names a wrong post, order, or cargo', () => {
    const data = JSON.parse(saveWorld(equippedWorld(), SAVED_AT));
    const bad = (change: (d: typeof data) => void) => {
      const copy = JSON.parse(JSON.stringify(data));
      change(copy);
      return () => parseSave(JSON.stringify(copy));
    };
    expect(bad((d) => (d.units[2].post = { at: 'moon' }))).toThrow('"units[2].post.at"');
    expect(bad((d) => (d.units[2].post = { at: 'quay' }))).toThrow('"units[2].post.quayId"');
    expect(bad((d) => (d.orders[0].sent = 4))).toThrow('"orders[0].sent"');
    expect(bad((d) => (d.orders = null))).toThrow('"orders"');
    const carrier = data.ships.length - 1;
    expect(bad((d) => (d.ships[carrier].cargo.count = -1))).toThrow(
      `"ships[${carrier}].cargo.count"`,
    );
  });
});

describe('contracts in the save (version 11)', () => {
  /** playedWorld with an offer, an accepted contract (exports booked), and a closed one. */
  function contractWorld(): World {
    const w = playedWorld();
    makeOffer(w);
    const accepted = makeOffer(w, 7200);
    const result = acceptContract(w, accepted.id);
    if (!result.ok) throw new Error(result.reason);
    w.contracts.history.push({
      id: 9,
      lineId: 'arunika',
      shipName: 'MV Lama',
      shipId: 10,
      outcome: 'late',
      waitedS: 30_000,
      berthS: 50_000,
      waitOverS: 1_200,
      berthOverS: 0,
      weatherS: 5_400,
      penalty: 15_000_000,
      closedAt: 400,
    });
    w.contracts.nextOfferAt = 99_000;
    return w;
  }

  it('save -> load -> save gives the same JSON, with offers, contracts, and history', () => {
    const original = contractWorld();
    const first = saveWorld(original, SAVED_AT);
    const loaded = loadWorld(first);
    expect(saveWorld(loaded, SAVED_AT)).toBe(first);
    expect(loaded.contracts).toEqual(original.contracts);
    expect(loaded.contracts.offers).toHaveLength(1);
    expect(loaded.contracts.active).toHaveLength(1);
  });

  it('loads a version 10 save (before contracts) with none, the first offer an hour on', () => {
    const v10 = JSON.parse(saveWorld(playedWorld(), SAVED_AT));
    delete v10.contracts;
    v10.version = 10;
    const loaded = loadWorld(JSON.stringify(v10));
    expect(loaded.contracts).toEqual({
      offers: [],
      active: [],
      history: [],
      nextOfferAt: 500 + 3600,
    });
  });

  it('names a wrong offer, contract, or record', () => {
    const data = JSON.parse(saveWorld(contractWorld(), SAVED_AT));
    const bad = (change: (d: typeof data) => void) => {
      const copy = JSON.parse(JSON.stringify(data));
      change(copy);
      return () => parseSave(JSON.stringify(copy));
    };
    expect(bad((d) => (d.contracts = null))).toThrow('"contracts"');
    expect(bad((d) => (d.contracts.offers[0].sla.maxWaitS = -1))).toThrow(
      '"contracts.offers[0].sla.maxWaitS"',
    );
    expect(bad((d) => (d.contracts.active[0].arrived = 'yes'))).toThrow(
      '"contracts.active[0].arrived"',
    );
    expect(bad((d) => (d.contracts.history[0].outcome = 'lost'))).toThrow(
      '"contracts.history[0].outcome"',
    );
    expect(bad((d) => delete d.contracts.nextOfferAt)).toThrow('"contracts.nextOfferAt"');
  });
});

describe('maintenance in the save (version 12)', () => {
  /** playedWorld with a broken unit, one in service, one waiting for it, and incidents. */
  function maintenanceWorld(): World {
    const w = playedWorld();
    const [working, traveling] = w.units as [Unit, Unit];
    // The sim sets these fields in another order than the type: the save puts them in order.
    working.riskS = 5400;
    working.serviceAsked = true;
    traveling.fault = 'accident';
    traveling.state = 'inService';
    traveling.serviceUntil = 9_000;
    w.units.push({
      id: 38,
      equipmentId: 'tug-asd-28',
      kind: 'tug',
      name: 'Tugboat 3',
      state: 'broken',
      pos: { x: 3000, z: -1800 },
      heading: 0,
      condition: 0.2125,
      hoursUsed: 310.25,
      boughtAt: 0,
      fault: 'breakdown',
    });
    w.incidents = [
      {
        kind: 'accident',
        unitId: 36,
        equipmentId: 'tug-asd-28',
        at: 120,
        condition: 0.31,
        fine: 500_000_000,
      },
      {
        kind: 'breakdown',
        unitId: 38,
        equipmentId: 'tug-asd-28',
        at: 450,
        condition: 0.2125,
        fine: 0,
      },
    ];
    return w;
  }

  it('save -> load -> save gives the same JSON, with faults, services, and incidents', () => {
    const original = maintenanceWorld();
    const first = saveWorld(original, SAVED_AT);
    const loaded = loadWorld(first);
    expect(saveWorld(loaded, SAVED_AT)).toBe(first);
    expect(loaded.incidents).toEqual(original.incidents);
    expect(loaded.units[0]).toMatchObject({ serviceAsked: true, riskS: 5400 });
    expect(loaded.units[1]).toMatchObject({
      state: 'inService',
      serviceUntil: 9_000,
      fault: 'accident',
    });
    expect(Object.keys(JSON.parse(first).units[0]).slice(-2)).toEqual(['serviceAsked', 'riskS']);
  });

  it('loads a version 11 save (before maintenance) with no incidents, its units as they were', () => {
    const v11 = JSON.parse(saveWorld(playedWorld(), SAVED_AT));
    delete v11.incidents;
    v11.version = 11;
    const loaded = loadWorld(JSON.stringify(v11));
    expect(loaded.incidents).toEqual([]);
    expect(loaded.units.map((u) => u.condition)).toEqual([0.97, 1]);
  });

  it('names a wrong incident or unit maintenance field', () => {
    const data = JSON.parse(saveWorld(maintenanceWorld(), SAVED_AT));
    const bad = (change: (d: typeof data) => void) => {
      const copy = JSON.parse(JSON.stringify(data));
      change(copy);
      return () => parseSave(JSON.stringify(copy));
    };
    expect(bad((d) => (d.incidents = null))).toThrow('"incidents"');
    expect(bad((d) => (d.incidents[0].kind = 'fire'))).toThrow('"incidents[0].kind"');
    expect(bad((d) => (d.incidents[1].condition = 2))).toThrow('"incidents[1].condition"');
    expect(bad((d) => (d.units[2].fault = 'flat tyre'))).toThrow('"units[2].fault"');
    expect(bad((d) => (d.units[1].serviceUntil = -5))).toThrow('"units[1].serviceUntil"');
    expect(bad((d) => (d.units[0].serviceAsked = 'yes'))).toThrow('"units[0].serviceAsked"');
    expect(bad((d) => (d.units[0].riskS = 1.5))).toThrow('"units[0].riskS"');
  });
});

describe('reputation and game over in the save (version 13)', () => {
  /** playedWorld with a low reputation streak, two reminders sent, and the game lost. */
  function lowWorld(): World {
    const w = playedWorld();
    w.reputation = 12.5;
    w.reputationLowSince = 200;
    w.reputationWarnedMonths = 2;
    w.gameOver = 'reputation';
    return w;
  }

  it('save -> load -> save gives the same JSON, with the low streak and the game over', () => {
    const first = saveWorld(lowWorld(), SAVED_AT);
    expect(JSON.parse(first)).toMatchObject({
      reputation: { value: 12.5, lowSince: 200, warnedMonths: 2 },
      gameOver: 'reputation',
    });
    const loaded = loadWorld(first);
    expect(saveWorld(loaded, SAVED_AT)).toBe(first);
    expect(loaded).toMatchObject({
      reputation: 12.5,
      reputationLowSince: 200,
      reputationWarnedMonths: 2,
      gameOver: 'reputation',
    });
  });

  it('loads a version 12 save (placeholder reputation 0) at the start value, not low, not lost', () => {
    const v12 = JSON.parse(saveWorld(playedWorld(), SAVED_AT));
    v12.reputation = { value: 0 };
    delete v12.gameOver;
    v12.version = 12;
    const loaded = loadWorld(JSON.stringify(v12));
    expect(loaded).toMatchObject({
      reputation: 50,
      reputationLowSince: null,
      reputationWarnedMonths: 0,
      gameOver: null,
    });
  });

  it('names a wrong reputation streak or game over', () => {
    const data = JSON.parse(saveWorld(lowWorld(), SAVED_AT));
    const bad = (change: (d: typeof data) => void) => {
      const copy = JSON.parse(JSON.stringify(data));
      change(copy);
      return () => parseSave(JSON.stringify(copy));
    };
    expect(bad((d) => (d.reputation.lowSince = 'now'))).toThrow('"reputation.lowSince"');
    expect(bad((d) => (d.reputation.warnedMonths = -1))).toThrow('"reputation.warnedMonths"');
    expect(bad((d) => (d.gameOver = 'bored'))).toThrow('"gameOver"');
    expect(bad((d) => delete d.gameOver)).toThrow('"gameOver"');
  });
});

describe('weather in the save (version 14)', () => {
  /** playedWorld in a storm warned about, a ship held by it, and a contract record with weather time. */
  function stormWorld(): World {
    const w = playedWorld();
    w.weather = {
      state: 'storm',
      windMs: 27,
      since: 100,
      until: 9_000,
      next: { state: 'rain', windMs: 8, durationS: 7_200 },
      warned: true,
    };
    for (let i = 0; i < 5; i++) w.weatherRng.next();
    w.contracts.history.push({
      id: 77,
      lineId: 'lembayung',
      shipName: 'MV Badai',
      shipId: 78,
      outcome: 'late',
      waitedS: 20_000,
      berthS: 30_000,
      waitOverS: 5_600,
      berthOverS: 0,
      weatherS: 14_400,
      penalty: 10_000_000,
      closedAt: 300,
    });
    return w;
  }

  it('save -> load -> save gives the same JSON, with the weather and its random numbers', () => {
    const w = stormWorld();
    const first = saveWorld(w, SAVED_AT);
    expect(JSON.parse(first).weather).toEqual({
      ...w.weather,
      rngState: w.weatherRng.getState(),
    });
    const loaded = loadWorld(first);
    expect(saveWorld(loaded, SAVED_AT)).toBe(first);
    expect(loaded.weather).toEqual(w.weather);
    expect(loaded.weatherRng.next()).toBe(w.weatherRng.next());
    expect(loaded.contracts.history.at(-1)!.weatherS).toBe(14_400);
  });

  it('loads a version 13 save (before weather) clear, with no weather time in the records', () => {
    const v13 = JSON.parse(saveWorld(stormWorld(), SAVED_AT));
    delete v13.weather;
    for (const r of v13.contracts.history) delete r.weatherS;
    v13.version = 13;
    const loaded = loadWorld(JSON.stringify(v13));
    expect(loaded.weather).toMatchObject({
      state: 'calm',
      since: loaded.gameTime,
      until: loaded.gameTime + 6 * 3600,
      warned: false,
    });
    expect(loaded.weatherRng.getState()).toBe(weatherSeed(12345)); // from the seed, as a new game
    expect(loaded.contracts.history.every((r) => r.weatherS === 0)).toBe(true);
  });

  it('names a wrong weather field', () => {
    const data = JSON.parse(saveWorld(stormWorld(), SAVED_AT));
    const bad = (change: (d: typeof data) => void) => {
      const copy = JSON.parse(JSON.stringify(data));
      change(copy);
      return () => parseSave(JSON.stringify(copy));
    };
    expect(bad((d) => (d.weather.state = 'snow'))).toThrow('"weather.state"');
    expect(bad((d) => (d.weather.windMs = 2.5))).toThrow('"weather.windMs"');
    expect(bad((d) => (d.weather.next.durationS = 0))).toThrow('"weather.next.durationS"');
    expect(bad((d) => delete d.weather.rngState)).toThrow('"weather.rngState"');
    expect(bad((d) => delete d.weather)).toThrow('"weather"');
    expect(bad((d) => (d.contracts.history.at(-1).weatherS = -1))).toThrow('.weatherS"');
  });
});

describe('upgrades in the save (version 16)', () => {
  /** playedWorld with an HMC and a truck, the HMC upgraded twice, and the yard tiers once. */
  function upgradedWorld(): World {
    const w = playedWorld();
    const unit = (equipmentId: string, speedLevel?: number): Unit => ({
      id: w.nextId++,
      equipmentId,
      ...newUnitName(w, equipmentId),
      state: 'idle',
      pos: { x: 100, z: -100 },
      heading: 0,
      condition: 1,
      hoursUsed: 0,
      boughtAt: 0,
      ...(speedLevel !== undefined && { speedLevel }),
    });
    w.units.push(unit('hmc-lhm-420', 2), unit('terminal-truck'));
    w.upgrades = { yardTier: 1 };
    return w;
  }

  it('save -> load -> save gives the same JSON, with unit and terminal levels', () => {
    const first = saveWorld(upgradedWorld(), SAVED_AT);
    expect(JSON.parse(first).upgrades).toEqual({ yardTier: 1 });
    const loaded = loadWorld(first);
    expect(saveWorld(loaded, SAVED_AT)).toBe(first);
    expect(loaded.units.slice(-2).map((u) => u.speedLevel)).toEqual([2, undefined]);
    expect(loaded.upgrades).toEqual({ yardTier: 1 });
  });

  it('loads a version 15 save: the old HMC upgrade becomes level 2 of each HMC, the yard one level 1', () => {
    const v15 = JSON.parse(saveWorld(upgradedWorld(), SAVED_AT));
    for (const u of v15.units) delete u.speedLevel;
    v15.upgrades = ['hmc-speed-1', 'yard-tier-1'];
    v15.version = 15;
    const loaded = loadWorld(JSON.stringify(v15));
    expect(loaded.units.slice(-2).map((u) => u.speedLevel)).toEqual([2, undefined]);
    expect(loaded.upgrades).toEqual({ yardTier: 1 });

    v15.upgrades = [];
    const none = loadWorld(JSON.stringify(v15));
    expect(none.units.every((u) => u.speedLevel === undefined)).toBe(true);
    expect(none.upgrades).toEqual({});
  });

  it('names a wrong upgrade level', () => {
    const data = JSON.parse(saveWorld(upgradedWorld(), SAVED_AT));
    const bad = (change: (d: typeof data) => void) => {
      const copy = JSON.parse(JSON.stringify(data));
      change(copy);
      return () => parseSave(JSON.stringify(copy));
    };
    expect(bad((d) => (d.upgrades.yardTier = 0))).toThrow('"upgrades.yardTier"');
    expect(bad((d) => (d.upgrades = ['yardTier']))).toThrow('"upgrades"');
    expect(bad((d) => (d.units[0].speedLevel = 1.5))).toThrow('.speedLevel"');
  });
});

describe('terrain in the save (version 18)', () => {
  /** A Surabaya game with a container yard built on land (the ground under it flattened). */
  function builtWorld(): World {
    const w = createWorld({ mapId: 'surabaya', mode: 'sandbox', seed: 18 });
    const result = applyPlan(w, {
      items: [
        {
          key: 1,
          action: 'build',
          shape: testYard({ x: 11_000, z: -3000 }, 15, 8),
        },
      ],
    });
    if (!result.ok) throw new Error(result.reason);
    return w;
  }

  it('keeps the flattened terrain: save -> load -> save gives the same JSON', () => {
    const w = builtWorld();
    const preset = gameMapOf(getMapPreset('surabaya')!);
    expect(w.map!.terrain.heights).not.toEqual(preset.terrain.heights);
    const json = saveWorld(w, SAVED_AT);
    const loaded = loadWorld(json);
    expect(loaded.map!.terrain.heights).toEqual(w.map!.terrain.heights);
    expect(loaded.map!.roads).toEqual(w.map!.roads);
    expect(saveWorld(loaded, SAVED_AT)).toBe(json);
  });

  it('loads a version 17 save (no terrain): the terrain is made again from the preset', () => {
    const w = builtWorld();
    const v17 = JSON.parse(saveWorld(w, SAVED_AT));
    v17.version = 17;
    delete v17.terrain;
    const loaded = loadPlayableWorld(JSON.stringify(v17));
    // The same heights as the game that built the yard: preset plus flattening.
    expect(loaded.map!.terrain.heights).toEqual(w.map!.terrain.heights);
    // Every yard of a save before version 31 is an old one (legacyLane).
    expect(loaded.structures).toEqual(
      w.structures.map((x) => (x.type === 'yardBlock' ? { ...x, legacyLane: true } : x)),
    );
    expect(loaded.seaWarnings).toEqual([]);
    // And it saves as version 18 from then on.
    expect(JSON.parse(saveWorld(loaded, SAVED_AT)).version).toBe(SAVE_VERSION);
  });

  it('marks an escort past the pull-off in a version 17 save', () => {
    const data = JSON.parse(saveWorld(playedWorld(), SAVED_AT));
    data.version = 17;
    delete data.terrain;
    data.ships[0].state = 'departing';
    data.ships[0].route = [{ x: 6000, z: -9000 }]; // only the way to the base was left
    data.units[0].tugTask = { kind: 'escort', shipId: data.ships[0].id };
    const loaded = loadWorld(JSON.stringify(data));
    expect(loaded.units[0]!.tugTask).toEqual({
      kind: 'escort',
      shipId: data.ships[0].id,
      pulledOff: true,
    });
  });

  it('names a broken terrain', () => {
    const good = saveWorld(playedWorld(), SAVED_AT);
    expect(() => parseSave(withField(good, 'terrain', { size: 1, heightsDm: '' }))).toThrow(
      '"terrain"',
    );
    expect(() => parseSave(withField(good, 'terrain', { size: 256, heightsDm: 'AAAA' }))).toThrow(
      '"terrain.heightsDm"',
    );
  });
});

describe('names in the save (version 19)', () => {
  /** A terminal with units of several kinds, two ships, an accepted contract, and an offer. */
  function namedWorld(): World {
    const { w } = terminal();
    addUnit(w, 'terminal-truck', QUAY.center);
    addUnit(w, 'hmc-lhm-420', QUAY.center);
    addUnit(w, 'terminal-truck', QUAY.center);
    for (const classId of ['feeder-1000', 'heavy-lift-carrier']) {
      const s = spawnShip(w, { classId, lineId: '', contractId: 0 });
      if (typeof s === 'string') throw new Error(s);
    }
    acceptContract(w, makeOffer(w, 7200).id); // its ship comes later
    makeOffer(w, 7200); // not answered yet
    return w;
  }

  it('save -> load -> save keeps the names, the renames, and the counters', () => {
    const w = namedWorld();
    const quay = w.structures.find((s) => s.type === 'quay')!;
    applyCommand(w, { type: 'renameEntity', id: quay.id, name: 'Dermaga Barat' });
    applyCommand(w, { type: 'renameEntity', id: w.units[1]!.id, name: 'Crane Utara' });
    applyCommand(w, { type: 'renameEntity', id: w.ships[0]!.id, name: 'Si Biru' });
    const first = saveWorld(w, SAVED_AT);
    const loaded = loadWorld(first);
    expect(saveWorld(loaded, SAVED_AT)).toBe(first);
    expect(loaded.structures.find((s) => s.id === quay.id)?.name).toBe('Dermaga Barat');
    expect(loaded.units.map((u) => u.name)).toEqual(['Truk 1', 'Crane Utara', 'Truk 2']);
    expect(loaded.ships.map((s) => s.name)).toEqual(['Si Biru', 'Kapal angkut berat 1']);
    expect(loaded.contracts.active[0]!.shipName).toBe('Feeder 2');
    // The counters go on after load: no number is given twice.
    expect(loaded.nameCounters).toEqual(w.nameCounters);
    expect(addUnit(loaded, 'terminal-truck', QUAY.center).name).toBe('Truk 3');
  });

  it('refuses a bad name or kind', () => {
    const data = JSON.parse(saveWorld(namedWorld(), SAVED_AT));
    const bad = (change: (d: typeof data) => void) => {
      const copy = JSON.parse(JSON.stringify(data));
      change(copy);
      return () => parseSave(JSON.stringify(copy));
    };
    expect(bad((d) => (d.structures[0].name = ''))).toThrow('"structures[0].name"');
    expect(bad((d) => (d.structures[0].kind = 'quay'))).toThrow('"structures[0].kind"');
    expect(bad((d) => (d.units[0].name = ' Truk 1'))).toThrow('"units[0].name"');
    expect(bad((d) => (d.units[0].kind = 'hmc'))).toThrow('"units[0].kind"');
    expect(bad((d) => (d.ships[0].name = 'x'.repeat(33)))).toThrow('"ships[0].name"');
    expect(bad((d) => delete d.contracts.active[0].shipName)).toThrow(
      '"contracts.active[0].shipName"',
    );
    expect(bad((d) => (d.nameCounters = { hmc: 0 }))).toThrow('"nameCounters.hmc"');
  });

  it('loads a version 18 save: default names in id order per kind, counters from there', () => {
    const v18 = JSON.parse(saveWorld(namedWorld(), SAVED_AT));
    v18.version = 18;
    delete v18.nameCounters;
    for (const x of [...v18.structures, ...v18.units, ...v18.ships]) {
      delete x.kind;
      delete x.name;
    }
    // Version 18 had made-up ship names, also on offers and contracts.
    v18.ships.forEach((s: { name: string }, i: number) => (s.name = `MV Lama ${i}`));
    v18.contracts.offers[0].shipName = 'MV Tawaran';
    v18.contracts.active[0].shipName = 'MV Kontrak';
    v18.structures.reverse(); // names go by id, not by the order in the file
    const loaded = loadWorld(JSON.stringify(v18));

    const byId = [...loaded.structures].sort((a, b) => a.id - b.id);
    expect(byId.map((s) => [s.kind, s.name])).toEqual([
      ['gate', 'Gate 1'],
      ['road', 'Jalan 1'],
      ['road', 'Jalan 2'],
      ['quay', 'Dermaga 1'],
      ['yardBlock', 'Blok Yard 1'],
      ['road', 'Jalan 3'], // the yard's one-way loop
      ['road', 'Jalan 4'],
      ['road', 'Jalan 5'],
    ]);
    expect(loaded.units.map((u) => [u.kind, u.name])).toEqual([
      ['terminalTruck', 'Truk 1'],
      ['hmc', 'HMC 1'],
      ['terminalTruck', 'Truk 2'],
    ]);
    // Ships and the accepted contract's ship (still to come) count together, per class.
    expect(loaded.ships.map((s) => [s.kind, s.name])).toEqual([
      ['ship', 'Feeder 1'],
      ['ship', 'Kapal angkut berat 1'],
    ]);
    expect(loaded.contracts.active[0]!.shipName).toBe('Feeder 2');
    expect(loaded.contracts.offers[0]).not.toHaveProperty('shipName');
    expect(loaded.nameCounters).toEqual({
      gate: 1,
      hmc: 1,
      quay: 1,
      road: 5,
      'ship:feeder-1000': 2,
      'ship:heavy-lift-carrier': 1,
      terminalTruck: 2,
      yardBlock: 1,
    });
    // New objects go on counting, and it saves as the new version.
    expect(addUnit(loaded, 'hmc-lhm-420', QUAY.center).name).toBe('HMC 2');
    expect(JSON.parse(saveWorld(loaded, SAVED_AT)).version).toBe(SAVE_VERSION);
  });
});

describe('save version 19 -> 20 (hatch covers, task 34)', () => {
  it('renames the old feeder class, closes every cover, and stows the containers in the new slots', () => {
    const { w } = terminal();
    const ship = spawnShip(w, { classId: 'feeder-1000', lineId: 'kencana', contractId: 0 });
    if (typeof ship === 'string') throw new Error(ship);
    loadImports(w, ship, 40);
    const [exp] = bookExports(w, ship, 2, 0, 0);
    const load = w.jobs.find((j) => j.containerId === exp!.id)!;
    load.kind = 'load';
    load.stage = 'toBlock';
    load.toShip = { bay: 0, row: 0, deck: false };
    const v19 = JSON.parse(saveWorld(w, SAVED_AT));
    v19.version = 19;
    for (const s of v19.ships) {
      s.classId = 'feeder-1700';
      delete s.hatches;
    }
    v19.nameCounters = { 'ship:feeder-1700': 3 };
    // The old grid: 18 bays of 20 ft, 10 rows, 4 tiers in the hold and 5 on deck.
    const onBoard = v19.containers.filter((c: { loc: { at: string } }) => c.loc.at === 'ship');
    onBoard[0].loc = { ...onBoard[0].loc, bay: 16, row: 9, tier: 1 };
    for (const j of v19.jobs) if (j.toShip) delete j.toShip.deck;

    const loaded = loadWorld(JSON.stringify(v19));
    const s = loaded.ships[0]!;
    expect(s.classId).toBe('feeder-1000');
    expect(s.hatches).toHaveLength(8);
    expect(s.hatches!.every((h) => h.state === 'closed')).toBe(true);
    expect(loaded.nameCounters).toEqual({ 'ship:feeder-1000': 3 });
    // Every container on board is in a slot of the new class (the load check refuses overlaps).
    const st = shipClassOf('feeder-1000')!.stowage;
    for (const c of loaded.containers.values()) {
      if (c.loc.at !== 'ship') continue;
      expect(isShipSlot(st, c.loc.bay, c.loc.row, c.loc.tier, c.size)).toBe(true);
    }
    // The load on its way goes on deck now: every cover is closed.
    expect(loaded.jobs.find((j) => j.kind === 'load')!.toShip!.deck).toBe(true);
    // And it saves the same way again.
    const json = saveWorld(loaded, SAVED_AT);
    expect(saveWorld(loadWorld(json), SAVED_AT)).toBe(json);
  });

  it("refuses a container outside its ship's slots, or two in one place", () => {
    const { w } = terminal();
    const ship = spawnShip(w, { classId: 'feeder-1000', lineId: 'kencana', contractId: 0 });
    if (typeof ship === 'string') throw new Error(ship);
    loadImports(w, ship, 6);
    const save = JSON.parse(saveWorld(w, SAVED_AT));
    const [a, b] = save.containers;
    a.loc.row = 20;
    expect(() => loadWorld(JSON.stringify(save))).toThrow('containers[0].loc');
    a.loc = { ...b.loc };
    a.size = b.size;
    expect(() => loadWorld(JSON.stringify(save))).toThrow('bertumpuk');
  });
});

describe('save version 20 -> 21 (crane motion, covers on the quay, task 35)', () => {
  /** A crane lifting a cover off its hold, a container job waiting for it. */
  function liftingCover(): { w: World; hmc: Unit } {
    const { w, hmc } = equippedTerminal(2);
    const ship = berthedShip(w, 80);
    runUntil(
      w,
      () => ship.hatches!.some((h) => h.state === 'lifted') && hmc.motion !== undefined,
      200_000,
    );
    return { w, hmc };
  }

  it('save -> load -> save gives the same JSON with a hook on its way and a cover on it', () => {
    const { w, hmc } = liftingCover();
    const json = saveWorld(w, SAVED_AT);
    const loaded = loadWorld(json);
    expect(saveWorld(loaded, SAVED_AT)).toBe(json);
    expect(loaded.units.find((u) => u.id === hmc.id)!.motion).toEqual(hmc.motion);
    // The hook goes on the same way. (The trucks on the quay find their lanes
    // again: their trips are not saved, like the vehicles on the road.)
    const ship = loaded.ships[0]!;
    runUntil(loaded, () => ship.tugId !== undefined, 400_000);
    expect(ship.hatches!.every((h) => h.state === 'closed')).toBe(true);
  });

  it('puts a cover on an old spreader back, and frees an HMC without a container job', () => {
    const { w, hmc } = liftingCover();
    const v20 = JSON.parse(saveWorld(w, SAVED_AT));
    v20.version = 20;
    const crane = v20.units.find((u: { id: number }) => u.id === hmc.id);
    delete crane.motion;
    delete crane.jobId;
    crane.state = 'working';
    const ship = v20.ships[0];
    const p = ship.hatches.findIndex((h: { state: string }) => h.state === 'lifted');
    // Version 20: a cover off its hold had its place on the quay, and a lift end time.
    ship.hatches[p] = {
      state: 'lifted',
      craneId: hmc.id,
      liftUntil: 99,
      pos: { x: 1, z: 2 },
      heading: 0,
    };
    const q = (p + 1) % ship.hatches.length;
    ship.hatches[q] = { state: 'lifted', craneId: hmc.id, liftUntil: 99 }; // on its way back
    const loaded = loadWorld(JSON.stringify(v20));
    const hs = loaded.ships[0]!.hatches!;
    expect(hs[p]).toEqual({ state: 'onQuay', pos: { x: 1, z: 2 }, heading: 0 });
    expect(hs[q]).toEqual({ state: 'closed' });
    expect(loaded.units.find((u) => u.id === hmc.id)!.state).toBe('idle');
    const json = saveWorld(loaded, SAVED_AT);
    expect(JSON.parse(json).version).toBe(SAVE_VERSION);
    expect(saveWorld(loadWorld(json), SAVED_AT)).toBe(json);
  });
});

describe('version 22: the load of a terminal truck', () => {
  it('loads a version 21 save: a truck at work keeps its job as its load', () => {
    const { w, trucks } = equippedTerminal(1);
    const truck = trucks[0]!;
    berthedShip(w, 4);
    runUntil(w, () => truck.truckJobs !== undefined);
    const jobId = truck.truckJobs![0]!;
    // Version 21: a truck had one jobId, no load list, no halves of the chassis.
    const v21 = JSON.parse(saveWorld(w, SAVED_AT));
    v21.version = 21;
    for (const u of v21.units) {
      if (!u.truckJobs) continue;
      u.jobId = u.truckJobs[0];
      delete u.truckJobs;
    }
    for (const j of v21.jobs) delete j.truckSlot;
    for (const c of v21.containers) delete c.loc.slot;
    const loaded = loadWorld(JSON.stringify(v21));
    const t = loaded.units.find((u) => u.id === truck.id)!;
    expect(t.truckJobs).toEqual([jobId]);
    expect(t.jobId).toBeUndefined();
    const json = saveWorld(loaded, SAVED_AT);
    expect(JSON.parse(json).version).toBe(SAVE_VERSION);
    expect(saveWorld(loadWorld(json), SAVED_AT)).toBe(json);
    // The job goes on: the container reaches the yard, and the truck is free.
    const job = loaded.jobs.find((j) => j.id === jobId)!;
    const id = job.containerId;
    runUntil(loaded, () => loaded.containers.get(id)!.loc.at === 'yard', 100_000);
    runUntil(loaded, () => !(t.truckJobs ?? []).includes(jobId));
  });

  it('refuses a truck load of more than two slots, or a bad half of the chassis', () => {
    const { w, trucks } = equippedTerminal(1);
    berthedShip(w, 4);
    runUntil(w, () => trucks[0]!.truckJobs !== undefined);
    const data = JSON.parse(saveWorld(w, SAVED_AT));
    const u = data.units.find((x: Unit) => x.id === trucks[0]!.id);
    u.truckJobs = [1, 2, 3];
    expect(() => loadWorld(JSON.stringify(data))).toThrow('truckJobs');
    u.truckJobs = [data.jobs[0].id];
    data.jobs[0].truckSlot = 'middle';
    expect(() => loadWorld(JSON.stringify(data))).toThrow('truckSlot');
  });
});

describe('version 23: the spreader of a yard machine', () => {
  /** A reach stacker lifting a container off a terminal truck (its twistlocks not locked yet). */
  function stackerAtWork() {
    const t = equippedTerminal(1);
    berthedShip(t.w, 4);
    runUntil(
      t.w,
      () => t.stacker.yardMotion !== undefined && t.stacker.yardMotion.latchAt !== null,
      200_000,
    );
    return t;
  }

  it('save -> load -> save gives the same JSON with a spreader on its way', () => {
    const { w, stacker } = stackerAtWork();
    const json = saveWorld(w, SAVED_AT);
    const loaded = loadWorld(json);
    expect(saveWorld(loaded, SAVED_AT)).toBe(json);
    const u = loaded.units.find((x) => x.id === stacker.id)!;
    expect(u.yardMotion).toEqual(stacker.yardMotion);
    // The spreader goes on the same way: the container reaches its stack.
    const id = stacker.yardMotion!.containerId;
    runUntil(loaded, () => loaded.containers.get(id)!.loc.at === 'yard', 100_000);
  });

  it('loads a version 22 save: a yard lift under way starts again from where the container is', () => {
    const { w, stacker } = stackerAtWork();
    const id = stacker.yardMotion!.containerId;
    const v22 = JSON.parse(saveWorld(w, SAVED_AT));
    v22.version = 22;
    for (const u of v22.units) delete u.yardMotion;
    const job = v22.jobs.find((j: { containerId: number }) => j.containerId === id);
    job.liftUntil = w.gameTime + 30; // version 22: a lift was a timer
    const loaded = loadWorld(JSON.stringify(v22));
    expect(loaded.jobs.find((j) => j.containerId === id)).not.toHaveProperty('liftUntil');
    const json = saveWorld(loaded, SAVED_AT);
    expect(JSON.parse(json).version).toBe(SAVE_VERSION);
    expect(saveWorld(loadWorld(json), SAVED_AT)).toBe(json);
    runUntil(loaded, () => loaded.containers.get(id)!.loc.at === 'yard', 100_000);
  });

  it('refuses a bad spreader motion', () => {
    const { w, stacker } = stackerAtWork();
    const data = JSON.parse(saveWorld(w, SAVED_AT));
    const u = data.units.find((x: Unit) => x.id === stacker.id);
    u.yardMotion.half = 'drop';
    expect(() => loadWorld(JSON.stringify(data))).toThrow('yardMotion.half');
    u.yardMotion.half = 'pick';
    u.yardMotion.keys = [];
    expect(() => loadWorld(JSON.stringify(data))).toThrow('yardMotion.keys');
  });
});

describe('version 24: driving off the road to a spot', () => {
  /** The terminal with its yard an old one (save version 30 and before): trucks drive off the road to a spot. */
  function oldYardTerminal() {
    const t = equippedTerminal(1);
    makeLegacyYard(t.w, t.yardId);
    return t;
  }

  it('save -> load -> save gives the same JSON with trucks driving off the road', () => {
    const { w, trucks } = oldYardTerminal();
    berthedShip(w, 1);
    const [c] = [...w.containers.values()];
    // The terminal truck drives off the road into the block's drive lane.
    runUntil(w, () => trucks[0]!.parkAt !== undefined, 200_000);
    let json = saveWorld(w, SAVED_AT);
    expect(JSON.parse(json).units.some((u: Unit) => u.parkAt)).toBe(true);
    let loaded = loadWorld(json);
    expect(saveWorld(loaded, SAVED_AT)).toBe(json);
    runUntil(loaded, () => loaded.containers.get(c!.id)!.loc.at === 'yard', 100_000);
    // A cargo owner's truck drives off the road to its spot in the drive lane.
    const pickup = loaded.jobs.find((j) => j.kind === 'pickup')!;
    pickup.startAt = loaded.gameTime;
    runUntil(loaded, () => pickup.truckTo !== undefined, 100_000);
    json = saveWorld(loaded, SAVED_AT);
    loaded = loadWorld(json);
    expect(saveWorld(loaded, SAVED_AT)).toBe(json);
    expect(loaded.jobs.find((j) => j.id === pickup.id)!.truckTo).toEqual(pickup.truckTo);
    runUntil(loaded, () => !loaded.containers.has(c!.id), 100_000);
  });

  it('loads a version 23 save: a unit with no spot drives on from where it stands', () => {
    const { w, trucks } = oldYardTerminal();
    berthedShip(w, 1);
    const [c] = [...w.containers.values()];
    runUntil(w, () => trucks[0]!.parkAt !== undefined, 200_000);
    const v23 = JSON.parse(saveWorld(w, SAVED_AT));
    v23.version = 23;
    for (const u of v23.units) {
      delete u.parkAt;
      delete u.movedAt;
    }
    for (const j of v23.jobs) delete j.truckTo;
    const loaded = loadWorld(JSON.stringify(v23));
    const json = saveWorld(loaded, SAVED_AT);
    expect(JSON.parse(json).version).toBe(SAVE_VERSION);
    expect(saveWorld(loadWorld(json), SAVED_AT)).toBe(json);
    runUntil(loaded, () => loaded.containers.get(c!.id)!.loc.at === 'yard', 100_000);
  });

  it('refuses a bad spot', () => {
    const { w, trucks } = oldYardTerminal();
    berthedShip(w, 1);
    runUntil(w, () => trucks[0]!.parkAt !== undefined, 200_000);
    const data = JSON.parse(saveWorld(w, SAVED_AT));
    data.units.find((u: Unit) => u.parkAt).parkAt = { x: 'a', z: 0 };
    expect(() => loadWorld(JSON.stringify(data))).toThrow('parkAt.x');
  });
});

describe('version 29: the speed in game seconds per real second', () => {
  it('loads a version 28 save: the old 1x, 5x, and 10x become 60x, 300x, and (600x, then) 1200x', () => {
    const json = saveWorld(playedWorld(), SAVED_AT);
    for (const [old, now] of [
      [0, 0],
      [1, 60],
      [5, 300],
      [10, 1200],
    ] as const) {
      const v28 = { ...JSON.parse(json), version: 28, speed: old };
      expect(loadWorld(JSON.stringify(v28)).speed).toBe(now);
    }
  });
});

describe('version 30: 1200x instead of 600x', () => {
  it('loads a version 29 save at 600x at 1200x, and other speeds as they were', () => {
    const json = saveWorld(playedWorld(), SAVED_AT);
    for (const [old, now] of [
      [600, 1200],
      [300, 300],
      [1, 1],
      [0, 0],
    ] as const) {
      const v29 = { ...JSON.parse(json), version: 29, speed: old };
      expect(loadWorld(JSON.stringify(v29)).speed).toBe(now);
    }
  });
});

describe('version 31: container yards sized in slots and rows', () => {
  /** playedWorld with its yard an old one (the 15 m drive lane) and containers on its stacks. */
  function oldYardWorld(): World {
    const w = playedWorld();
    const yard = w.structures.find((x) => x.type === 'yardBlock')!;
    if (yard.type === 'yardBlock') yard.legacyLane = true;
    w.yardBlocks = yardBlocksOf(w.structures);
    const block = w.yardBlocks[0]!;
    const spots: [number, number][] = [
      [0, 0],
      [2, block.rows - 1],
      [block.bays - 2, 1],
    ];
    for (const [bay, row] of spots) {
      const c: Container = {
        id: w.nextId++,
        code: `OLDY ${w.nextId}`,
        size: 40,
        highCube: false,
        weightT: 12,
        flow: 'export',
        lineId: 'lembayung',
        contractId: 0,
        loc: { at: 'yard', blockId: block.id, bay, row, tier: 1 },
      };
      w.containers.set(c.id, c);
    }
    return w;
  }

  /** Where each container in a yard stands on the ground. */
  const where = (x: World) =>
    [...x.containers.values()].flatMap((c) => {
      if (c.loc.at !== 'yard') return [];
      const loc = c.loc;
      const b = x.yardBlocks.find((y) => y.id === loc.blockId)!;
      return [[c.id, yardSlotCenter(b, loc.bay, loc.row, c.size)] as const];
    });

  it('loads a version 30 save: its yards keep the old layout, so no container moves', () => {
    const w = oldYardWorld();
    const before = where(w);
    expect(before).toHaveLength(3);
    const v30 = JSON.parse(saveWorld(w, SAVED_AT));
    v30.version = 30;
    for (const x of v30.structures) delete x.legacyLane;
    const loaded = loadWorld(JSON.stringify(v30));
    expect(loaded.structures.find((x) => x.type === 'yardBlock')).toMatchObject({
      legacyLane: true,
    });
    expect(where(loaded)).toEqual(before);
    const json = saveWorld(loaded, SAVED_AT);
    expect(JSON.parse(json).version).toBe(SAVE_VERSION);
    expect(saveWorld(loadWorld(json), SAVED_AT)).toBe(json);
  });

  it('keeps a new yard new, and refuses a bad legacyLane', () => {
    const w = playedWorld();
    const json = saveWorld(w, SAVED_AT);
    expect(loadWorld(json).structures.find((x) => x.type === 'yardBlock')).not.toHaveProperty(
      'legacyLane',
    );
    const data = JSON.parse(json);
    data.structures.find((x: { type: string }) => x.type === 'yardBlock').legacyLane = 'ya';
    expect(() => loadWorld(JSON.stringify(data))).toThrow('legacyLane');
  });
});

describe('version 32: container yards with an empty buffer at each end', () => {
  it('loads a version 31 save: its new yards keep their size, with no buffer (rebuild to get one)', () => {
    const data = JSON.parse(saveWorld(playedWorld(), SAVED_AT));
    data.version = 31;
    // A yard of version 31: whole slots end to end, no buffers.
    const yard = data.structures.find((x: { type: string }) => x.type === 'yardBlock');
    yard.lengthM = 15 * YARD_SLOT_LENGTH_M;
    const loaded = loadWorld(JSON.stringify(data));
    const shape = loaded.structures.find((x) => x.type === 'yardBlock')!;
    expect(shape).toMatchObject({ noEndBuffer: true });
    expect(shape).not.toHaveProperty('legacyLane');
    if (shape.type !== 'yardBlock') throw new Error('not a yard');
    expect(yardEndBufferM(shape, rules.yard)).toBe(0);
    expect(yardSize(shape, rules.yard).slots).toBe(15);
    const json = saveWorld(loaded, SAVED_AT);
    expect(JSON.parse(json).version).toBe(SAVE_VERSION);
    expect(saveWorld(loadWorld(json), SAVED_AT)).toBe(json);
  });

  it('keeps a yard built now buffered, and refuses a bad noEndBuffer', () => {
    const json = saveWorld(playedWorld(), SAVED_AT);
    const shape = loadWorld(json).structures.find((x) => x.type === 'yardBlock')!;
    expect(shape).not.toHaveProperty('noEndBuffer');
    if (shape.type !== 'yardBlock') throw new Error('not a yard');
    expect(yardEndBufferM(shape, rules.yard)).toBe(rules.yard.endBufferM);
    const bad = (change: (yard: Record<string, unknown>) => void) => {
      const data = JSON.parse(json);
      change(data.structures.find((x: { type: string }) => x.type === 'yardBlock'));
      return () => loadWorld(JSON.stringify(data));
    };
    expect(bad((y) => (y.noEndBuffer = 'ya'))).toThrow('noEndBuffer');
    // An old yard (the 15 m lane) has no buffer anyway: both flags are a broken save.
    expect(
      bad((y) => {
        y.legacyLane = true;
        y.noEndBuffer = true;
      }),
    ).toThrow('noEndBuffer');
  });
});
