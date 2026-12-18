// Pure steps of the coarse map of Indonesia (tools/geo/build-geo.ts):
// clip land rings to a box, simplify them, and shrink the elevation grid.
// Points are [lon, lat] degrees.

export type LonLat = [number, number];

export interface Box {
  west: number;
  south: number;
  east: number;
  north: number;
}

/** Sutherland-Hodgman clip of a ring (not closed) to a box. May return fewer than 3 points. */
export function clipRing(ring: readonly LonLat[], box: Box): LonLat[] {
  type Edge = { inside: (p: LonLat) => boolean; cut: (a: LonLat, b: LonLat) => LonLat };
  const atLon =
    (lon: number) =>
    (a: LonLat, b: LonLat): LonLat => [lon, a[1] + ((lon - a[0]) / (b[0] - a[0])) * (b[1] - a[1])];
  const atLat =
    (lat: number) =>
    (a: LonLat, b: LonLat): LonLat => [a[0] + ((lat - a[1]) / (b[1] - a[1])) * (b[0] - a[0]), lat];
  const edges: Edge[] = [
    { inside: (p) => p[0] >= box.west, cut: atLon(box.west) },
    { inside: (p) => p[0] <= box.east, cut: atLon(box.east) },
    { inside: (p) => p[1] >= box.south, cut: atLat(box.south) },
    { inside: (p) => p[1] <= box.north, cut: atLat(box.north) },
  ];
  let out: LonLat[] = [...ring];
  for (const edge of edges) {
    const input = out;
    out = [];
    for (let i = 0; i < input.length; i++) {
      const cur = input[i]!;
      const prev = input[(i + input.length - 1) % input.length]!;
      const curIn = edge.inside(cur);
      const prevIn = edge.inside(prev);
      if (curIn) {
        if (!prevIn) out.push(edge.cut(prev, cur));
        out.push(cur);
      } else if (prevIn) {
        out.push(edge.cut(prev, cur));
      }
    }
    if (out.length === 0) break;
  }
  return out;
}

/** Douglas-Peucker on an open line: keeps the ends and every point farther than tol from the kept line. */
function simplifyLine(points: readonly LonLat[], tol: number): LonLat[] {
  if (points.length <= 2) return [...points];
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [a, b] = stack.pop()!;
    const pa = points[a]!;
    const pb = points[b]!;
    let best = -1;
    let bestD = tol;
    for (let i = a + 1; i < b; i++) {
      const d = segmentDistance(points[i]!, pa, pb);
      if (d > bestD) {
        bestD = d;
        best = i;
      }
    }
    if (best >= 0) {
      keep[best] = 1;
      stack.push([a, best], [best, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** Simplifies a closed ring (not repeated first point) to within tol degrees. */
export function simplifyRing(ring: readonly LonLat[], tol: number): LonLat[] {
  if (ring.length <= 4) return [...ring];
  // Split at the point farthest from the first: two open lines.
  const first = ring[0]!;
  let far = 1;
  let farD = -1;
  for (let i = 1; i < ring.length; i++) {
    const d = Math.hypot(ring[i]![0] - first[0], ring[i]![1] - first[1]);
    if (d > farD) {
      farD = d;
      far = i;
    }
  }
  const a = simplifyLine(ring.slice(0, far + 1), tol);
  const b = simplifyLine([...ring.slice(far), first], tol);
  return [...a, ...b.slice(1, -1)];
}

function segmentDistance(p: LonLat, a: LonLat, b: LonLat): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t =
    len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1]);
}

/** Area of a ring in square degrees (shoelace, always positive). */
export function ringArea(ring: readonly LonLat[]): number {
  let s = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    s += (ring[j]![0] - ring[i]![0]) * (ring[j]![1] + ring[i]![1]);
  }
  return Math.abs(s / 2);
}

/**
 * The land rings of a GeoJSON land layer inside a box: clipped, simplified
 * to tol degrees, rounded to `decimals`, and without rings smaller than
 * minArea square degrees.
 */
export function landRings(
  geojson: { features: { geometry: { type: string; coordinates: unknown } }[] },
  box: Box,
  opts: { tol: number; decimals: number; minArea: number },
): LonLat[][] {
  const scale = 10 ** opts.decimals;
  const round = (v: number) => Math.round(v * scale) / scale;
  const out: LonLat[][] = [];
  const addRing = (coords: number[][]) => {
    // GeoJSON rings repeat the first point at the end.
    const ring = coords.slice(0, -1).map((c) => [c[0]!, c[1]!] as LonLat);
    const clipped = clipRing(ring, box);
    if (clipped.length < 3 || ringArea(clipped) < opts.minArea) return;
    const simple = simplifyRing(clipped, opts.tol).map(
      ([lon, lat]) => [round(lon), round(lat)] as LonLat,
    );
    const clean = simple.filter(
      (p, i) => i === 0 || p[0] !== simple[i - 1]![0] || p[1] !== simple[i - 1]![1],
    );
    if (clean.length >= 3) out.push(clean);
  };
  for (const f of geojson.features) {
    const g = f.geometry;
    if (g.type === 'Polygon') for (const ring of g.coordinates as number[][][]) addRing(ring);
    if (g.type === 'MultiPolygon') {
      for (const poly of g.coordinates as number[][][][]) for (const ring of poly) addRing(ring);
    }
  }
  return out;
}

/**
 * Shrinks a grid by a whole factor: each output cell is the mean of the
 * factor x factor input cells it covers (cells equal to noData are left
 * out; all of them = 0). Rounded to whole meters.
 */
export function shrinkGrid(
  values: ArrayLike<number>,
  cols: number,
  rows: number,
  factor: number,
  noData: number,
): { values: Int16Array; cols: number; rows: number } {
  const oc = Math.floor(cols / factor);
  const or = Math.floor(rows / factor);
  const out = new Int16Array(oc * or);
  for (let r = 0; r < or; r++) {
    for (let c = 0; c < oc; c++) {
      let sum = 0;
      let n = 0;
      for (let dr = 0; dr < factor; dr++) {
        for (let dc = 0; dc < factor; dc++) {
          const v = values[(r * factor + dr) * cols + c * factor + dc]!;
          if (v === noData || !Number.isFinite(v)) continue;
          sum += v;
          n++;
        }
      }
      out[r * oc + c] = n === 0 ? 0 : Math.max(-32768, Math.min(32767, Math.round(sum / n)));
    }
  }
  return { values: out, cols: oc, rows: or };
}
