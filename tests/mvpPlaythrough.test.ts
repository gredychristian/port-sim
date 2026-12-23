// One whole MVP round on the real map presets (Task 29, GDD 10.5): a new
// Career game in Surabaya and in Batam, played only through commands, as
// the UI sends them. Build a terminal in one plan (quay, an import and an
// export container yard, roads, and a gate joined to a city road), buy the
// equipment, wait for it to be delivered and post it, accept the first
// contract offer, send the tugboat to its ship, and let the ship be
// unloaded, loaded, and pulled off. In the middle of the visit the game is
// saved and only the save text goes on (as after closing the browser).
// A snapshot is built every few steps, as the worker does, so a fault in
// the snapshot code shows up here too.
//
// The layouts were found on the coast of each preset (heightmap version
// 2, OSM coastline): M is a point of the coastline, t runs along it, n points inland
// (from the height slope), and city is a point on the access road.
// Ships come in from the map edge through the sea grid, so the round
// also checks that the quay can be reached without crossing land.
import { describe, expect, it } from 'vitest';
import type { Command, CommandResult, SimEvent } from '../src/shared/protocol';
import type { PlanItem } from '../src/shared/plan';
import type { StructureShape, Unit, UnitPost, Vec2, YardBlockShape } from '../src/shared/types';
import { angleToDir } from '../src/shared/geometry';
import { yardShapeSize } from '../src/shared/yard';
import rules from '../src/data/rules.json';
import { stepWorld } from '../src/sim/clock';
import { applyCommand } from '../src/sim/commands';
import { loadPlayableWorld, saveWorld } from '../src/sim/save/serialize';
import { buildSnapshot } from '../src/sim/snapshot';
import { dealerEntry } from '../src/sim/systems/gate';
import { createWorld, type World } from '../src/sim/world';
import { oneWayLoop } from '../src/sim/testing/terminal';

interface Site {
  mapId: string;
  M: Vec2;
  t: Vec2;
  n: Vec2;
  city: Vec2;
}

const SITES: Site[] = [
  {
    mapId: 'surabaya',
    M: { x: 6600, z: -4500 }, // the Tanjung Perak waterfront
    t: { x: -0.9655394492192718, z: 0.26025674247047875 },
    n: { x: 0.26025674247047875, z: 0.9655394492192718 },
    city: { x: 7647, z: -4162 },
  },
  {
    mapId: 'batam',
    M: { x: 8000, z: -9400 }, // the tip of Batu Ampar
    t: { x: -0.9994257840184083, z: -0.03388365740574318 },
    n: { x: -0.03388365740574318, z: 0.9994257840184083 },
    city: { x: 7471, z: -7529 },
  },
];

const SAVED_AT = '2027-01-12T09:00:00.000Z';
const SNAPSHOT_EVERY = 30; // steps; about half a worker tick at 1200x
const HOUR = 3600;

const at = (a: Vec2, d: Vec2, k: number): Vec2 => ({ x: a.x + d.x * k, z: a.z + d.z * k });
const angle = (d: Vec2) => Math.atan2(-d.z, d.x);

function road(a: Vec2, b: Vec2): StructureShape {
  return {
    type: 'road',
    center: { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 },
    rotation: Math.atan2(a.z - b.z, b.x - a.x),
    lengthM: Math.hypot(b.x - a.x, b.z - a.z),
    widthM: 10,
    oneWay: false,
  };
}

/**
 * The terminal: a 300 m quay across the coastline (front to the sea), a
 * road from it straight inland to a gate, the two container yards on
 * either side of that road, and a road from the far end of the gate to the
 * city road.
 */
function layout({ M, t, n, city }: Site): StructureShape[] {
  const roadEnd = 300; // meters inland
  const gateLen = rules.gate.lengthM;
  const beyondGate = at(M, n, roadEnd + gateLen + 20);
  // 15 slots x 6 rows + 1 truck lane (GDD 4.3.3), the truck lane toward the
  // road, with the reach stackers' 10 m strip between (road half 5 m).
  const size = yardShapeSize(15, 6, rules.yard);
  const off = 5 + rules.yard.reachStackerApronM + size.widthM / 2;
  const yards = [1, -1].map((side, i): YardBlockShape => {
    // The block's left (its rows) away from the road, so its right (the truck lane) toward it.
    const left = { x: n.z, z: -n.x };
    const away = (left.x * t.x + left.z * t.z) * side > 0;
    return {
      type: 'yardBlock',
      center: at(at(M, n, 160), t, side * off),
      rotation: angle(n) + (away ? 0 : Math.PI),
      ...size,
      use: i === 0 ? 'import' : 'export',
    };
  });
  // Each yard's one-way loop off the road (GDD 4.3.3): the road's middle across the block.
  const loop = (b: YardBlockShape) => {
    const d = angleToDir(b.rotation);
    const across = (M.x - b.center.x) * d.z - (M.z - b.center.z) * d.x;
    return oneWayLoop(b, across, 15);
  };
  return [
    { type: 'quay', center: at(M, n, -20), rotation: angle(t), lengthM: 300, widthM: 60 },
    road(at(M, n, 10), at(M, n, roadEnd)),
    ...yards,
    {
      type: 'gate',
      center: at(M, n, roadEnd + gateLen / 2),
      rotation: angle(n),
      ...rules.gate,
    },
    road(at(M, n, roadEnd + gateLen), beyondGate),
    road(beyondGate, city),
    ...yards.flatMap(loop),
  ];
}

