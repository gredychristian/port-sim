// The sea of a running game (sim/sea.ts): quays ships cannot reach from
// the map edge get a warning (berthUnreachable, GDD 3.6), and no ship is
// sent to them.
import { describe, expect, it } from 'vitest';
import type { PlanItem } from '../shared/plan';
import { heightmapFromLand } from '../shared/terrain/coast';
import type { GameMap, QuayShape, StructureShape, TrestleShape } from '../shared/types';
import { applyPlan } from './build';
import { seaOf, updateSeaWarnings } from './sea';
import { buildSnapshot } from './snapshot';
import { spawnShip } from './systems/ships';
import { chooseBerth } from './systems/tugs';
import { createWorld, type World } from './world';
import { built } from '../shared/testing/built';
import { staffQuays } from './testing/terminal';

const NORTH = Math.PI / 2;

const box = (x1: number, z1: number, x2: number, z2: number) => [
  { x: x1, z: z1 },
  { x: x2, z: z1 },
  { x: x2, z: z2 },
  { x: x1, z: z2 },
];

/**
 * Land x 0..6000, z -6000..0 (past the west and south map edges) with a
 * lagoon inside it, x 2000..4000, z -4000..-2000, closed all round. With
 * channelM > 0 a channel that wide joins the lagoon to the sea in the
 * north (x 2400 .. 2400 + channelM): then the land is one ring with an
 * inlet, so no two edges lie on each other.
 */
function lagoonMap(channelM = 0): GameMap {
  const cx = 2400;
  const rings =
    channelM > 0
      ? [
          [
            { x: -1000, z: 1000 },
            { x: 6000, z: 1000 },
            { x: 6000, z: -6000 },
            { x: cx + channelM, z: -6000 },
            { x: cx + channelM, z: -4000 },
            { x: 4000, z: -4000 },
            { x: 4000, z: -2000 },
            { x: 2000, z: -2000 },
            { x: 2000, z: -4000 },
            { x: cx, z: -4000 },
            { x: cx, z: -6000 },
            { x: -1000, z: -6000 },
          ],
        ]
      : [box(-1000, -6000, 6000, 1000), box(2000, -4000, 4000, -2000)];
  return {
    id: 'lagoon',
    name: 'Lagoon',
    sizeM: 15000,
    terrain: heightmapFromLand(rings),
    roads: [],
    attribution: [],
  };
}

/** On the lagoon's west shore (x = 2000), its front facing east, into the lagoon. */
const LAGOON_QUAY: QuayShape = {
  type: 'quay',
  center: { x: 2000, z: -3000 },
  rotation: NORTH,
  lengthM: 300,
  widthM: 60,
};

/** On the open east coast (x = 6000), its front facing east, out to sea. */
const COAST_QUAY: QuayShape = { ...LAGOON_QUAY, center: { x: 6000, z: -3000 } };

function world(map: GameMap): World {
  const w = createWorld({ mapId: 'lagoon', mode: 'sandbox', seed: 5 });
  w.map = map;
  w.money = 1e12;
  w.nextId = 100;
  return w;
}

let key = 0;
function build(w: World, ...shapes: StructureShape[]): void {
  const items: PlanItem[] = shapes.map((shape) => ({ key: ++key, action: 'build', shape }));
  const result = applyPlan(w, { items });
  if (!result.ok) throw new Error(result.reason);
  staffQuays(w); // ships go only to a quay with an HMC (GDD 3.4.5.1)
}

function anchoredShip(w: World) {
  const s = spawnShip(w, {
    classId: 'feeder-1000',
    lineId: 'lembayung',
    name: 'MV Uji',
    contractId: 0,
  });
  if (typeof s === 'string') throw new Error(s);
  s.pos = { ...s.anchorSpot! };
  s.route = [];
  s.state = 'anchored';
  s.anchoredSince = w.gameTime;
  return s;
}

describe('quays ships cannot reach', () => {
  it('a quay in a closed lagoon gets a warning, an event, and no ships', () => {
    const w = world(lagoonMap());
    build(w, LAGOON_QUAY);
    expect(w.seaWarnings).toEqual([{ quayId: 100, at: LAGOON_QUAY.center }]);
    expect(w.events).toContainEqual({ type: 'berthUnreachable', quayId: 100 });
    const snap = buildSnapshot(w);
    expect(snap.seaWarnings).toEqual(w.seaWarnings);
    expect(buildSnapshot(w).seaWarnings).toBeNull(); // sent only when it changes
    expect(chooseBerth(w, anchoredShip(w))).toMatch(/tidak bisa dicapai kapal dari laut lepas/);
  });

  it('a lagoon joined to the sea by a channel too narrow for the ship is still cut off', () => {
    const w = world(lagoonMap(150));
    build(w, LAGOON_QUAY);
    expect(w.seaWarnings.map((x) => x.quayId)).toEqual([100]);
  });

  it('a lagoon joined by a wide channel can be reached', () => {
    const w = world(lagoonMap(1200));
    build(w, LAGOON_QUAY);
    expect(w.seaWarnings).toEqual([]);
    expect(chooseBerth(w, anchoredShip(w))).toMatchObject({ quayId: 100 });
  });

  it('a quay on the open coast has no warning, and ships go to it, not to the cut-off one', () => {
    const w = world(lagoonMap());
    build(w, LAGOON_QUAY, COAST_QUAY);
    expect(w.seaWarnings.map((x) => x.quayId)).toEqual([100]);
    expect(chooseBerth(w, anchoredShip(w))).toMatchObject({ quayId: 101 });
  });

  it('warns once: building something else sends no new event for the same quay', () => {
    const w = world(lagoonMap());
    build(w, LAGOON_QUAY);
    w.events = [];
    build(w, COAST_QUAY);
    expect(w.events.filter((e) => e.type === 'berthUnreachable')).toEqual([]);
  });

  it('a trestle that closes a channel is seen at once (the sea grid is made again)', () => {
    const w = world(lagoonMap(1200));
    build(w, LAGOON_QUAY);
    const before = seaOf(w);
    expect(w.seaWarnings).toEqual([]);
    // Right across the channel, x 2350..3650 at z -5000.
    const trestle: TrestleShape = {
      type: 'trestle',
      center: { x: 3000, z: -5000 },
      rotation: 0,
      lengthM: 1300,
      widthM: 10,
    };
    // Built straight into the world: a trestle must end at a quay in a plan.
    w.structures.push(built(w.nextId++, trestle));
    updateSeaWarnings(w, { events: true });
    expect(seaOf(w)).not.toBe(before);
    expect(w.seaWarnings.map((x) => x.quayId)).toEqual([100]);
  });
});
