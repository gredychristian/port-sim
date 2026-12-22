// Where the 3D camera looks when a world comes in (GDD 7.2.4): a new game
// at its map's start view (land by the coast, the sea and the city road in
// view, src/data/maps/<id>.json startView); a loaded game at the player's
// terminal, the middle of all its structures (and yard blocks placed
// without one, like the `?perf=1` test yard), from far enough to see it.
// Pure, so it can be tested without a browser; camera.ts sets the view.
import { angleToDir, MAP_BOUNDS, rectCorners, yardBlockSizeM } from '../shared/geometry';
import type { GameMap, Structure, Vec2, YardBlock } from '../shared/types';

/** Camera distance of a new game: the coast, the sea, and the city road on screen. */
export const START_DISTANCE_M = 3000;
/** Distance to a loaded terminal: its size times this, within the limits below. */
const TERMINAL_DISTANCE_PER_M = 1.4;
const TERMINAL_MIN_DISTANCE_M = 800;
const TERMINAL_MAX_DISTANCE_M = 6000;

export interface StartView {
  target: Vec2; // the ground point the camera looks at
  distanceM: number; // the camera's distance to it
}

/** The start view for a world with this map, these structures, and these yard blocks. */
export function startView(
  map: GameMap | null,
  structures: readonly Structure[],
  yardBlocks: readonly YardBlock[] = [],
): StartView {
  const corners: Vec2[] = [];
  for (const s of structures)
    corners.push(...rectCorners(s.center, s.rotation, s.lengthM, s.widthM));
  for (const b of yardBlocks) corners.push(...yardBlockCorners(b));
  if (corners.length > 0) {
    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;
    for (const c of corners) {
      minX = Math.min(minX, c.x);
      minZ = Math.min(minZ, c.z);
      maxX = Math.max(maxX, c.x);
      maxZ = Math.max(maxZ, c.z);
    }
    const size = Math.max(maxX - minX, maxZ - minZ);
    return {
      target: { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2 },
      distanceM: Math.min(
        TERMINAL_MAX_DISTANCE_M,
        Math.max(TERMINAL_MIN_DISTANCE_M, size * TERMINAL_DISTANCE_PER_M),
      ),
    };
  }
  const middle = {
    x: (MAP_BOUNDS.minX + MAP_BOUNDS.maxX) / 2,
    z: (MAP_BOUNDS.minZ + MAP_BOUNDS.maxZ) / 2,
  };
  return { target: map?.startView ?? middle, distanceM: START_DISTANCE_M };
}

/** The four corners of a yard block on the ground. */
function yardBlockCorners(b: YardBlock): Vec2[] {
  const { lengthM, widthM } = yardBlockSizeM(b);
  const along = angleToDir(b.rotation);
  const across = angleToDir(b.rotation + Math.PI / 2);
  const at = (a: number, w: number) => ({
    x: b.origin.x + along.x * a + across.x * w,
    z: b.origin.z + along.z * a + across.z * w,
  });
  return [at(0, 0), at(lengthM, 0), at(lengthM, widthM), at(0, widthM)];
}
