// The Batam map preset (Task 28) in a real game: a new game there uses the
// Batam map, ships sail in at sea to its anchorage, the build rules work
// on its coast, and a save keeps the site, so loading it brings back Batam
// and not Surabaya.
import { describe, expect, it } from 'vitest';
import rules from '../src/data/rules.json';
import { isOnLand } from '../src/shared/map';
import type { MapPreset, StructureShape, Vec2 } from '../src/shared/types';
import { applyPlan } from '../src/sim/build';
import { getMapPreset } from '../src/sim/maps';
import { loadPlayableWorld, saveWorld } from '../src/sim/save/serialize';
import { anchorSpots, laneOutside, spawnShip } from '../src/sim/systems/ships';
import { runUntil } from '../src/sim/testing/terminal';
import { createWorld, type World } from '../src/sim/world';

const SAVED_AT = '2027-01-10T10:00:00.000Z';

function batam(): MapPreset {
  const map = getMapPreset('batam');
  if (!map) throw new Error('src/data/maps/batam.json belum dibuat');
  return map;
}

function batamWorld(): World {
  const w = createWorld({ mapId: 'batam', mode: 'sandbox', seed: 2028 });
  w.money = 1e12;
  return w;
}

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
    expect(w.map).toBe(batam());
    expect(w.map!.name).toBe('Batam');
    expect(w.map!.attribution.join(' ')).toContain('OpenStreetMap');
  });

  it('has its anchorage and shipping lane at sea, the lane starting at the map edge', () => {
    const map = batam();
    const lane = laneOutside(map);
    expect(Math.min(...lane.map((p) => p.z))).toBeLessThan(-14_900); // north edge
    for (const a of map.anchorage) {
      const spots = anchorSpots(a, rules.ships.anchorSpacingM);
      expect(spots.length).toBeGreaterThan(1);
      for (const spot of spots) expect(isOnLand(map, spot)).toBe(false);
      // Sailing from the lane to any spot stays at sea.
      for (const spot of spots) {
        expect(along([...lane, spot]).some((p) => isOnLand(map, p))).toBe(false);
      }
    }
  });

  it('a ship sails in along the lane and anchors', () => {
    const w = batamWorld();
    const ship = spawnShip(w, {
      classId: 'feeder-1700',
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
    const onLand = applyPlan(w, {
      items: [{ key: 1, action: 'build', shape: yard({ x: 6000, z: -8000 }) }],
    });
    expect(onLand.ok).toBe(true);
    const atSea = applyPlan(w, {
      items: [{ key: 2, action: 'build', shape: yard({ x: 9500, z: -12_000 }) }],
    });
    expect(atSea.ok).toBe(false);
  });

  it('a save keeps the site: loading it brings back Batam, and saves the same JSON again', () => {
    const w = batamWorld();
    applyPlan(w, { items: [{ key: 1, action: 'build', shape: yard({ x: 6000, z: -8000 }) }] });
    const ship = spawnShip(w, {
      classId: 'feeder-1700',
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
    expect(loaded.map).toBe(batam());
    expect(loaded.map).not.toBe(getMapPreset('surabaya'));
    expect(loaded.ships[0]!.pos).toEqual(ship.pos);
    expect(saveWorld(loaded, SAVED_AT)).toBe(json);
  });
});
