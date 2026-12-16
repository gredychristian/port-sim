// Builds a map preset (src/data/maps/<id>.json) from OpenStreetMap and
// GEBCO files downloaded by hand. See README.md in this folder for how to
// download them, and docs/architecture.md section 7 for the output shape.
//
// Run from the repo root:
//   npm run build-map -- surabaya          build the map
//   npm run build-map -- surabaya --bbox   only print the download box
//
// Needs Node 22.18 or newer (Node runs this TypeScript file directly).
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import type { MapPoint, MapPreset, MapRoad } from '../../src/shared/types.ts';
import { readGebco, sampleElevation } from './gebco.ts';
import { parseOsm } from './osm.ts';
import { createProjection, type BBox, type LonLat, type Projection } from './projection.ts';
import {
  buildLand,
  clipLine,
  clipRing,
  CoastlineGapError,
  lineLength,
  pointInRingPt,
  signedArea,
  simplify,
  simplifyRing,
  type Pt,
} from './shapes.ts';

const ROOT = resolve(import.meta.dirname, '../..');
const MAP_VERSION = 1;
const DOWNLOAD_MARGIN_DEG = 0.01; // extra border around the map for the downloads

/** tools/build-map/maps/<id>.json */
interface MapConfig {
  version: number;
  id: string;
  name: string;
  origin: LonLat;
  sizeM: number;
  input: { osm: string; gebco: string };
  output: string;
  depthCellM: number;
  minWaterDepthM: number;
  simplifyM: { land: number; roads: number };
  minLandAreaM2: number;
  minRoadLengthM: number;
  roads: { laneWidthM: number; widthByHighwayM: Record<string, number> };
  anchorage: { center: LonLat; radiusM: number }[];
  shippingLane: LonLat[];
  attribution: string[];
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const mapId = args.find((a) => !a.startsWith('--'));
  if (!mapId) {
    console.log('Pemakaian: npm run build-map -- <id peta> [--bbox]');
    console.log('Contoh:    npm run build-map -- surabaya');
    process.exit(1);
  }
  const configPath = resolve(ROOT, 'tools/build-map/maps', `${mapId}.json`);
  if (!existsSync(configPath)) fail(`Config peta tidak ada: ${configPath}`);
  const config = JSON.parse(await readFile(configPath, 'utf8')) as MapConfig;
  const proj = createProjection(config.origin, config.sizeM);

  printBox(config, proj.bbox);
  if (args.includes('--bbox')) return;

  // ---- OpenStreetMap ----
  const osmPath = resolve(ROOT, config.input.osm);
  if (!existsSync(osmPath))
    fail(`File OSM tidak ada: ${osmPath}\nLihat tools/build-map/README.md.`);
  const roadTypes = Object.keys(config.roads.widthByHighwayM);
  const osm = parseOsm(await readFile(osmPath, 'utf8'), roadTypes);
  console.log(
    `OSM: ${osm.coastlines.length} garis pantai, ${osm.roads.length} jalan, ` +
      `${osm.pierAreas.length} area dermaga.`,
  );
  if (osm.coastlines.length === 0) {
    fail('Tidak ada garis pantai (natural=coastline) di file OSM. Cek query Overpass.');
  }

  const toPts = (coords: [number, number][]): Pt[] =>
    coords.map(([lon, lat]) => proj.toXY(lon, lat));

  const land = buildLandRings(config, proj, osm.coastlines, toPts);
  for (const pier of osm.pierAreas) {
    const ring = clipRing(toPts(pier.coords), config.sizeM);
    if (ring.length >= 3) land.push(ring);
  }
  const landRings = land
    .map((r) => simplifyRing(r, config.simplifyM.land))
    .filter((r) => r.length >= 3 && Math.abs(signedArea(r)) >= config.minLandAreaM2);

  const roads = buildRoads(config, osm.roads, toPts);

  // ---- GEBCO ----
  const gebcoPath = findGebco(resolve(ROOT, config.input.gebco));
  const raster = await readGebco(gebcoPath);
  console.log(`GEBCO: ${raster.width} x ${raster.height} sel dari ${gebcoPath}`);
  const depth = buildDepth(config, proj, landRings, (lon, lat) =>
    sampleElevation(raster, lon, lat),
  );

