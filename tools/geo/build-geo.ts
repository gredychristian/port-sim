// Builds the coarse map of Indonesia and the map presets (GDD 4.1,
// docs/architecture.md "Terrain (heightmap buatan sendiri)").
//
//   npm run geo:build            coarse map (downloads into tools/geo/cache/ once), then presets
//   npm run geo:build -- presets presets only, from the coarse map already in src/data/geo/
//
// Run by hand, never by npm run build. Sources (public domain):
// - Natural Earth 10m land: land polygons.
// - NOAA ETOPO 2022, 60 arc-second surface elevation (GeoTIFF): only the
//   tiles over Indonesia are read, over HTTP ranges, not the whole file.
// Raw downloads stay in tools/geo/cache/ (ignored by git).
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromUrl } from 'geotiff';
import { cutHeightmap, type CoarseGeo } from '../../src/shared/terrain/cut.ts';
import { landRings, shrinkGrid, type Box, type LonLat } from './coarse.ts';
import { accessRoad, flattenRoad, presetJson, type PresetConfig } from './preset.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const CACHE = join(HERE, 'cache');
const GEO_DIR = join(ROOT, 'src', 'data', 'geo');
const MAPS_DIR = join(ROOT, 'src', 'data', 'maps');

const NE_URL =
  'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_land.geojson';
const ETOPO_URL =
  'https://www.ngdc.noaa.gov/mgg/global/relief/ETOPO2022/data/60s/60s_surface_elev_gtif/ETOPO_2022_v1_60s_N90W180_surface.tif';

/** The coarse map's box (GDD 4.1): all of Indonesia. */
const BOX: Box = { west: 94, south: -12, east: 142, north: 7 };
const ETOPO_PER_DEG = 60; // 60 arc-second cells
const COARSE_PER_DEG = 30; // the coarse grid: 1/30 degree
const LAND_TOL_DEG = 0.0008; // simplify the coastline to about 90 m
const LAND_DECIMALS = 4; // about 11 m
const LAND_MIN_AREA = 2e-6; // square degrees: drop islets under about 0.02 km2

const COARSE_VERSION = 1;
const COARSE_META = join(GEO_DIR, 'indonesia-coarse.json');
const COARSE_LAND = join(GEO_DIR, 'indonesia-coarse-land.geojson');
const COARSE_ELEV = join(GEO_DIR, 'indonesia-coarse-elev.bin');

interface CoarseMeta {
  version: number;
  box: Box;
  elevation: { west: number; north: number; stepDeg: number; cols: number; rows: number };
  files: { land: string; elevation: string };
  attribution: string[];
}

async function download(url: string, file: string): Promise<void> {
  if (existsSync(file)) return;
  console.log(`Mengunduh ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Gagal mengunduh ${url}: HTTP ${res.status}`);
  await writeFile(file, Buffer.from(await res.arrayBuffer()));
}

/** ETOPO over the box at 60 arc-seconds, from the cache or read tile by tile over HTTP. */
async function etopoWindow(): Promise<{ values: Float32Array; cols: number; rows: number }> {
  const cols = (BOX.east - BOX.west) * ETOPO_PER_DEG;
  const rows = (BOX.north - BOX.south) * ETOPO_PER_DEG;
  const file = join(CACHE, `etopo-60s-${BOX.west}_${BOX.south}_${BOX.east}_${BOX.north}.f32`);
  if (existsSync(file)) {
    const buf = await readFile(file);
    return { values: new Float32Array(buf.buffer, buf.byteOffset, cols * rows), cols, rows };
  }
  console.log('Membaca ETOPO 2022 (hanya tile di atas Indonesia)...');
  const tiff = await fromUrl(ETOPO_URL);
  const image = await tiff.getImage();
  const [west, , , north] = image.getBoundingBox();
  const c0 = Math.round((BOX.west - west!) * ETOPO_PER_DEG);
  const r0 = Math.round((north! - BOX.north) * ETOPO_PER_DEG);
  const rasters = await image.readRasters({ window: [c0, r0, c0 + cols, r0 + rows] });
  const values = Float32Array.from(rasters[0] as ArrayLike<number>);
  await writeFile(file, Buffer.from(values.buffer));
  return { values, cols, rows };
}

