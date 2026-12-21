// The sea of the world's map for ships and tugboats (GDD 3.6, docs/
// architecture.md "Jalur kapal (grid laut)").
//
// - The sea grid (nav/seaGrid.ts) is made from the terrain and the quays
//   and trestles, when first needed, and made again when either changes
//   (seaOf). Never saved: a loaded game makes it again from the same data.
// - The places at sea are chosen on it, the same way every time:
//   - the anchorage: the open water nearest the map center that is
//     reachable from the map edge, with room for the whole circle
//     (rules.json sea.anchorageRadiusM; less when no water is that wide);
//   - the entry: the point of the map edge where ships come in and leave
//     (the widest water, then the nearest to the anchorage);
//   - the tugboat base: past the anchorage's edge (sea.tugBaseOffsetM),
//     toward the map center (or the nearest coast).
// - seaRoute: a ship's (or tugboat's) route between two points, over water
//   wide enough for its hull, never over land.
// - Quays whose berth cannot be reached from the map edge get a warning
//   (updateSeaWarnings, SimEvent berthUnreachable) and are not chosen as
//   berths (systems/tugs.ts chooseBerth).
import type { SeaWarning } from '../shared/protocol';
import { rectCorners } from '../shared/geometry';
import type {
  EquipmentData,
  MapAnchorage,
  RulesData,
  ShipClass,
  ShipsData,
  Vec2,
} from '../shared/types';
import type { Heightmap } from '../shared/terrain/heightmap';
import equipmentJson from '../data/equipment.json';
import rulesJson from '../data/rules.json';
import shipsJson from '../data/ships.json';
import {
  buildSeaGrid,
  linkPoint,
  reachable,
  seaPath,
  vertexAt,
  vertexPos,
  type SeaGrid,
} from './nav/seaGrid';
import { approachPoint, quayTooNarrow, type Quay } from './quays';
import type { World } from './world';

const rules: RulesData = rulesJson;
const shipsData: ShipsData = shipsJson;
const equipment = equipmentJson as EquipmentData;

export interface SeaNav {
  grid: SeaGrid;
  anchorage: MapAnchorage | null; // null = no open water reachable from the map edge
  entry: Vec2 | null; // where ships come in from the map edge, and leave
  tugBase: { at: Vec2; side: Vec2 } | null; // idle tugboats line up from `at` along `side`
}

/** The sea of the world, with what it was made from (World.sea, never saved). */
export interface SeaCache {
  terrain: Heightmap;
  key: string;
  nav: SeaNav;
}

/** The ship class that names the berth warnings: contract ships (rules.json contracts.shipClassId). */
const WARN_CLASS: ShipClass =
  shipsData.classes.find((c) => c.id === rules.contracts.shipClassId) ?? shipsData.classes[0]!;

/** The widest hull that comes to the terminal in the MVP: contract ships and equipment carriers. */
const WIDEST_BEAM_M = Math.max(WARN_CLASS.beamM, shipsData.carrier.beamM);

/** Clearance a hull of this beam needs on the sea grid. */
export function needM(beamM: number): number {
  return beamM / 2 + rules.sea.marginM;
}

/** Beam of a tugboat (its footprint width, equipment.json). */
export function tugBeamM(equipmentId: string): number {
  return equipment.items.find((i) => i.id === equipmentId)?.footprint.widthM ?? 10;
}

function isObstacle(s: { type: string }): boolean {
  return s.type === 'quay' || s.type === 'trestle';
}

/** The sea of the world's map, made again when the terrain or the quays and trestles changed. null = no map. */
export function seaOf(w: World): SeaNav | null {
  if (!w.map) return null;
  const obstacles = w.structures.filter(isObstacle);
  const key = obstacles
    .map((s) => `${s.id}:${s.center.x},${s.center.z},${s.rotation},${s.lengthM},${s.widthM}`)
    .join('|');
  if (w.sea && w.sea.terrain === w.map.terrain && w.sea.key === key) return w.sea.nav;
  const grid = buildSeaGrid(
    w.map.terrain,
    obstacles.map((s) => rectCorners(s.center, s.rotation, s.lengthM, s.widthM)),
  );
  const nav = placesAtSea(grid);
  w.sea = { terrain: w.map.terrain, key, nav };
  return nav;
}

