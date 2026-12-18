// Exact Euclidean distance transform on a grid (Felzenszwalb and
// Huttenlocher): for every cell, the distance in cells to the nearest
// cell marked 1. Used for the coast (terrain/cut.ts) and the sea grid
// (sim/nav/seaGrid.ts).

const INF = 1e20;

/**
 * Distance in cells from each cell to the nearest cell where mask is 1
 * (0 there). With no marked cell at all, every distance is Infinity.
 */
export function distanceTransform(mask: Uint8Array, cols: number, rows: number): Float32Array {
  const f = new Float64Array(Math.max(cols, rows));
  const d = new Float64Array(Math.max(cols, rows));
  const v = new Int32Array(Math.max(cols, rows));
  const z = new Float64Array(Math.max(cols, rows) + 1);
  const grid = new Float64Array(cols * rows);
  for (let i = 0; i < grid.length; i++) grid[i] = mask[i] ? 0 : INF;

  // Columns first, then rows: the squared distance splits into the two axes.
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < rows; r++) f[r] = grid[r * cols + c]!;
    edt1d(f, rows, d, v, z);
    for (let r = 0; r < rows; r++) grid[r * cols + c] = d[r]!;
  }
  const out = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) f[c] = grid[r * cols + c]!;
    edt1d(f, cols, d, v, z);
    for (let c = 0; c < cols; c++) {
      const sq = d[c]!;
      out[r * cols + c] = sq >= INF / 2 ? Infinity : Math.sqrt(sq);
    }
  }
  return out;
}

/** 1D squared distance transform of f[0..n) into d (lower envelope of parabolas). */
function edt1d(f: Float64Array, n: number, d: Float64Array, v: Int32Array, z: Float64Array): void {
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  const meet = (q: number, p: number) => (f[q]! + q * q - (f[p]! + p * p)) / (2 * q - 2 * p);
  for (let q = 1; q < n; q++) {
    let s = meet(q, v[k]!);
    // z[0] is -INF, so this always stops at k = 0.
    while (s <= z[k]!) {
      k--;
      s = meet(q, v[k]!);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1]! < q) k++;
    const p = v[k]!;
    d[q] = (q - p) * (q - p) + f[p]!;
  }
}
