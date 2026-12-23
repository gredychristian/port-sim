// Camera controls in the style of Google Earth (GDD 7.2), built on MapControls.
// Temporary mapping, to be re-evaluated at playtest:
//
// Mouse:    left drag = pan (Shift + left drag rotates, a MapControls default),
//           left click (moves less than CLICK_THRESHOLD_PX) = select the
//           object under the cursor (onSelect, see clickDrag.ts),
//           middle drag = rotate and tilt, scroll = zoom toward the cursor
//           (smoothed for mouse wheel and touchpad, see wheelZoom.ts),
//           right click = deselect (onDeselect). The browser context menu
//           is off on the canvas.
// Keyboard: W A S D = pan, Q / E = rotate.
//
// The camera looks at a point on the ground (controls.target). That point
// is kept inside the map, and the camera never goes below ground.
import * as THREE from 'three';
import { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import { MAP_BOUNDS } from '../shared/geometry';
import type { Vec2 } from '../shared/types';
import { ClickTracker } from './clickDrag';
import { START_DISTANCE_M } from './startView';
import { SmoothZoom, wheelToZoom } from './wheelZoom';

const MIN_DISTANCE_M = 20; // closest zoom: about one container
const MAX_DISTANCE_M = 12000; // farthest zoom: the whole 15 x 15 km map fits on screen
const MAX_TILT = THREE.MathUtils.degToRad(80); // 0 = looking straight down
const MIN_CAMERA_Y_M = 5; // stay this far above the ground (and the sea)
const PAN_SPEED = 0.8; // keyboard pan, in camera distances per real second
const ROTATE_SPEED = Math.PI / 2; // keyboard rotate, radians per real second
const GLIDE_S = 0.9; // glideTo: real seconds to slide to the point

// Start view (GDD 7.2.4): looking north at a ground point (setView; where,
// startView.ts), so the land in front and the sea beyond show. Tilt is
// measured from straight down. With a 50 degree field of view the sky only
// shows above about 65 degrees: at 60 the far map edge stays near the top
// of the screen, and the ground 1.5 km in front of the point (toward the
// camera) is still on screen at 3 km.
const START_TILT = THREE.MathUtils.degToRad(60);

const PAN_KEYS: Record<string, [number, number]> = {
  KeyW: [0, 1], // [right, forward]
  KeyS: [0, -1],
  KeyA: [-1, 0],
  KeyD: [1, 0],
};

export interface CameraControls {
  update(dtSec: number): void; // call once per frame
  /** Off while the 2D design view is shown: no mouse or keyboard input. */
  setEnabled(on: boolean): void;
  /** Ground point the camera looks at, and the camera's distance to it. */
  getView(): { target: Vec2; distance: number };
  /** Slides the camera (same angle and distance) so it looks at this ground point. */
  lookAtGround(p: Vec2): void;
  /**
   * The same, but smoothly over a moment (the tutorial pointer). Any mouse
   * or key input of the player stops it where it is.
   */
  glideTo(p: Vec2): void;
  /** Looks north at this ground point from this distance, at the start tilt (a new world). */
  setView(p: Vec2, distanceM: number): void;
  /** Height of the ground at a point (the terrain), so the camera never goes into a hill. */
  setGroundHeight(heightAt: (x: number, z: number) => number): void;
  dispose(): void;
}

export interface PointerHandlers {
  /** Left click without drag, at this canvas position (CSS pixels from the top left). */
  onSelect?(x: number, y: number): void;
  /** Right click. */
  onDeselect?(): void;
}

export function createCameraControls(
  camera: THREE.PerspectiveCamera,
  dom: HTMLElement,
  handlers: PointerHandlers = {},
): CameraControls {
  const controls = new MapControls(camera, dom);
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  // Zoom is done here (smooth, toward the cursor), not by MapControls,
  // which applies each wheel event at once and feels jumpy.
  controls.enableZoom = false;
  controls.minDistance = MIN_DISTANCE_M;
  controls.maxDistance = MAX_DISTANCE_M;
  controls.maxPolarAngle = MAX_TILT;
  controls.mouseButtons = {
    LEFT: THREE.MOUSE.PAN, // a press without drag is a click: select (below)
    MIDDLE: THREE.MOUSE.ROTATE,
    RIGHT: null, // right click = deselect (below)
  };

  /** Camera south of the target (+z), looking north at it. */
  const placeView = (p: Vec2, distanceM: number) => {
    const d = THREE.MathUtils.clamp(distanceM, MIN_DISTANCE_M, MAX_DISTANCE_M);
    controls.target.set(p.x, 0, p.z);
    camera.position
      .copy(controls.target)
      .add(new THREE.Vector3(0, d * Math.cos(START_TILT), d * Math.sin(START_TILT)));
  };
  // Until a world comes in (renderer.ts sets its start view): the map's middle.
  placeView(
    { x: (MAP_BOUNDS.minX + MAP_BOUNDS.maxX) / 2, z: (MAP_BOUNDS.minZ + MAP_BOUNDS.maxZ) / 2 },
    START_DISTANCE_M,
  );
  controls.update();

  let enabled = true;

  // Keys held down right now (by e.code, so it works on any keyboard layout).
  const held = new Set<string>();
  const isTyping = (t: EventTarget | null) =>
    t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement;
  const onKeyDown = (e: KeyboardEvent) => {
    if (!enabled || e.ctrlKey || e.altKey || e.metaKey || isTyping(e.target)) return;
    held.add(e.code);
    if (e.code in PAN_KEYS || e.code === 'KeyQ' || e.code === 'KeyE') glide = null;
  };
  const onKeyUp = (e: KeyboardEvent) => held.delete(e.code);
  const onBlur = () => {
    held.clear(); // window lost focus: keyup will never come
    clicks.cancel();
  };
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);

  // Left press: MapControls pans while it moves. ClickTracker decides at
  // release whether it was a click (select) or a drag (pan only).
  const clicks = new ClickTracker();
  const local = (e: PointerEvent) => {
    const rect = dom.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  // A glide in progress (glideTo): from, to, and the real seconds gone.
  let glide: { from: Vec2; to: Vec2; t: number } | null = null;

  const onPointerDown = (e: PointerEvent) => {
    glide = null; // the player takes over
    if (!enabled || e.button !== 0 || !e.isPrimary) return;
    const p = local(e);
    clicks.down(e.pointerId, e.button, p.x, p.y);
  };
  const onPointerMove = (e: PointerEvent) => {
    const p = local(e);
    clicks.move(e.pointerId, p.x, p.y);
  };
  const onPointerUp = (e: PointerEvent) => {
    const p = local(e);
    const press = clicks.up(e.pointerId, p.x, p.y);
    if (press?.result === 'click' && press.button === 0) handlers.onSelect?.(p.x, p.y);
  };
  const onPointerCancel = () => clicks.cancel();

  // Wheel: add to the pending zoom, and remember the ground point under the
  // cursor. Each frame zooms part of the way toward (or away from) it.
  const zoom = new SmoothZoom();
  const zoomAnchor = new THREE.Vector3();
  let hasAnchor = false;
  const raycaster = new THREE.Raycaster();
  const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const ndc = new THREE.Vector2();
  const hit = new THREE.Vector3();
  const onWheel = (e: WheelEvent) => {
    if (!enabled) return;
    glide = null;
    e.preventDefault(); // no page scroll, no browser zoom on pinch
    zoom.add(wheelToZoom(e.deltaY, e.deltaMode, e.ctrlKey));
    const rect = dom.getBoundingClientRect();
    ndc.set(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(ndc, camera);
    // Cursor on the sky or near the horizon: zoom toward the screen middle.
    const p = raycaster.ray.intersectPlane(ground, hit);
    hasAnchor = p !== null && p.distanceTo(camera.position) < MAX_DISTANCE_M * 2;
    if (hasAnchor) zoomAnchor.copy(hit);
  };
  // Middle press: stop the browser's auto-scroll so the drag can rotate.
  const onMouseDown = (e: MouseEvent) => {
    if (e.button === 1) e.preventDefault();
  };
  // Right click: no browser menu on the canvas, just deselect.
  const onContextMenu = (e: MouseEvent) => {
    e.preventDefault();
    if (enabled) handlers.onDeselect?.();
  };
  dom.addEventListener('pointerdown', onPointerDown);
  // On the window: MapControls captures the pointer, and a drag may end
  // outside the canvas.
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerCancel);
  dom.addEventListener('mousedown', onMouseDown);
  dom.addEventListener('contextmenu', onContextMenu);
  dom.addEventListener('wheel', onWheel, { passive: false });

  const forward = new THREE.Vector3();
  const right = new THREE.Vector3();
  const move = new THREE.Vector3();
  const offset = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  function applyKeys(dt: number) {
    // Pan along the ground, faster when zoomed out.
    let r = 0;
    let f = 0;
    for (const code of held) {
      const dir = PAN_KEYS[code];
      if (dir) {
        r += dir[0];
        f += dir[1];
      }
    }
    if (r !== 0 || f !== 0) {
      camera.getWorldDirection(forward);
      forward.y = 0;
      forward.normalize();
      right.crossVectors(forward, up);
      const step = camera.position.distanceTo(controls.target) * PAN_SPEED * dt;
      move.set(0, 0, 0).addScaledVector(right, r).addScaledVector(forward, f);
      move.normalize().multiplyScalar(step);
      controls.target.add(move);
      camera.position.add(move);
    }

    // Rotate around the target point.
    const turn = (held.has('KeyQ') ? 1 : 0) - (held.has('KeyE') ? 1 : 0);
    if (turn !== 0) {
      offset.subVectors(camera.position, controls.target);
      offset.applyAxisAngle(up, turn * ROTATE_SPEED * dt);
      camera.position.copy(controls.target).add(offset);
    }
  }

  /**
   * Applies this frame's part of the zoom. Camera and target are scaled
   * around the anchor point, so the point under the cursor stays under it.
   */
  function applyZoom(dt: number) {
    const amount = zoom.step(dt);
    if (amount === 0) return;
    const dist = camera.position.distanceTo(controls.target);
    const want = THREE.MathUtils.clamp(dist * Math.exp(amount), MIN_DISTANCE_M, MAX_DISTANCE_M);
    if (want === dist) {
      zoom.clear(); // at the limit: drop the rest, or it would wait there
      return;
    }
    const f = want / dist;
    const anchor = hasAnchor ? zoomAnchor : controls.target;
    offset.subVectors(camera.position, anchor).multiplyScalar(f);
    move.subVectors(controls.target, anchor).multiplyScalar(f);
    camera.position.copy(anchor).add(offset);
    controls.target.copy(anchor).add(move);
  }

  let groundAt: (x: number, z: number) => number = () => 0;

  function keepInside() {
    // Keep the target point on the map, and move the camera with it.
    const t = controls.target;
    const x = THREE.MathUtils.clamp(t.x, MAP_BOUNDS.minX, MAP_BOUNDS.maxX);
    const z = THREE.MathUtils.clamp(t.z, MAP_BOUNDS.minZ, MAP_BOUNDS.maxZ);
    camera.position.x += x - t.x;
    camera.position.z += z - t.z;
    t.set(x, 0, z);
    // Never go below ground (or into a hill).
    const floor = Math.max(0, groundAt(camera.position.x, camera.position.z)) + MIN_CAMERA_Y_M;
    if (camera.position.y < floor) camera.position.y = floor;
  }

  /** Moves the target (and the camera with it) to point p. */
  const moveTargetTo = (p: Vec2) => {
    const t = controls.target;
    camera.position.x += p.x - t.x;
    camera.position.z += p.z - t.z;
    t.set(p.x, 0, p.z);
  };

  function applyGlide(dt: number) {
    if (!glide) return;
    glide.t += dt;
    const k = Math.min(1, glide.t / GLIDE_S);
    const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2; // ease in and out
    moveTargetTo({
      x: glide.from.x + (glide.to.x - glide.from.x) * e,
      z: glide.from.z + (glide.to.z - glide.from.z) * e,
    });
    if (k >= 1) glide = null;
  }

  return {
    update(dt) {
      if (!enabled) return;
      applyGlide(dt);
      applyKeys(dt);
      applyZoom(dt);
      controls.update();
      keepInside();
    },
    setEnabled(on) {
      enabled = on;
      controls.enabled = on;
      held.clear();
      clicks.cancel();
      zoom.clear();
    },
    getView() {
      const t = controls.target;
      return { target: { x: t.x, z: t.z }, distance: camera.position.distanceTo(t) };
    },
    setGroundHeight(heightAt) {
      groundAt = heightAt;
      keepInside();
    },
    lookAtGround(p) {
      glide = null;
      moveTargetTo(p);
      keepInside();
      controls.update();
    },
    glideTo(p) {
      const t = controls.target;
      glide = { from: { x: t.x, z: t.z }, to: { x: p.x, z: p.z }, t: 0 };
    },
    setView(p, distanceM) {
      glide = null;
      zoom.clear();
      placeView(p, distanceM);
      keepInside();
      controls.update();
    },
    dispose() {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      dom.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      dom.removeEventListener('mousedown', onMouseDown);
      dom.removeEventListener('contextmenu', onContextMenu);
      dom.removeEventListener('wheel', onWheel);
      controls.dispose();
    },
  };
}