function placesAtSea(grid: SeaGrid): SeaNav {
  const n = grid.size;
  const need = needM(WIDEST_BEAM_M);
  const reach = reachable(grid, need);
  const mid = { x: grid.extentM / 2, z: -grid.extentM / 2 };
  const d = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.z - b.z);

  // Anchorage: room for the whole circle, nearest the map center.
  const radius = rules.sea.anchorageRadiusM;
  let center = -1;
  let best = Infinity;
  let widest = -1;
  for (let i = 0; i < n * n; i++) {
    if (!reach[i]) continue;
    if (widest < 0 || grid.clearM[i]! > grid.clearM[widest]!) widest = i;
    if (grid.clearM[i]! < radius + need) continue;
    const dm = d(vertexPos(grid, i), mid);
    if (dm < best) {
      best = dm;
      center = i;
    }
  }
  if (center < 0 && widest < 0) return { grid, anchorage: null, entry: null, tugBase: null };
  const anchorR =
    center >= 0 ? radius : Math.max(rules.ships.anchorSpacingM / 2, grid.clearM[widest]! - need);
  const at = vertexPos(grid, center >= 0 ? center : widest);
  const anchorage: MapAnchorage = { center: [at.x, at.z], radius: anchorR };

  // Entry: on the map edge, the widest water (up to 1.5 km), then the nearest to the anchorage.
  let entry = -1;
  let entryScore = -Infinity;
  const edge = (c: number, r: number) => c === 0 || r === 0 || c === n - 1 || r === n - 1;
  for (let i = 0; i < n * n; i++) {
    const c = i % n;
    if (!reach[i] || !edge(c, (i - c) / n)) continue;
    const score = Math.min(grid.clearM[i]!, 1500) * 1e3 - d(vertexPos(grid, i), at);
    if (score > entryScore) {
      entryScore = score;
      entry = i;
    }
  }

  // Tugboat base: past the anchorage's edge, toward the map center, or else the nearest coast.
  let dir = { x: mid.x - at.x, z: mid.z - at.z };
  if (Math.hypot(dir.x, dir.z) < 1) {
    let coast = -1;
    let coastD = Infinity;
    for (let i = 0; i < n * n; i++) {
      if (!grid.blocked[i]) continue;
      const dc = d(vertexPos(grid, i), at);
      if (dc < coastD) {
        coastD = dc;
        coast = i;
      }
    }
    dir =
      coast >= 0
        ? { x: vertexPos(grid, coast).x - at.x, z: vertexPos(grid, coast).z - at.z }
        : { x: 0, z: 1 };
  }
  const len = Math.hypot(dir.x, dir.z) || 1;
  const along = { x: dir.x / len, z: dir.z / len };
  const want = {
    x: at.x + along.x * (anchorR + rules.sea.tugBaseOffsetM),
    z: at.z + along.z * (anchorR + rules.sea.tugBaseOffsetM),
  };
  // The reachable point nearest to it: tugboats are narrower than ships,
  // but they sail with the ships, so the ships' water is used.
  let base = -1;
  let baseD = Infinity;
  for (let i = 0; i < n * n; i++) {
    if (!reach[i]) continue;
    const db = d(vertexPos(grid, i), want);
    if (db < baseD) {
      baseD = db;
      base = i;
    }
  }
  return {
    grid,
    anchorage,
    entry: entry >= 0 ? vertexPos(grid, entry) : null,
    tugBase: base >= 0 ? { at: vertexPos(grid, base), side: { x: -along.z, z: along.x } } : null,
  };
}

/**
 * A route over the sea for a hull of this beam, from `from` to `to`: the
 * points to sail through, `to` last. null when the sea has no way.
 */
export function seaRoute(w: World, from: Vec2, to: Vec2, beamM: number): Vec2[] | null {
  const nav = seaOf(w);
  if (!nav) return null;
  return seaPath(nav.grid, from, to, {
    halfBeamM: beamM / 2,
    needM: needM(beamM),
    linkM: rules.sea.linkMaxM,
  });
}

/** seaRoute, or straight to `to` when the sea has no way (a quay cut off after a ship came to it). */
export function seaRouteOrStraight(w: World, from: Vec2, to: Vec2, beamM: number): Vec2[] {
  return seaRoute(w, from, to, beamM) ?? [{ ...to }];
}

/** True when a ship of this class can sail from the map edge to its berth atM along the quay. */
export function berthReachable(w: World, quay: Quay, atM: number, cls: ShipClass): boolean {
  const nav = seaOf(w);
  if (!nav || !w.map) return false;
  const a = approachPoint(quay, w.map, atM, cls);
  const reach = reachable(nav.grid, needM(cls.beamM));
  return linkPoint(nav.grid, reach, a, cls.beamM / 2, rules.sea.linkMaxM) !== null;
}

/** True when a point is on the sea grid's water reachable from the map edge for this beam. */
export function onOpenWater(w: World, p: Vec2, beamM: number): boolean {
  const nav = seaOf(w);
  if (!nav) return false;
  return reachable(nav.grid, needM(beamM))[vertexAt(nav.grid, p)] === 1;
}

/**
 * Finds the quays ships cannot reach (for a contract ship, at the middle
 * of the quay front) again. events = true sends a berthUnreachable event
 * for each quay that was fine before (not after load).
 */
export function updateSeaWarnings(w: World, opts: { events: boolean }): void {
  const warnings: SeaWarning[] = [];
  if (w.map) {
    for (const s of w.structures) {
      if (s.type !== 'quay') continue;
      if (!berthReachable(w, s, s.lengthM / 2, WARN_CLASS)) {
        warnings.push({ quayId: s.id, at: { ...s.center } });
      } else if (quayTooNarrow(s)) {
        warnings.push({ quayId: s.id, at: { ...s.center }, narrow: true }); // an old quay
      }
    }
  }
  if (opts.events) {
    const before = new Set(w.seaWarnings.map((x) => x.quayId));
    for (const x of warnings) {
      if (x.narrow) continue;
      if (!before.has(x.quayId)) w.events.push({ type: 'berthUnreachable', quayId: x.quayId });
    }
  }
  if (JSON.stringify(warnings) !== JSON.stringify(w.seaWarnings)) {
    w.seaWarnings = warnings;
    w.seaWarningsChanged = true;
  }
}