/** Sends a command as the UI does; fails the test when it is refused. */
function send(w: World, cmd: Command): CommandResult & { ok: true } {
  const result = applyCommand(w, cmd);
  if (!result.ok)
    throw new Error(`${cmd.type} ditolak: ${result.reason} ${JSON.stringify(result.issues ?? [])}`);
  return result;
}

/** A game that runs like the worker: steps, and a snapshot every few steps. */
class Game {
  events: SimEvent[] = [];
  private steps = 0;
  constructor(public w: World) {}

  run(done: (w: World) => boolean, limitS: number): void {
    const end = this.w.gameTime + limitS;
    while (!done(this.w)) {
      if (this.w.gameTime >= end)
        throw new Error(`belum selesai setelah ${limitS / HOUR} jam game`);
      stepWorld(this.w);
      if (++this.steps % SNAPSHOT_EVERY === 0) this.events.push(...buildSnapshot(this.w).events);
    }
  }

  /** Runs on for this many game seconds. */
  advance(seconds: number): void {
    const end = this.w.gameTime + seconds;
    this.run((w) => w.gameTime >= end, seconds + 1);
  }
}

function play(site: Site): void {
  const w0 = createWorld({ mapId: site.mapId, mode: 'career', seed: 29 });
  const game = new Game(w0);
  const startMoney = w0.money;

  // 1. Build the whole terminal in one plan, as in the design mode.
  const first = w0.nextId;
  const items: PlanItem[] = layout(site).map((shape, i) => ({
    key: i + 1,
    action: 'build',
    shape,
  }));
  send(w0, { type: 'applyPlan', plan: { items } });
  const [quayId, , importId, exportId] = [first, first + 1, first + 2, first + 3];
  expect(w0.pathWarnings).toEqual([]);
  expect(typeof dealerEntry(w0)).not.toBe('string');
  expect(w0.money).toBeLessThan(startMoney);

  // 2. Buy the equipment on the equipment screen.
  send(w0, { type: 'buyEquipment', equipmentId: 'hmc-lhm-420', count: 1 });
  send(w0, { type: 'buyEquipment', equipmentId: 'reach-stacker-45', count: 2 });
  send(w0, { type: 'buyEquipment', equipmentId: 'terminal-truck', count: 4 });
  send(w0, { type: 'buyEquipment', equipmentId: 'tug-asd-28', count: 1 });

  // 3. Wait for every unit, then post the land units from their panel.
  // (A unit is in w.units from when it is on its way by road or at sea on
  // its own; one on a carrier only once it is put on the quay.)
  game.run(
    (x) => x.units.length === 8 && x.units.every((u) => u.state !== 'delivering'),
    4 * 24 * HOUR,
  );
  const w = game.w;
  const of = (id: string): Unit[] => w.units.filter((u) => u.equipmentId === id);
  const postOf = (u: Unit, post: UnitPost) => send(w, { type: 'assignUnit', unitId: u.id, post });
  postOf(of('hmc-lhm-420')[0]!, { at: 'quay', quayId });
  const [stackerA, stackerB] = of('reach-stacker-45');
  postOf(stackerA!, { at: 'yard', blockId: importId });
  postOf(stackerB!, { at: 'yard', blockId: exportId });
  for (const truck of of('terminal-truck')) postOf(truck, { at: 'pool' });

  // 4. Accept the next contract offer on the contract screen.
  game.run((x) => x.contracts.offers.length > 0, 3 * 24 * HOUR);
  const offer = game.w.contracts.offers[0]!;
  send(game.w, { type: 'acceptContract', offerId: offer.id });

  // 5. The ship comes to the anchorage; the tugboat fetches it by itself.
  const shipOf = (x: World) => x.ships.find((s) => s.contractId === offer.id);
  game.run((x) => shipOf(x)?.state === 'anchored', 3 * 24 * HOUR);

  // 6. Halfway through the visit: save, and go on with only the save text.
  game.run((x) => shipOf(x)?.state === 'berthed' && x.vehicles.length > 0, 12 * HOUR);
  game.advance(20 * 60); // some containers moved, some still to move
  const json = saveWorld(game.w, SAVED_AT);
  const loaded = loadPlayableWorld(json);
  expect(saveWorld(loaded, SAVED_AT)).toBe(json);
  expect(loaded.mapId).toBe(site.mapId);
  game.w = loaded;

  // 7. The visit ends: the tugboat pulls the ship off and the contract closes.
  game.run((x) => x.contracts.history.length > 0, 3 * 24 * HOUR);
  const record = game.w.contracts.history[0]!;
  expect(record.id).toBe(offer.id);
  expect(['met', 'late']).toContain(record.outcome);
  const income = game.w.ledger.filter((e) => e.kind === 'stevedoring');
  expect(income.reduce((sum, e) => sum + e.amount, 0)).toBeGreaterThan(0);
  expect(game.w.visits).toHaveLength(1);
  expect(game.events.some((e) => e.type === 'shipBerthed')).toBe(true);
  expect(game.events.some((e) => e.type === 'gameOver')).toBe(false);
  expect(game.w.gameOver).toBeNull();

  // The finished game saves and loads too.
  const end = saveWorld(game.w, SAVED_AT);
  expect(saveWorld(loadPlayableWorld(end), SAVED_AT)).toBe(end);
}

describe('one MVP round on the real maps', () => {
  for (const site of SITES) {
    it(`${site.mapId}: build, buy, post, contract, tugboat, serve, save and load`, () => {
      play(site);
    }, 120_000);
  }
});