async function buildCoarse(): Promise<void> {
  await mkdir(CACHE, { recursive: true });
  await mkdir(GEO_DIR, { recursive: true });
  const neFile = join(CACHE, 'ne_10m_land.geojson');
  await download(NE_URL, neFile);
  const ne = JSON.parse(await readFile(neFile, 'utf8'));
  const rings = landRings(ne, BOX, {
    tol: LAND_TOL_DEG,
    decimals: LAND_DECIMALS,
    minArea: LAND_MIN_AREA,
  });
  const land = {
    type: 'FeatureCollection',
    version: COARSE_VERSION,
    features: [
      {
        type: 'Feature',
        properties: { source: 'Natural Earth 10m land (public domain)' },
        // Each ring stands alone (even-odd rule): holes are rings too.
        geometry: {
          type: 'MultiPolygon',
          coordinates: rings.map((r) => [[...r, r[0]!]]),
        },
      },
    ],
  };
  await writeFile(COARSE_LAND, JSON.stringify(land));

  const etopo = await etopoWindow();
  const shrunk = shrinkGrid(
    etopo.values,
    etopo.cols,
    etopo.rows,
    ETOPO_PER_DEG / COARSE_PER_DEG,
    -99999,
  );
  await writeFile(COARSE_ELEV, Buffer.from(shrunk.values.buffer));
  const step = 1 / COARSE_PER_DEG;
  const meta: CoarseMeta = {
    version: COARSE_VERSION,
    box: BOX,
    elevation: {
      west: BOX.west + step / 2,
      north: BOX.north - step / 2,
      stepDeg: step,
      cols: shrunk.cols,
      rows: shrunk.rows,
    },
    files: { land: 'indonesia-coarse-land.geojson', elevation: 'indonesia-coarse-elev.bin' },
    attribution: ['Natural Earth (public domain)', 'NOAA ETOPO 2022 (public domain)'],
  };
  await writeFile(COARSE_META, JSON.stringify(meta, null, 2) + '\n');
  const points = rings.reduce((n, r) => n + r.length, 0);
  console.log(
    `Peta kasar: ${rings.length} pulau/poligon, ${points} titik; elevasi ${shrunk.cols} x ${shrunk.rows}.`,
  );
}

async function readCoarse(): Promise<CoarseGeo> {
  const meta = JSON.parse(await readFile(COARSE_META, 'utf8')) as CoarseMeta;
  const land = JSON.parse(await readFile(COARSE_LAND, 'utf8'));
  const coords = land.features[0].geometry.coordinates as LonLat[][][];
  const buf = await readFile(COARSE_ELEV);
  const values = new Int16Array(
    buf.buffer,
    buf.byteOffset,
    meta.elevation.cols * meta.elevation.rows,
  );
  return {
    land: coords.map((poly) => poly[0]!.slice(0, -1)),
    elevation: { ...meta.elevation, values },
  };
}

async function buildPresets(): Promise<void> {
  const geo = await readCoarse();
  const configs = JSON.parse(await readFile(join(HERE, 'presets.json'), 'utf8')) as {
    presets: PresetConfig[];
  };
  await mkdir(MAPS_DIR, { recursive: true });
  for (const cfg of configs.presets) {
    const hm = cutHeightmap(geo, { lat: cfg.lat, lon: cfg.lon, seed: cfg.seed });
    const road = accessRoad(hm);
    if (!road) throw new Error(`Peta ${cfg.id}: tidak ada jalan akses dari daratan ke tepi peta.`);
    flattenRoad(hm, road, 10);
    let land = 0;
    for (const h of hm.heights) if (h >= 0) land++;
    const preset = presetJson(cfg, hm, road);
    await writeFile(join(MAPS_DIR, `${cfg.id}.json`), JSON.stringify(preset) + '\n');
    console.log(
      `Preset ${cfg.id}: daratan ${Math.round((100 * land) / hm.heights.length)}%, jalan akses ${road.length} titik.`,
    );
  }
}

const presetsOnly = process.argv.includes('presets');
if (!presetsOnly) await buildCoarse();
await buildPresets();
