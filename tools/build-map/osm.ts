// Reads OpenStreetMap data downloaded by hand (see README.md).
//
// Two file shapes are accepted:
// - GeoJSON, as exported by overpass-turbo.eu (Export > GeoJSON).
// - Overpass API JSON with `out geom;` (for example downloaded with curl).
//
// Only three kinds of objects are used: coastline lines, roads, and pier
// areas. Everything else in the file is ignored.

export type Tags = Record<string, string>;

/** A line as [lon, lat] points, with its OSM tags. */
export interface OsmLine {
  coords: [number, number][];
  tags: Tags;
  closedArea: boolean; // came as a polygon (an area), not as a line
}

export interface OsmData {
  coastlines: OsmLine[];
  roads: OsmLine[];
  pierAreas: OsmLine[];
}

interface GeoJsonFeature {
  type: 'Feature';
  properties?: Record<string, unknown> | null;
  geometry?: { type: string; coordinates: unknown } | null;
}

interface OverpassElement {
  type: string;
  tags?: Tags;
  geometry?: ({ lat: number; lon: number } | null)[];
}

/** Turns the file text into lines and sorts them by kind. */
export function parseOsm(text: string, roadTypes: readonly string[]): OsmData {
  const json = JSON.parse(text) as { type?: string; features?: unknown; elements?: unknown };
  let lines: OsmLine[];
  if (json.type === 'FeatureCollection' && Array.isArray(json.features)) {
    lines = (json.features as GeoJsonFeature[]).flatMap(featureLines);
  } else if (Array.isArray(json.elements)) {
    lines = (json.elements as OverpassElement[]).flatMap(elementLines);
  } else {
    throw new Error(
      'File OSM tidak dikenali: harus GeoJSON (FeatureCollection) atau JSON Overpass.',
    );
  }

  const data: OsmData = { coastlines: [], roads: [], pierAreas: [] };
  for (const line of lines) {
    const t = line.tags;
    if (t.natural === 'coastline') data.coastlines.push(line);
    else if (t.highway && roadTypes.includes(t.highway) && !line.closedArea) data.roads.push(line);
    else if (t.man_made === 'pier' && isClosed(line)) data.pierAreas.push(line);
  }
  return data;
}

function isClosed(line: OsmLine): boolean {
  const a = line.coords[0];
  const b = line.coords[line.coords.length - 1];
  return (
    line.closedArea || (!!a && !!b && line.coords.length > 3 && a[0] === b[0] && a[1] === b[1])
  );
}

/** overpass-turbo puts tags straight in properties; older exports put them in properties.tags. */
function featureTags(props: Record<string, unknown>): Tags {
  const source =
    props.tags && typeof props.tags === 'object' ? (props.tags as Record<string, unknown>) : props;
  const tags: Tags = {};
  for (const [k, v] of Object.entries(source)) if (typeof v === 'string') tags[k] = v;
  return tags;
}

function featureLines(f: GeoJsonFeature): OsmLine[] {
  const g = f.geometry;
  if (!g) return [];
  const tags = featureTags(f.properties ?? {});
  type Line = [number, number][];
  const line = (coords: Line): OsmLine => ({ coords, tags, closedArea: false });
  const area = (rings: Line[]): OsmLine[] =>
    rings[0] ? [{ coords: rings[0], tags, closedArea: true }] : []; // outer ring only
  switch (g.type) {
    case 'LineString':
      return [line(g.coordinates as Line)];
    case 'MultiLineString':
      return (g.coordinates as Line[]).map(line);
    case 'Polygon':
      return area(g.coordinates as Line[]);
    case 'MultiPolygon':
      return (g.coordinates as Line[][]).flatMap(area);
    default:
      return [];
  }
}

function elementLines(e: OverpassElement): OsmLine[] {
  if (e.type !== 'way' || !e.geometry) return [];
  const coords = e.geometry
    .filter((p): p is { lat: number; lon: number } => p !== null)
    .map((p): [number, number] => [p.lon, p.lat]);
  return coords.length >= 2 ? [{ coords, tags: e.tags ?? {}, closedArea: false }] : [];
}
