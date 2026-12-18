// A small made-up map for tests of quays and trestles. Not used by the game.
//
// Land: the square x 0..2000, z -2000..0 (south-west corner of the map),
// 5 m high away from its beach. The rest is sea (15 m deep, depth is not
// used). The square goes on past the map edges, so only its east and north
// sides are a coast; both lie on heightmap grid lines (x = 34 cells,
// z = 221 cells), so the coast is exactly where the square says.
import { heightmapFromLand } from '../terrain/coast';
import type { GameMap } from '../types';

export const COAST_LAND_M = 5;

export const COAST_MAP: GameMap = {
  id: 'coast-test',
  name: 'Coast test',
  sizeM: 15000,
  terrain: heightmapFromLand(
    [
      [
        { x: -1000, z: 1000 },
        { x: 2000, z: 1000 },
        { x: 2000, z: -2000 },
        { x: -1000, z: -2000 },
      ],
    ],
    { landM: COAST_LAND_M },
  ),
  roads: [],
  attribution: [],
};
