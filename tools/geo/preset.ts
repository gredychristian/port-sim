// A map preset from a cut heightmap (tools/geo/build-geo.ts; coastline from
// OSM, heights from ETOPO): the access
// road from inland near the map center to the map edge, flattened into the
// terrain, and the preset JSON (src/data/maps/<id>.json, type MapPreset).
import { distanceTransform } from '../../src/shared/terrain/distance.ts';
import {
  cellSizeM,
  colX,
  encodeHeights,
  flattenPolygon,
  GROUND_M,
  quantizeHeights,
  rowZ,
  sampleHeight,
  type Heightmap,
} from '../../src/shared/terrain/heightmap.ts';
import type { MapPoint, MapPreset } from '../../src/shared/types.ts';

export interface PresetConfig {
  id: string;
  name: string;
  lat: number;
  lon: number;
  seed: number;
  /**
   * Where the camera of a new game looks (world meters, x and z): land by
   * the coast, with the sea and the access road in view. Picked by hand
   * from a look at the cut map; src/sim/maps.test.ts checks it.
   */
  startView: MapPoint;
}

/** Version of the preset files (src/data/maps/*.json). 3: startView. */
export const PRESET_VERSION = 3;

/** Coastline from OSM (tools/geo/osm.ts), heights from ETOPO (the coarse map). */
export const ATTRIBUTION = [
  '© OpenStreetMap contributors (ODbL)',
  'NOAA ETOPO 2022 (public domain)',
];

const ACCESS_INLAND_M = 400; // the access point lies at least this far from the sea
const ROAD_BEACH_M = 120; // the road keeps at least this far from the sea
export const ACCESS_ROAD_WIDTH_M = 10;

/**
 * The access road: from the land point nearest the map center that is
 * ACCESS_INLAND_M from the sea, over land to the nearest map edge (fewest
 * meters). Points in world meters, the access point first and the map
 * edge last. null when no such road exists.
 */
export function accessRoad(hm: Heightmap): MapPoint[] | null {
  const n = hm.size;
  const cell = cellSizeM(hm);
  const sea = new Uint8Array(n * n);
  for (let i = 0; i < sea.length; i++) sea[i] = hm.heights[i]! < 0 ? 1 : 0;
  const toSea = distanceTransform(sea, n, n);
  const inland = (i: number) => toSea[i]! * cell;

  // The access point.
  const mid = (n - 1) / 2;
  let start = -1;
  let startD = Infinity;
  for (let i = 0; i < n * n; i++) {
    if (inland(i) < ACCESS_INLAND_M) continue;
    const d = Math.hypot((i % n) - mid, Math.floor(i / n) - mid);
    if (d < startD) {
      startD = d;
      start = i;
    }
  }
  if (start < 0) return null;

  // Dijkstra over land vertices far enough from the sea, to the first map edge reached.
  const dist = new Float64Array(n * n).fill(Infinity);
  const prev = new Int32Array(n * n).fill(-1);
  const done = new Uint8Array(n * n);
  dist[start] = 0;
  const heap: [number, number][] = [[0, start]];
  const push = (d: number, i: number) => {
    heap.push([d, i]);
    let k = heap.length - 1;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (heap[p]![0] <= heap[k]![0]) break;
      [heap[p], heap[k]] = [heap[k]!, heap[p]!];
      k = p;
    }
  };
  const pop = (): [number, number] => {
    const top = heap[0]!;
    const last = heap.pop()!;
    if (heap.length > 0) {
      heap[0] = last;
      let k = 0;
      for (;;) {
        const l = 2 * k + 1;
        const r = l + 1;
        let m = k;
        if (l < heap.length && heap[l]![0] < heap[m]![0]) m = l;
        if (r < heap.length && heap[r]![0] < heap[m]![0]) m = r;
        if (m === k) break;
        [heap[m], heap[k]] = [heap[k]!, heap[m]!];
        k = m;
      }
    }
    return top;
  };
  let end = -1;
  while (heap.length > 0) {
    const [d, i] = pop();
    if (done[i]) continue;
    done[i] = 1;
    const c = i % n;
    const r = Math.floor(i / n);
    if (c === 0 || r === 0 || c === n - 1 || r === n - 1) {
      end = i;
      break;
    }
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const j = (r + dr) * n + (c + dc);
        if (done[j] || inland(j) < ROAD_BEACH_M) continue;
        const nd = d + Math.hypot(dr, dc);
        if (nd < dist[j]!) {
          dist[j] = nd;
          prev[j] = i;
          push(nd, j);
        }
      }
    }
  }
  if (end < 0) return null;
  const chain: MapPoint[] = [];
  for (let i = end; i >= 0; i = prev[i]!)
    chain.push([colX(hm, i % n), rowZ(hm, Math.floor(i / n))]);
  chain.reverse();

  // Straighten: from each kept point, jump to the farthest point still reached over land.
  const nearestInland = (x: number, z: number) => {
    const c = Math.round(x / cell);
    const r = Math.round((z + hm.extentM) / cell);
    return inland(Math.max(0, Math.min(n - 1, r)) * n + Math.max(0, Math.min(n - 1, c)));
  };
  const clear = (a: MapPoint, b: MapPoint) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.ceil(len / (cell / 4)));
    for (let s = 0; s <= steps; s++) {
      const x = a[0] + ((b[0] - a[0]) * s) / steps;
      const z = a[1] + ((b[1] - a[1]) * s) / steps;
      if (sampleHeight(hm, x, z) < 0 || nearestInland(x, z) < ROAD_BEACH_M / 2) return false;
    }
    return true;
  };
  const road: MapPoint[] = [chain[0]!];
  let k = 0;
  while (k < chain.length - 1) {
    let j = chain.length - 1;
    while (j > k + 1 && !clear(chain[k]!, chain[j]!)) j--;
    road.push(chain[j]!);
    k = j;
  }
  return road.map(([x, z]) => [Math.round(x * 10) / 10, Math.round(z * 10) / 10]);
}

/** Flattens the land under the road to the ground level of the terminal. */
export function flattenRoad(hm: Heightmap, road: readonly MapPoint[], widthM: number): void {
  for (let i = 0; i + 1 < road.length; i++) {
    const [ax, az] = road[i]!;
    const [bx, bz] = road[i + 1]!;
    const len = Math.hypot(bx - ax, bz - az);
    if (len === 0) continue;
    const ux = (bx - ax) / len;
    const uz = (bz - az) / len;
    const half = widthM / 2;
    // A rectangle around the segment, a little longer at both ends.
    const poly = [
      { x: ax - ux * half - uz * half, z: az - uz * half + ux * half },
      { x: bx + ux * half - uz * half, z: bz + uz * half + ux * half },
      { x: bx + ux * half + uz * half, z: bz + uz * half - ux * half },
      { x: ax - ux * half + uz * half, z: az - uz * half - ux * half },
    ];
    flattenPolygon(hm, poly, GROUND_M, { raise: true, marginM: cellSizeM(hm) });
  }
  quantizeHeights(hm);
}

export function presetJson(cfg: PresetConfig, hm: Heightmap, road: MapPoint[]): MapPreset {
  return {
    version: PRESET_VERSION,
    id: cfg.id,
    name: cfg.name,
    sizeM: hm.extentM,
    center: { lat: cfg.lat, lon: cfg.lon },
    seed: cfg.seed,
    terrain: { size: hm.size, heightsDm: encodeHeights(hm) },
    accessRoad: { points: road, widthM: ACCESS_ROAD_WIDTH_M },
    startView: cfg.startView,
    attribution: ATTRIBUTION,
  };
}