  // ---- Anchorage and shipping lane ----
  const toMap = (p: LonLat): MapPoint => toMapPoint(proj.toXY(p.lon, p.lat));
  const anchorage = config.anchorage.map((a) => ({ center: toMap(a.center), radius: a.radiusM }));
  const shippingLane = config.shippingLane.map(toMap);
  for (const p of [...anchorage.map((a) => a.center), ...shippingLane]) {
    if (landRings.some((r) => pointInRingPt([p[0], -p[1]], r))) {
      console.warn(`Peringatan: titik anchorage/jalur kapal (${p.join(', ')}) ada di darat.`);
    }
  }

  const preset: MapPreset = {
    version: MAP_VERSION,
    id: config.id,
    name: config.name,
    sizeM: config.sizeM,
    origin: config.origin,
    land: landRings.map((r) => r.map(toMapPoint)),
    roads,
    depth,
    anchorage,
    shippingLane,
    attribution: config.attribution,
  };

  const outPath = resolve(ROOT, config.output);
  await mkdir(dirname(outPath), { recursive: true });
  const json = JSON.stringify(preset);
  await writeFile(outPath, json + '\n');
  const points = preset.land.reduce((n, r) => n + r.length, 0);
  console.log(
    `Selesai: ${outPath} (${(json.length / 1024).toFixed(0)} KB). ` +
      `${preset.land.length} poligon daratan (${points} titik), ${roads.length} jalan.`,
  );
}

function printBox(config: MapConfig, b: BBox): void {
  const f = (v: number) => v.toFixed(4);
  const m = DOWNLOAD_MARGIN_DEG;
  console.log(`Peta "${config.name}": ${config.sizeM / 1000} x ${config.sizeM / 1000} km`);
  console.log(
    `  Kotak peta     : selatan ${f(b.south)}, barat ${f(b.west)}, utara ${f(b.north)}, timur ${f(b.east)}`,
  );
  console.log(
    `  Kotak unduhan  : selatan ${f(b.south - m)}, barat ${f(b.west - m)}, ` +
      `utara ${f(b.north + m)}, timur ${f(b.east + m)}`,
  );
}

function buildLandRings(
  config: MapConfig,
  proj: Projection,
  coastlines: ReturnType<typeof parseOsm>['coastlines'],
  toPts: (c: [number, number][]) => Pt[],
): Pt[][] {
  const lines = coastlines.map((c) => {
    const pts = toPts(c.coords);
    // A coastline that came as a GeoJSON polygon is an island. Its winding
    // may have been changed by the export, so make it counter-clockwise
    // (land on the left).
    if (c.closedArea && signedArea(pts) < 0) pts.reverse();
    return pts;
  });
  try {
    const result = buildLand(lines, config.sizeM);
    for (const w of result.warnings) console.warn(`Peringatan: ${w}`);
    return result.rings;
  } catch (e) {
    if (e instanceof CoastlineGapError) {
      const { lat, lon } = proj.toLonLat(e.at[0], e.at[1]);
      fail(
        `${e.message} Dekat lat ${lat.toFixed(5)}, lon ${lon.toFixed(5)}.\n` +
          'Pastikan kotak unduhan OSM sedikit lebih besar dari kotak peta (lihat README).',
      );
    }
    throw e;
  }
}

function buildRoads(
  config: MapConfig,
  osmRoads: ReturnType<typeof parseOsm>['roads'],
  toPts: (c: [number, number][]) => Pt[],
): MapRoad[] {
  const roads: MapRoad[] = [];
  for (const road of osmRoads) {
    const width = roadWidth(config, road.tags);
    for (const piece of clipLine(toPts(road.coords), config.sizeM)) {
      const pts = simplify(piece.pts, config.simplifyM.roads);
      if (lineLength(pts) < config.minRoadLengthM) continue;
      roads.push({ points: pts.map(toMapPoint), width });
    }
  }
  return roads;
}

