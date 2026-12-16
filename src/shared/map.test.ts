import { describe, expect, it } from 'vitest';
import { decodeDepthDm, depthAtM, isOnLand, pointInRing } from './map';
import type { MapPoint, MapPreset } from './types';

/** Encodes like tools/build-map does: Int16Array little-endian, then base64. */
function encode(values: number[]): string {
  const bytes = Buffer.alloc(values.length * 2);
  values.forEach((v, i) => bytes.writeInt16LE(v, i * 2));
  return bytes.toString('base64');
}

const square: MapPoint[] = [
  [0, 0],
  [100, 0],
  [100, -100],
  [0, -100],
];

function smallMap(): MapPreset {
  return {
    version: 1,
    id: 'uji',
    name: 'Uji',
    sizeM: 200,
    origin: { lat: 0, lon: 0 },
    land: [square],
    roads: [],
    // 2 x 2 cells of 100 m. Row 0 = north.
    depth: { cellM: 100, cols: 2, rows: 2, valuesDm: encode([10, 20, 0, 150]) },
    anchorage: [],
    shippingLane: [],
    attribution: [],
  };
}

describe('decodeDepthDm', () => {
  it('reads back the encoded values, including negatives', () => {
    const grid = { cellM: 1, cols: 3, rows: 1, valuesDm: encode([0, -5, 32767]) };
    expect([...decodeDepthDm(grid)]).toEqual([0, -5, 32767]);
  });

  it('rejects a grid with the wrong length', () => {
    const grid = { cellM: 1, cols: 2, rows: 2, valuesDm: encode([1, 2]) };
    expect(() => decodeDepthDm(grid)).toThrow();
  });
});

describe('depthAtM', () => {
  it('uses row 0 for the north edge and converts dm to m', () => {
    const map = smallMap();
    const dm = decodeDepthDm(map.depth);
    expect(depthAtM(map, dm, { x: 50, z: -150 })).toBe(1); // north-west
    expect(depthAtM(map, dm, { x: 150, z: -150 })).toBe(2); // north-east
    expect(depthAtM(map, dm, { x: 150, z: -50 })).toBe(15); // south-east
    expect(depthAtM(map, dm, { x: -1, z: -50 })).toBe(0); // outside
  });
});

describe('pointInRing and isOnLand', () => {
  it('tells inside from outside', () => {
    expect(pointInRing(50, -50, square)).toBe(true);
    expect(pointInRing(150, -50, square)).toBe(false);
    expect(isOnLand(smallMap(), { x: 10, z: -10 })).toBe(true);
    expect(isOnLand(smallMap(), { x: 150, z: -150 })).toBe(false);
  });
});
