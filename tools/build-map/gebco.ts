// Reads a GEBCO elevation grid downloaded by hand from download.gebco.net.
//
// GEBCO stores ELEVATION in meters: negative under the sea, positive on
// land. The grid is in plain longitude/latitude (WGS84), one value per
// cell, 15 arc-seconds per cell (about 460 m here).
//
// Accepted formats:
// - GeoTIFF (.tif/.tiff): recommended.
// - NetCDF (.nc): the classic NetCDF format only. Newer NetCDF-4 files are
//   really HDF5 and cannot be read here; download GeoTIFF instead.
// - Esri ASCII (.asc): plain text.
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { fromArrayBuffer } from 'geotiff';
import { NetCDFReader } from 'netcdfjs';

/** Elevation grid. Row 0 = north. Values in meters (negative = under water), NaN = no data. */
export interface Raster {
  width: number;
  height: number;
  west: number; // degrees, outer edge of the first column
  north: number; // degrees, outer edge of the first row
  resLon: number; // degrees per cell
  resLat: number; // degrees per cell (positive)
  values: Float32Array;
}

export async function readGebco(path: string): Promise<Raster> {
  const bytes = await readFile(path);
  const ext = extname(path).toLowerCase();
  if (ext === '.tif' || ext === '.tiff') return readGeoTiff(bytes);
  if (ext === '.nc') return readNetCdf(bytes);
  if (ext === '.asc') return readAscii(bytes.toString('utf8'));
  throw new Error(`Format GEBCO "${ext}" belum didukung. Pakai .tif, .nc, atau .asc.`);
}

async function readGeoTiff(bytes: Buffer): Promise<Raster> {
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const tiff = await fromArrayBuffer(ab as ArrayBuffer);
  const image = await tiff.getImage();
  if (image.getSamplesPerPixel() !== 1) {
    throw new Error(
      'GeoTIFF ini berisi gambar berwarna, bukan angka ketinggian. ' +
        'Di download.gebco.net pilih format GeoTIFF data (satu band), bukan gambar.',
    );
  }
  const [west, south, east, north] = image.getBoundingBox() as [number, number, number, number];
  const width = image.getWidth();
  const height = image.getHeight();
  const rasters = await image.readRasters();
  const band = rasters[0] as ArrayLike<number> | undefined;
  if (!band || typeof band === 'number') throw new Error('GeoTIFF tidak berisi data.');
  const noData = image.getGDALNoData();
  const values = Float32Array.from(band, (v) => (v === noData ? NaN : v));
  checkDegrees(west, east, south, north);
  return {
    width,
    height,
    west,
    north,
    resLon: (east - west) / width,
    resLat: (north - south) / height,
    values,
  };
}

function readNetCdf(bytes: Buffer): Raster {
  const magic = bytes.subarray(0, 4).toString('latin1');
  if (magic.startsWith('\x89HDF')) {
    throw new Error(
      'File ini NetCDF-4 (HDF5) dan belum bisa dibaca. Unduh ulang dalam format GeoTIFF.',
    );
  }
  const nc = new NetCDFReader(bytes);
  const names = nc.variables.map((v) => v.name);
  const find = (options: string[]) => options.find((n) => names.includes(n));
  const latName = find(['lat', 'latitude', 'y']);
  const lonName = find(['lon', 'longitude', 'x']);
  const valName = find(['elevation', 'z', 'Band1']);
  if (!latName || !lonName || !valName) {
    throw new Error(`Variabel NetCDF tidak dikenali: ${names.join(', ')}.`);
  }
  const lat = nc.getDataVariable(latName).map(Number);
  const lon = nc.getDataVariable(lonName).map(Number);
  const raw = nc.getDataVariable(valName).flat().map(Number);
  const width = lon.length;
  const height = lat.length;
  if (raw.length !== width * height || width < 2 || height < 2) {
    throw new Error('Ukuran data NetCDF tidak cocok dengan jumlah lat dan lon.');
  }
  const resLon = Math.abs(lon[1]! - lon[0]!);
  const resLat = Math.abs(lat[1]! - lat[0]!);
  const southFirst = lat[0]! < lat[height - 1]!; // GEBCO stores south first
  const values = new Float32Array(width * height);
  for (let r = 0; r < height; r++) {
    const src = southFirst ? height - 1 - r : r;
    for (let c = 0; c < width; c++) values[r * width + c] = raw[src * width + c]!;
  }
  const west = Math.min(lon[0]!, lon[width - 1]!) - resLon / 2;
  const north = Math.max(lat[0]!, lat[height - 1]!) + resLat / 2;
  checkDegrees(west, west + width * resLon, north - height * resLat, north);
  return { width, height, west, north, resLon, resLat, values };
}

function readAscii(text: string): Raster {
  const lines = text.split(/\r?\n/);
  const header: Record<string, number> = {};
  let i = 0;
  for (; i < lines.length; i++) {
    const m = /^\s*([a-zA-Z_]+)\s+(-?[\d.eE+-]+)\s*$/.exec(lines[i]!);
    if (!m) break;
    header[m[1]!.toLowerCase()] = Number(m[2]);
  }
  const width = header.ncols;
  const height = header.nrows;
  const cell = header.cellsize;
  if (!width || !height || !cell) throw new Error('Header Esri ASCII tidak lengkap.');
  const west = header.xllcorner ?? (header.xllcenter ?? NaN) - cell / 2;
  const south = header.yllcorner ?? (header.yllcenter ?? NaN) - cell / 2;
  const noData = header.nodata_value;
  const nums = lines.slice(i).join(' ').trim().split(/\s+/).map(Number);
  if (nums.length !== width * height) throw new Error('Jumlah angka Esri ASCII tidak cocok.');
  const values = Float32Array.from(nums, (v) => (v === noData ? NaN : v));
  const north = south + height * cell;
  checkDegrees(west, west + width * cell, south, north);
  return { width, height, west, north, resLon: cell, resLat: cell, values };
}

function checkDegrees(west: number, east: number, south: number, north: number): void {
  const ok =
    [west, east].every((v) => Math.abs(v) <= 180) && [south, north].every((v) => Math.abs(v) <= 90);
  if (!ok) throw new Error('Koordinat file GEBCO bukan derajat lon/lat (WGS84).');
}

/**
 * Elevation at a point, blended between the 4 nearest cell centers
 * (bilinear). NaN when the point is outside the grid.
 */
export function sampleElevation(r: Raster, lon: number, lat: number): number {
  const fx = (lon - r.west) / r.resLon - 0.5;
  const fy = (r.north - lat) / r.resLat - 0.5;
  if (fx < -0.5 || fy < -0.5 || fx > r.width - 0.5 || fy > r.height - 0.5) return NaN;
  const x0 = Math.max(0, Math.min(r.width - 1, Math.floor(fx)));
  const y0 = Math.max(0, Math.min(r.height - 1, Math.floor(fy)));
  const x1 = Math.min(r.width - 1, x0 + 1);
  const y1 = Math.min(r.height - 1, y0 + 1);
  const tx = Math.max(0, Math.min(1, fx - x0));
  const ty = Math.max(0, Math.min(1, fy - y0));
  const v = (x: number, y: number) => r.values[y * r.width + x]!;
  const top = v(x0, y0) * (1 - tx) + v(x1, y0) * tx;
  const bottom = v(x0, y1) * (1 - tx) + v(x1, y1) * tx;
  return top * (1 - ty) + bottom * ty;
}
