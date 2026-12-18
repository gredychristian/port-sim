// Small geometry helpers for the terrain: a point type, point in polygon,
// the projection from latitude and longitude to map meters, and filling
// polygons into a grid.

export interface XZ {
  x: number;
  z: number;
}

/** Point in polygon (even-odd rule), ring not closed. */
export function pointInPolygonXZ(p: XZ, ring: readonly XZ[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a.z > p.z !== b.z > p.z && p.x < ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

/** Meters per degree of latitude (close enough for a 15 km map). */
export const M_PER_DEG_LAT = 110574;

/**
 * Projection of a map: the center (lat, lon) lies at the middle of the
 * play area, x east and z south in meters ((0, 0) the south-west corner).
 */
export interface MapProjection {
  toXZ(lon: number, lat: number): XZ;
  toLonLat(x: number, z: number): { lon: number; lat: number };
}

export function mapProjection(
  centerLat: number,
  centerLon: number,
  extentM: number,
): MapProjection {
  const mPerDegLon = 111320 * Math.cos((centerLat * Math.PI) / 180);
  const half = extentM / 2;
  return {
    toXZ: (lon, lat) => ({
      x: (lon - centerLon) * mPerDegLon + half,
      z: -(lat - centerLat) * M_PER_DEG_LAT - half,
    }),
    toLonLat: (x, z) => ({
      lon: centerLon + (x - half) / mPerDegLon,
      lat: centerLat - (z + half) / M_PER_DEG_LAT,
    }),
  };
}

/**
 * Fills polygons (even-odd rule over all rings together) into a grid of
 * cols x rows cells of cellM meters, whose first cell has its corner at
 * (x0, z0) (x grows with the column, z with the row). A cell is filled
 * when its center is inside. Returns 1 for filled cells.
 */
export function fillPolygons(
  rings: readonly (readonly XZ[])[],
  grid: { x0: number; z0: number; cellM: number; cols: number; rows: number },
): Uint8Array {
  const { x0, z0, cellM, cols, rows } = grid;
  const out = new Uint8Array(cols * rows);
  const zMax = z0 + rows * cellM;
  // Only edges that cross the grid's rows can cross a scanline.
  const edges: [number, number, number, number][] = [];
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[j]!;
      const b = ring[i]!;
      if (a.z === b.z) continue;
      if (Math.max(a.z, b.z) < z0 || Math.min(a.z, b.z) > zMax) continue;
      edges.push([a.x, a.z, b.x, b.z]);
    }
  }
  const xs: number[] = [];
  for (let r = 0; r < rows; r++) {
    const zc = z0 + (r + 0.5) * cellM;
    xs.length = 0;
    for (const [ax, az, bx, bz] of edges) {
      if (az > zc !== bz > zc) xs.push(ax + ((zc - az) / (bz - az)) * (bx - ax));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const c0 = Math.max(0, Math.ceil((xs[k]! - x0) / cellM - 0.5));
      const c1 = Math.min(cols - 1, Math.floor((xs[k + 1]! - x0) / cellM - 0.5));
      for (let c = c0; c <= c1; c++) out[r * cols + c] = 1;
    }
  }
  return out;
}
