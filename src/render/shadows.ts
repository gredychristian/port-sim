// Sun shadows (GDD 7.1.7): containers, equipment, ships, and structures
// cast shadows, so they stand on the ground instead of floating.
//
// One shadow map from the sun, covering only a square around the point the
// camera looks at; its size follows the camera distance (shadowHalfSizeM),
// so the shadow texels stay small up close. Far out the shadows are off
// (they would be a few pixels and cost a whole extra pass over the scene),
// with a gap between the on and off distances so they do not flicker on
// and off at one zoom. Off in the design view. `?shadows=0` in the address
// turns them off for good (a slow laptop, docs/perf-notes.md).
//
// The square is moved in whole shadow texels, seen from the sun
// (snapToTexels): sliding the camera then never makes the shadow edges
// crawl. Its size changes in steps for the same reason.
import * as THREE from 'three';

/** Shadow map size in pixels (square). */
export const SHADOW_MAP_PX = 2048;
/** Camera distance below which shadows come on (meters). */
export const SHADOW_ON_BELOW_M = 1200;
/** Camera distance above which they go off again (meters). */
export const SHADOW_OFF_ABOVE_M = 1500;
const MIN_HALF_M = 60; // the smallest square: 120 m across
const MAX_HALF_M = 480; // the largest: 960 m across
const HALF_PER_DISTANCE = 0.45; // half the square per meter of camera distance
const HALF_STEP_M = 20; // the square grows and shrinks in these steps
/** How far from the square's middle the sun's camera stands, toward the sun (meters). */
const SUN_DISTANCE_M = 1500;
/** How dark a shadow is: 0 none, 1 black where only the sun lights. Soft, like a hazy tropical day. */
const SHADOW_INTENSITY = 0.6;

/** False when the address asks for no shadows (`?shadows=0`). */
export function shadowsAllowed(search: string): boolean {
  return new URLSearchParams(search).get('shadows') !== '0';
}

/** Whether shadows are on now: on below SHADOW_ON_BELOW_M, off above SHADOW_OFF_ABOVE_M, as before between. */
export function shadowsWanted(wasOn: boolean, distanceM: number, designOn: boolean): boolean {
  if (designOn) return false;
  if (distanceM < SHADOW_ON_BELOW_M) return true;
  if (distanceM > SHADOW_OFF_ABOVE_M) return false;
  return wasOn;
}

/** Half the side of the shadowed square for this camera distance (meters, in steps). */
export function shadowHalfSizeM(distanceM: number): number {
  const want = Math.min(MAX_HALF_M, Math.max(MIN_HALF_M, distanceM * HALF_PER_DISTANCE));
  return Math.ceil(want / HALF_STEP_M) * HALF_STEP_M;
}

/**
 * The point p moved onto the shadow texel grid as the sun sees it (dir:
 * toward the sun, unit length): across the sun's view by whole texels,
 * along it unchanged.
 */
export function snapToTexels(p: THREE.Vector3, dir: THREE.Vector3, texelM: number): THREE.Vector3 {
  const look = new THREE.Matrix4().lookAt(dir, new THREE.Vector3(), new THREE.Vector3(0, 1, 0));
  const inv = look.clone().transpose(); // a pure rotation: its inverse
  const q = p.clone().applyMatrix4(inv);
  q.x = Math.round(q.x / texelM) * texelM;
  q.y = Math.round(q.y / texelM) * texelM;
  return q.applyMatrix4(look);
}

export interface SunShadow {
  /** Each frame: where the camera looks, how far it is, and whether the design view is on. */
  update(target: THREE.Vector3, distanceM: number, designOn: boolean): void;
  /** True while shadows are drawn. */
  isOn(): boolean;
}

/**
 * Shadows from the sun. Its direction stays the one set by its position
 * (relative to the origin); the light and its target move with the camera.
 */
export function createSunShadow(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  sun: THREE.DirectionalLight,
  allowed: boolean,
): SunShadow {
  const dir = sun.position.clone().normalize();
  renderer.shadowMap.enabled = allowed;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  sun.castShadow = false;
  sun.shadow.mapSize.set(SHADOW_MAP_PX, SHADOW_MAP_PX);
  sun.shadow.intensity = SHADOW_INTENSITY;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = SUN_DISTANCE_M * 2;
  scene.add(sun.target);

  let on = false;
  let half = 0;
  return {
    update(target, distanceM, designOn) {
      const want = allowed && shadowsWanted(on, distanceM, designOn);
      if (want !== on) {
        on = want;
        sun.castShadow = on; // the shaders are made again once for each state, then kept
      }
      if (!on) return;
      const h = shadowHalfSizeM(distanceM);
      if (h !== half) {
        half = h;
        const cam = sun.shadow.camera;
        cam.left = -h;
        cam.right = h;
        cam.top = h;
        cam.bottom = -h;
        cam.updateProjectionMatrix();
        // Against shadow acne on flat ground: about one texel along the normal.
        sun.shadow.normalBias = ((2 * h) / SHADOW_MAP_PX) * 1.5;
        sun.shadow.bias = -0.0002;
      }
      const at = snapToTexels(target, dir, (2 * half) / SHADOW_MAP_PX);
      sun.target.position.copy(at);
      sun.position.copy(at).addScaledVector(dir, SUN_DISTANCE_M);
      sun.target.updateMatrixWorld();
      sun.updateMatrixWorld();
    },
    isOn: () => on,
  };
}

/**
 * Marks every mesh under root to cast and receive shadows (or not). Layers
 * add meshes as the game goes on, so this is run again now and then
 * (renderer.ts). See-through meshes (selection glow, build ghosts) and
 * hidden helpers (the sea's hole under a hull, waterCut.ts) cast none,
 * nor a mesh with userData.castsNoShadow (a simpler twin casts for it).
 */
export function markShadows(root: THREE.Object3D, cast: boolean, receive: boolean): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const solid = mats.every((m) => !m.transparent && m.colorWrite);
    mesh.castShadow = cast && solid && !mesh.userData.castsNoShadow;
    mesh.receiveShadow = receive && solid;
  });
}
