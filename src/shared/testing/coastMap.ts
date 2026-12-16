// A small made-up map for tests of quays and trestles. Not used by the game.
//
// Land: the square x 0..2000, z -2000..0 (south-west corner of the map).
// The rest is sea. Depth grid: 500 m cells, 30 x 30.
// - Along the east coast (x 2000..2500): 13 m north of z = -1000,
//   8 m south of it.
// - Everywhere else at sea: 20 m.
import type { MapPreset } from '../types';

const CELL_M = 500;
const N = 30;

function depthDm(col: number, row: number): number {
  const z = -15000 + row * CELL_M; // north edge of the cell
  const land = col < 4 && z >= -2000;
  if (land) return 0;
  if (col === 4 && z >= -2000) return z >= -1000 ? 80 : 130;
  return 200;
}

function encodeGrid(): string {
  const bytes = new Uint8Array(N * N * 2);
  for (let row = 0; row < N; row++) {
    for (let col = 0; col < N; col++) {
      const v = depthDm(col, row);
      const i = (row * N + col) * 2;
      bytes[i] = v & 0xff;
      bytes[i + 1] = (v >> 8) & 0xff;
    }
  }
  return btoa(String.fromCharCode(...bytes));
}

export const COAST_MAP: MapPreset = {
  version: 1,
  id: 'coast-test',
  name: 'Coast test',
  sizeM: 15000,
  origin: { lat: 0, lon: 0 },
  land: [
    [
      [0, 0],
      [2000, 0],
      [2000, -2000],
      [0, -2000],
    ],
  ],
  roads: [],
  depth: { cellM: CELL_M, cols: N, rows: N, valuesDm: encodeGrid() },
  anchorage: [],
  shippingLane: [],
  attribution: [],
};
