// The tutorial's example terminal (GDD 7.5.7.2, src/data/tutorial.json),
// played in the sim on both real maps: drawn with the design mode's own
// drawing functions (ui/tutorialLayout.ts), approved in one plan, then the
// tutorial's equipment (1 HMC, 2 RTG, 4 trucks, 1 tugboat), the first
// contract, and its ship served. Like tests/mvpPlaythrough.test.ts, only
// commands, as the UI sends them, with a snapshot every few steps.
//
// It checks what the tutorial promises the player: the plan is accepted
// with no path or sea warning, the HMC and both RTGs are put down on the
// quay by the carrier, an RTG fits each container yard (its rows are the
// RTG's span), the trucks drive through each yard's truck lane from its
// start (the short side nearest the quay, where road B comes past it) to
// its far end (GDD 4.3.3), and the first contract ends with the ship
// served (not missed).
import { describe, expect, it } from 'vitest';
import type { Command, CommandResult } from '../src/shared/protocol';
import type { PlanItem } from '../src/shared/plan';
import { shapePolygon } from '../src/shared/plan';
import { angleToDir, pointInPolygon } from '../src/shared/geometry';
import { yardSize } from '../src/shared/yard';
import type {
  Structure,
  TutorialData,
  TutorialLayout,
  Vec2,
  YardBlockShape,
} from '../src/shared/types';
import tutorialJson from '../src/data/tutorial.json';
import equipmentJson from '../src/data/equipment.json';
import { BUILD_RULES } from '../src/sim/build';
import { stepWorld } from '../src/sim/clock';
import { applyCommand } from '../src/sim/commands';
import { buildSnapshot } from '../src/sim/snapshot';
import { yardPath } from '../src/sim/yardTraffic';
import { createWorld, type World } from '../src/sim/world';
import { exampleObjects, sameAsExample } from '../src/ui/tutorialLayout';

// JSON arrays come in as number[][]; the points are pairs (checked in tests/tutorialLayout.test.ts).
const tutorial = tutorialJson as unknown as TutorialData;
const HOUR = 3600;
const SNAPSHOT_EVERY = 30;
const RTG = 'rtg-6-1';

function layoutOf(mapId: string): TutorialLayout {
  const { yardSlots, yardRows, roadWidthM } = tutorial;
  return { ...tutorial.maps[mapId]!, yardSlots, yardRows, roadWidthM };
}

function send(w: World, cmd: Command): CommandResult & { ok: true } {
  const result = applyCommand(w, cmd);
  if (!result.ok)
    throw new Error(`${cmd.type} ditolak: ${result.reason} ${JSON.stringify(result.issues ?? [])}`);
  return result;
}

function posOf(w: World, id: number): Vec2 | null {
  return w.units.find((u) => u.id === id)?.pos ?? w.vehicles.find((v) => v.id === id)?.pos ?? null;
}

/** A truck seen in a yard's truck lane: where it was along the path, and on the map. */
interface LaneSeen {
  s: number;
  at: Vec2;
}

