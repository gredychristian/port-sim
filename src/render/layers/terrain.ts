// Render layer: land and sea.
// Temporary flat shapes until the map preset arrives (Task 7): one dark
// blue sea plane over the whole 10 x 10 km area and one grey land strip
// along the south edge. 1 unit = 1 m.
import * as THREE from 'three';
import { MAP_BOUNDS, MAP_SIZE_M } from '../../shared/geometry';

const SEA_COLOR = 0x1d3b5a; // dark blue (GDD 7.1)
const LAND_COLOR = 0x9c9fa3; // concrete grey (GDD 7.1)

/** Height of the land top above the sea surface (y = 0), in meters. */
export const LAND_HEIGHT_M = 2;

const LAND_DEPTH_M = 2500; // temporary strip, north-south size

export function createTerrain(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'terrain';

  // PlaneGeometry lies in the XY plane; rotate it flat onto XZ (facing up).
  const seaGeo = new THREE.PlaneGeometry(MAP_SIZE_M, MAP_SIZE_M);
  seaGeo.rotateX(-Math.PI / 2);
  const sea = new THREE.Mesh(seaGeo, new THREE.MeshLambertMaterial({ color: SEA_COLOR }));
  sea.position.set(
    (MAP_BOUNDS.minX + MAP_BOUNDS.maxX) / 2,
    0,
    (MAP_BOUNDS.minZ + MAP_BOUNDS.maxZ) / 2,
  );
  sea.name = 'sea';
  group.add(sea);

  // A thin box, so the shoreline shows a small edge. Its bottom sits below
  // the sea surface so there is no gap.
  const landThickness = LAND_HEIGHT_M + 1;
  const land = new THREE.Mesh(
    new THREE.BoxGeometry(MAP_SIZE_M, landThickness, LAND_DEPTH_M),
    new THREE.MeshLambertMaterial({ color: LAND_COLOR }),
  );
  land.position.set(
    (MAP_BOUNDS.minX + MAP_BOUNDS.maxX) / 2,
    LAND_HEIGHT_M - landThickness / 2,
    MAP_BOUNDS.maxZ - LAND_DEPTH_M / 2, // south edge of the map
  );
  land.name = 'land';
  group.add(land);

  return group;
}
