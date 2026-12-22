import { describe, expect, it } from 'vitest';
import { gameMapOf } from '../src/shared/map';
import type { Structure } from '../src/shared/types';
import { getMapPreset } from '../src/sim/maps';
import { START_DISTANCE_M, startView } from '../src/render/startView';

const quay: Structure = {
  type: 'quay',
  id: 1,
  kind: 'quay',
  name: 'Dermaga 1',
  center: { x: 7000, z: -5000 },
  rotation: 0,
  lengthM: 340,
  widthM: 60,
};
const yard: Structure = {
  type: 'yardBlock',
  id: 2,
  kind: 'yardBlock',
  name: 'Blok Yard 1',
  center: { x: 7400, z: -4800 },
  rotation: 0,
  lengthM: 200,
  widthM: 40,
  use: 'import',
};

describe('start view of the camera (GDD 7.2.4)', () => {
  it("a new game looks at its map's start view", () => {
    const map = gameMapOf(getMapPreset('surabaya')!);
    expect(startView(map, [])).toEqual({ target: map.startView, distanceM: START_DISTANCE_M });
  });

  it('a map without a start view (a test map) looks at the middle', () => {
    expect(startView(null, []).target).toEqual({ x: 7500, z: -7500 });
  });

  it('a loaded game looks at the middle of all the structures', () => {
    const view = startView(null, [quay, yard]);
    // x from 6830 (quay west end) to 7500 (yard east end), z from -5030 to -4780.
    expect(view.target.x).toBeCloseTo(7165, 6);
    expect(view.target.z).toBeCloseTo(-4905, 6);
    expect(view.distanceM).toBeCloseTo(670 * 1.4, 6);
  });

  it('also looks at yard blocks placed without a structure (the ?perf=1 test yard)', () => {
    const block = {
      id: 3,
      origin: { x: 3000, z: -9000 },
      rotation: 0,
      bays: 40,
      rows: 6,
      slotSizes: [],
      use: 'import' as const,
    };
    const view = startView(null, [], [block]);
    expect(view.target.x).toBeGreaterThan(3000);
    expect(view.target.z).toBeLessThan(-9000); // rows run north of the origin
    expect(view.distanceM).toBeGreaterThanOrEqual(800);
  });
});