function play(mapId: string): void {
  const layout = layoutOf(mapId);
  const w = createWorld({ mapId, mode: 'career', seed: 29 });
  const objects = exampleObjects(layout, BUILD_RULES);

  // 1. The whole example in one plan.
  const shapes = objects.flatMap((o) => o.shapes);
  const items: PlanItem[] = shapes.map((shape, i) => ({ key: i + 1, action: 'build', shape }));
  send(w, { type: 'applyPlan', plan: { items } });
  expect(w.pathWarnings).toEqual([]);
  expect(w.seaWarnings).toEqual([]);
  const idOf = (key: string) => {
    const example = objects.find((o) => o.key === key)!.shapes[0]!;
    return w.structures.find((x) => sameAsExample(example, x))!.id;
  };
  const quayId = idOf('quay');
  const yardIds = [idOf('yard:0'), idOf('yard:1')];
  const quay = w.structures.find((x) => x.id === quayId)!;

  // RTG 6+1 fits both yards: as many rows as its span.
  const span = equipmentJson.items.find((e) => e.id === RTG)!.specs.spanRows;
  for (const id of yardIds) {
    const y = w.structures.find((x) => x.id === id) as YardBlockShape;
    expect(yardSize(y, BUILD_RULES.yard).rows).toBe(span);
  }
  send(w, { type: 'setYardUse', blockId: yardIds[1]!, use: 'export' });

  // In at each yard's start (its first click, near the quay), out at its far end.
  const compass: Record<string, Vec2> = {
    east: { x: 1, z: 0 },
    west: { x: -1, z: 0 },
    south: { x: 0, z: 1 },
    north: { x: 0, z: -1 },
  };
  const paths = new Map<number, ReturnType<typeof yardPath>>();
  const lengthOf = new Map<number, Vec2>(); // the way the trucks drive in each yard's lane
  for (const [i, id] of yardIds.entries()) {
    const y = w.structures.find((x) => x.id === id) as Extract<Structure, { type: 'yardBlock' }>;
    const path = yardPath(w, y);
    paths.set(id, path);
    const d = angleToDir(y.rotation);
    const length = compass[layout.yards[i]!.lengthDir]!;
    lengthOf.set(id, length);
    expect(d.x * path.dir * length.x + d.z * path.dir * length.z).toBeGreaterThan(0.99);
  }

  // 2. The tutorial's equipment.
  send(w, { type: 'buyEquipment', equipmentId: 'hmc-lhm-420', count: 1 });
  send(w, { type: 'buyEquipment', equipmentId: RTG, count: 2 });
  send(w, { type: 'buyEquipment', equipmentId: 'terminal-truck', count: 4 });
  send(w, { type: 'buyEquipment', equipmentId: 'tug-asd-28', count: 1 });

  let steps = 0;
  const run = (done: () => boolean, limitS: number, each?: () => void) => {
    const end = w.gameTime + limitS;
    while (!done()) {
      if (w.gameTime >= end) throw new Error(`belum selesai setelah ${limitS / HOUR} jam game`);
      stepWorld(w);
      each?.();
      if (++steps % SNAPSHOT_EVERY === 0) buildSnapshot(w);
    }
  };

  // 3. Wait for all 8; the HMC and the RTGs come down on the quay (where each first stands).
  const firstAt = new Map<number, Vec2>();
  const quayArea = shapePolygon({ ...quay, lengthM: quay.lengthM + 2, widthM: quay.widthM + 2 });
  run(
    () => w.units.length === 8 && w.units.every((u) => u.state !== 'delivering'),
    4 * 24 * HOUR,
    () => {
      for (const u of w.units) {
        if (u.state !== 'delivering' && !firstAt.has(u.id)) firstAt.set(u.id, { ...u.pos });
      }
    },
  );
  const byCarrier = w.units.filter((u) => u.kind === 'hmc' || u.kind === 'rtg');
  expect(byCarrier).toHaveLength(3);
  for (const u of byCarrier) expect(pointInPolygon(firstAt.get(u.id)!, quayArea)).toBe(true);

  // 4. Post them: the HMC to the quay, one RTG to each yard, the trucks to the pool.
  const of = (id: string) => w.units.filter((u) => u.equipmentId === id);
  send(w, { type: 'assignUnit', unitId: of('hmc-lhm-420')[0]!.id, post: { at: 'quay', quayId } });
  of(RTG).forEach((u, i) =>
    send(w, { type: 'assignUnit', unitId: u.id, post: { at: 'yard', blockId: yardIds[i]! } }),
  );
  for (const t of of('terminal-truck'))
    send(w, { type: 'assignUnit', unitId: t.id, post: { at: 'pool' } });

  // 5. The first offer, its ship served, the trucks watched in the truck lanes.
  run(() => w.contracts.offers.length > 0, 3 * 24 * HOUR);
  const offer = w.contracts.offers[0]!;
  send(w, { type: 'acceptContract', offerId: offer.id });
  const seen = new Map<number, LaneSeen[]>(); // by yard id
  const last = new Map<number, LaneSeen>(); // by vehicle id
  let wrongWay = 0;
  run(
    () => w.contracts.history.length > 0,
    4 * 24 * HOUR,
    () => {
      for (const [id, trip] of w.yardTrips) {
        if (!trip.entered || trip.done || trip.parked) continue;
        const at = posOf(w, id);
        if (!at) continue;
        const path = paths.get(trip.blockId)!;
        if (trip.s < path.laneFrom || trip.s > path.laneTo) continue;
        const prev = last.get(id);
        const now = { s: trip.s, at: { ...at } };
        if (prev && trip.s > prev.s + 0.5) {
          const dx = now.at.x - prev.at.x;
          const dz = now.at.z - prev.at.z;
          const way = lengthOf.get(trip.blockId)!;
          if (dx * way.x + dz * way.z <= 0) wrongWay++;
          const list = seen.get(trip.blockId) ?? [];
          list.push(now);
          seen.set(trip.blockId, list);
        }
        last.set(id, now);
      }
    },
  );
  const record = w.contracts.history[0]!;
  expect(record.id).toBe(offer.id);
  expect(record.outcome).not.toBe('missed');
  expect(wrongWay).toBe(0);
  for (const id of yardIds) expect(seen.get(id)?.length ?? 0).toBeGreaterThan(0);
  expect(w.gameOver).toBeNull();
}

describe('the tutorial example terminal in the sim', () => {
  for (const mapId of Object.keys(tutorial.maps)) {
    it(`${mapId}: accepted, equipment landed and posted, trucks in at the quay end, first ship served`, () => {
      play(mapId);
    }, 180_000);
  }
});