/** Road width from the OSM tags: width, else lanes, else the table by road type. */
function roadWidth(config: MapConfig, tags: Record<string, string>): number {
  const width = parseFloat(tags.width ?? '');
  if (width > 0 && width < 60) return width;
  const lanes = parseInt(tags.lanes ?? '', 10);
  if (lanes > 0 && lanes < 12) return lanes * config.roads.laneWidthM;
  return config.roads.widthByHighwayM[tags.highway ?? ''] ?? 7;
}

function buildDepth(
  config: MapConfig,
  proj: Projection,
  landRings: Pt[][],
  elevationAt: (lon: number, lat: number) => number,
): MapPreset['depth'] {
  const cellM = config.depthCellM;
  const n = config.sizeM / cellM;
  if (!Number.isInteger(n)) fail('sizeM harus habis dibagi depthCellM.');

  // Bounding box per ring, so most rings are skipped quickly.
  const boxes = landRings.map((r) => {
    const xs = r.map((p) => p[0]);
    const ys = r.map((p) => p[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] as const;
  });
  const onLand = (p: Pt) =>
    landRings.some((r, i) => {
      const [x0, y0, x1, y1] = boxes[i]!;
      return p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1 && pointInRingPt(p, r);
    });

  const values = new Int16Array(n * n);
  let missing = 0;
  for (let row = 0; row < n; row++) {
    // Row 0 = north edge (y = size), going south.
    const y = config.sizeM - (row + 0.5) * cellM;
    for (let col = 0; col < n; col++) {
      const x = (col + 0.5) * cellM;
      if (onLand([x, y])) continue; // 0 on land
      const { lon, lat } = proj.toLonLat(x, y);
      const elevation = elevationAt(lon, lat);
      if (Number.isNaN(elevation)) missing++;
      const depthM = Math.max(Number.isNaN(elevation) ? 0 : -elevation, config.minWaterDepthM);
      values[row * n + col] = Math.min(32767, Math.round(depthM * 10));
    }
  }
  if (missing > 0) {
    console.warn(
      `Peringatan: ${missing} sel laut di luar file GEBCO (dipakai kedalaman minimum). ` +
        'Unduh GEBCO dengan kotak unduhan yang dicetak di atas.',
    );
  }
  // Little-endian bytes, as src/shared/map.ts decodeDepthDm() reads them.
  const bytes = Buffer.alloc(values.length * 2);
  values.forEach((v, i) => bytes.writeInt16LE(v, i * 2));
  return { cellM, cols: n, rows: n, valuesDm: bytes.toString('base64') };
}

/** Map meters [x, y north] to map JSON [x, z], rounded to 10 cm. */
function toMapPoint(p: Pt): MapPoint {
  const r = (v: number) => Math.round(v * 10) / 10 || 0; // `|| 0` turns -0 into 0
  return [r(p[0]), r(-p[1])];
}

/**
 * The GEBCO file: the configured name, the same name with another supported
 * extension, or else the one file in that folder whose name starts with
 * "gebco" (the name it has in the GEBCO zip). TID files are skipped: they
 * hold data sources, not depths.
 */
function findGebco(path: string): string {
  const exts = ['.tif', '.tiff', '.nc', '.asc'];
  if (existsSync(path)) return path;
  const base = path.slice(0, path.length - extname(path).length);
  for (const ext of exts) {
    if (existsSync(base + ext)) return base + ext;
  }
  const dir = dirname(path);
  const found = existsSync(dir)
    ? readdirSync(dir).filter((f) => {
        const name = basename(f).toLowerCase();
        return name.startsWith('gebco') && !name.includes('tid') && exts.includes(extname(name));
      })
    : [];
  if (found.length === 1) return join(dir, found[0]!);
  if (found.length > 1) {
    fail(`Ada ${found.length} file GEBCO di ${dir}: ${found.join(', ')}. Sisakan satu saja.`);
  }
  return fail(`File GEBCO tidak ada di ${dir}.\nLihat tools/build-map/README.md, Langkah 3.`);
}

function fail(message: string): never {
  console.error(`Gagal: ${message}`);
  process.exit(1);
}

await main();
