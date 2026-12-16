// Converts longitude/latitude to local meters on the square map.
//
// Over 15 km the Earth is flat enough: one degree of latitude and one
// degree of longitude are each a fixed number of meters, measured at the
// middle of the map (equirectangular projection). The error is far below
// one meter, much less than the detail of the OSM and GEBCO data.

export interface LonLat {
  lon: number;
  lat: number;
}

/** Map box in degrees. */
export interface BBox {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface Projection {
  sizeM: number;
  bbox: BBox;
  /** lon/lat to local [x, y]: x east, y NORTH, both 0..sizeM inside the map. */
  toXY(lon: number, lat: number): [number, number];
  /** Inverse of toXY. */
  toLonLat(x: number, y: number): LonLat;
}

/** Meters per degree of latitude and longitude at a latitude (WGS84 series). */
export function metersPerDegree(latDeg: number): { lat: number; lon: number } {
  const p = (latDeg * Math.PI) / 180;
  return {
    lat: 111132.954 - 559.822 * Math.cos(2 * p) + 1.175 * Math.cos(4 * p),
    lon: 111412.84 * Math.cos(p) - 93.5 * Math.cos(3 * p),
  };
}

/** origin = south-west corner of the map. */
export function createProjection(origin: LonLat, sizeM: number): Projection {
  // Scale at the middle of the map. The middle depends on the scale, so
  // guess with the scale at the corner, then measure once more.
  let m = metersPerDegree(origin.lat);
  m = metersPerDegree(origin.lat + sizeM / 2 / m.lat);

  const bbox: BBox = {
    south: origin.lat,
    west: origin.lon,
    north: origin.lat + sizeM / m.lat,
    east: origin.lon + sizeM / m.lon,
  };

  return {
    sizeM,
    bbox,
    toXY: (lon, lat) => [(lon - origin.lon) * m.lon, (lat - origin.lat) * m.lat],
    toLonLat: (x, y) => ({ lon: origin.lon + x / m.lon, lat: origin.lat + y / m.lat }),
  };
}
