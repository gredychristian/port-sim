// The Batam map preset (Task 28, terrain of Task 30) in a real game: a new
// game there uses the Batam heightmap, ships sail in from the map edge to
// the anchorage the sea grid picked without crossing land, the build rules
// work on its coast, and a save keeps the site, so loading it brings back
// Batam and not Surabaya.
import { describe, expect, it } from 'vitest';
import rules from '../src/data/rules.json';
import { isOnLand } from '../src/shared/map';
import type { GameMap, StructureShape, Vec2 } from '../src/shared/types';
import { applyPlan } from '../src/sim/build';
import { getMapPreset } from '../src/sim/maps';
import { loadPlayableWorld, saveWorld } from '../src/sim/save/serialize';
import { seaOf, seaRoute } from '../src/sim/sea';
import { anchorSpots, spawnShip } from '../src/sim/systems/ships';
import { runUntil } from '../src/sim/testing/terminal';
import { createWorld, type World } from '../src/sim/world';

const SAVED_AT = '2027-01-10T10:00:00.000Z';

function batamWorld(): World {
  const w = createWorld({ mapId: 'batam', mode: 'sandbox', seed: 2028 });
  w.money = 1e12;
  return w;
}

const LAND = { x: 9000, z: -6500 }; // on Batam island, south of Batu Ampar
const SEA = { x: 9500, z: -12_000 }; // the Singapore Strait

const onLand = (map: GameMap) => (p: Vec2) => isOnLand(map, p);

/** Points every 50 m along a polyline. */
function along(points: Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 50);
    for (let k = 0; k <= n; k++) {
      out.push({ x: a.x + ((b.x - a.x) * k) / n, z: a.z + ((b.z - a.z) * k) / n });
    }
  }
  return out;
}

function yard(center: Vec2): StructureShape {
  return { type: 'yardBlock', center, rotation: 0, lengthM: 200, widthM: 40, use: 'import' };
}

describe('Batam map', () => {
  it('a new game in Batam uses the Batam preset, with its attribution', () => {
    const w = batamWorld();
    expect(w.mapId).toBe('batam');
    expect(getMapPreset('batam')).not.toBeNull();
    expect(w.map!.id).toBe('batam');
    expect(w.map!.name).toBe('Batam');
    expect(w.map!.attribution.join(' ')).toContain('OpenStreetMap');
    expect(isOnLand(w.map!, LAND)).toBe(true);
    expect(isOnLand(w.map!, SEA)).toBe(false);
  });

  it('enters at the map edge and reaches every anchor spot at sea', () => {
    const w = batamWorld();
    const sea = seaOf(w)!;
    const map = w.map!;
    const e = sea.entry!;
    expect(Math.min(e.x, 15_000 - e.x, -e.z, 15_000 + e.z)).toBeLessThan(1);
    const spots = anchorSpots(sea.anchorage!, rules.ships.anchorSpacingM);
    expect(spots.length).toBeGreaterThan(1);
    for (const spot of spots) {
      expect(isOnLand(map, spot)).toBe(false);
      const route = seaRoute(w, e, spot, 32)!;
      expect(route).not.toBeNull();
      expect(along([e, ...route]).some(onLand(map))).toBe(false);
    }
  });

  it('a ship sails in from the map edge and anchors', () => {
    const w = batamWorld();
    const ship = spawnShip(w, {
      classId: 'feeder-1000',
      lineId: 'lembayung',
      name: 'MV Batam',
      contractId: 0,
    });
    if (typeof ship === 'string') throw new Error(ship);
    runUntil(w, () => ship.state === 'anchored');
    expect(ship.pos).toEqual(ship.anchorSpot);
  });

  it('builds a container yard on land and refuses one at sea', () => {
    const w = batamWorld();
    const built = applyPlan(w, {
      items: [{ key: 1, action: 'build', shape: yard(LAND) }],
    });
    expect(built.ok).toBe(true);
    const atSea = applyPlan(w, {
      items: [{ key: 2, action: 'build', shape: yard(SEA) }],
    });
    expect(atSea.ok).toBe(false);
  });

  it('a save keeps the site: loading it brings back Batam, and saves the same JSON again', () => {
    const w = batamWorld();
    applyPlan(w, { items: [{ key: 1, action: 'build', shape: yard(LAND) }] });
    const ship = spawnShip(w, {
      classId: 'feeder-1000',
      lineId: 'lembayung',
      name: 'MV Batam',
      contractId: 0,
    });
    if (typeof ship === 'string') throw new Error(ship);
    runUntil(w, () => w.gameTime >= 600);

    const json = saveWorld(w, SAVED_AT);
    expect(JSON.parse(json).mapId).toBe('batam');
    const loaded = loadPlayableWorld(json);
    expect(loaded.mapId).toBe('batam');
    expect(loaded.map!.id).toBe('batam');
    expect(loaded.map!.terrain.heights).toEqual(w.map!.terrain.heights); // flattened yard kept
    expect(loaded.ships[0]!.pos).toEqual(ship.pos);
    expect(saveWorld(loaded, SAVED_AT)).toBe(json);
  });
});
