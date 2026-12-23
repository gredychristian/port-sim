// The 2D design view (GDD 4.5): an orthographic camera looking straight
// down, north up, in the style of a masterplan. It uses the same scene and
// renderer as the 3D view; the renderer only swaps the camera.
//
// Mouse:    left or middle drag = pan, left click = onClick (ground point),
//           right click = onCancel, scroll = zoom toward the cursor,
//           cursor over the map = onMove (at most once per frame).
// Keyboard: W A S D = pan. No rotation: north stays up.
//
// It also owns the meter grid (10 m, 100 m, 1 km lines that fade in and
// out with the zoom) and the scale bar in the bottom-left corner.
import * as THREE from 'three';
import { MAP_BOUNDS } from '../shared/geometry';
import type { Vec2 } from '../shared/types';
import { ClickTracker } from './clickDrag';
import {
  GRID_STEPS_M,
  MAX_MPP,
  MIN_MPP,
  finestGridStep,
  formatDistance,
  gridOpacity,
  scaleBarLengthM,
  screenToGround,
} from './designScale';
import { LAND_HEIGHT_M } from './layers/terrain';
import { DESIGN } from './palette';
import { SmoothZoom, wheelToZoom } from './wheelZoom';

const CAMERA_Y_M = 1500; // far above everything that is drawn
const GRID_Y_M = LAND_HEIGHT_M + 0.05; // just above the land, below roads and buildings
const GRID_COLOR = DESIGN.grid;
const GRID_MAX_OPACITY = [0.12, 0.2, 0.3]; // per GRID_STEPS_M: coarser grids are darker
const PAN_SPEED = 0.8; // keyboard pan, in screen heights per real second
const SCALE_BAR_MAX_PX = 120;
const GLIDE_S = 0.8; // glideToBox: real seconds to slide and zoom there
const FIT_SHARE = 0.8; // glideToBox: the box fills this much of the free screen

const PAN_KEYS: Record<string, [number, number]> = {
  KeyW: [0, -1], // [east, south]
  KeyS: [0, 1],
  KeyA: [-1, 0],
  KeyD: [1, 0],
};

/** mpp = the zoom: meters per CSS pixel. */
export interface DesignViewHandlers {
  onClick(at: Vec2, mpp: number): void;
  onMove(at: Vec2, mpp: number): void;
  onCancel(): void;
}

export interface DesignView {
  camera: THREE.OrthographicCamera;
  object: THREE.Group; // the meter grid
  /** Turns the view on, centered on `center` and showing about viewHeightM meters top to bottom. */
  enter(center: Vec2, viewHeightM: number): void;
  /** Turns the view off (its input stops). */
  exit(): void;
  /** The ground point in the middle of the view. */
  getCenter(): Vec2;
  /** The zoom: meters per CSS pixel. */
  getMetersPerPixel(): number;
  /**
   * Slides and zooms smoothly until the box (ground meters) fills the
   * screen left free by the pads (CSS pixels the HUD covers). Mouse or key
   * input of the player stops it where it is.
   */
  glideToBox(
    min: Vec2,
    max: Vec2,
    pads: { left: number; right: number; top: number; bottom: number },
  ): void;
  /** Slides smoothly to center this ground point, at the same zoom. */
  glideTo(p: Vec2): void;
  update(dtSec: number): void; // call once per frame while active
  dispose(): void;
}

export function createDesignView(
  dom: HTMLElement,
  overlayParent: HTMLElement,
  handlers: DesignViewHandlers,
): DesignView {
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, CAMERA_Y_M + 500);
  camera.up.set(0, 0, -1); // north (-z) is the top of the screen

  let active = false;
  const center: Vec2 = { x: 0, z: 0 };
  let mpp = 1; // meters per CSS pixel

  // ---- Meter grid ----
  const group = new THREE.Group();
  group.name = 'design-grid';
  group.visible = false;
  const grids = GRID_STEPS_M.map((step) => {
    const mat = new THREE.LineBasicMaterial({
      color: GRID_COLOR,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const lines = new THREE.LineSegments(gridGeometry(step), mat);
    lines.frustumCulled = false;
    group.add(lines);
    return { step, lines, mat };
  });

  // ---- Scale bar (DOM, like the FPS counter) ----
  const scaleEl = document.createElement('div');
  scaleEl.className = 'scale-bar';
  scaleEl.hidden = true;
  const scaleLine = document.createElement('div');
  scaleLine.className = 'scale-bar-line';
  const scaleText = document.createElement('span');
  scaleEl.append(scaleLine, scaleText);
  overlayParent.appendChild(scaleEl);
  let shownScale = '';

  // ---- Input ----
  const held = new Set<string>();
  const clicks = new ClickTracker();
  const zoom = new SmoothZoom();
  let zoomAnchor: { x: number; y: number } | null = null; // screen point to zoom toward
  // A glide in progress (glideToBox): center and zoom from and to, real seconds gone.
  let glide: { from: Vec2; to: Vec2; mppFrom: number; mppTo: number; t: number } | null = null;
  let lastDrag: { x: number; y: number } | null = null;
  let cursor: { x: number; y: number } | null = null; // over the canvas, for onMove
  let sentCursor = ''; // last ground point sent to onMove

  const size = () => ({ w: dom.clientWidth, h: dom.clientHeight });
  const local = (e: MouseEvent) => {
    const rect = dom.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  const ground = (x: number, y: number) => {
    const { w, h } = size();
    return screenToGround(x, y, w, h, center, mpp);
  };
  const isTyping = (t: EventTarget | null) =>
    t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement;

  const onPointerDown = (e: PointerEvent) => {
    if (!active || !e.isPrimary || (e.button !== 0 && e.button !== 1)) return;
    glide = null;
    const p = local(e);
    clicks.down(e.pointerId, e.button, p.x, p.y);
    lastDrag = p;
  };
  const onPointerMove = (e: PointerEvent) => {
    if (!active) return;
    const p = local(e);
    cursor = e.target === dom ? p : null;
    if (!lastDrag) return;
    if (clicks.move(e.pointerId, p.x, p.y)) {
      // Drag: the ground under the pointer follows it.
      center.x -= (p.x - lastDrag.x) * mpp;
      center.z -= (p.y - lastDrag.y) * mpp;
      lastDrag = p;
    }
  };
  const onPointerUp = (e: PointerEvent) => {
    if (!active) return;
    const p = local(e);
    const press = clicks.up(e.pointerId, p.x, p.y);
    lastDrag = null;
    if (press?.result === 'click' && press.button === 0) handlers.onClick(ground(p.x, p.y), mpp);
  };
  const onPointerCancel = () => {
    clicks.cancel();
    lastDrag = null;
  };
  const onWheel = (e: WheelEvent) => {
    if (!active) return;
    e.preventDefault();
    glide = null;
    zoom.add(wheelToZoom(e.deltaY, e.deltaMode, e.ctrlKey));
    zoomAnchor = local(e);
  };
  const onContextMenu = (e: MouseEvent) => {
    if (!active) return;
    e.preventDefault();
    handlers.onCancel();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (!active || e.ctrlKey || e.altKey || e.metaKey || isTyping(e.target)) return;
    held.add(e.code);
    if (e.code in PAN_KEYS) glide = null;
  };
  const onKeyUp = (e: KeyboardEvent) => held.delete(e.code);
  const onBlur = () => {
    held.clear();
    onPointerCancel();
  };

  dom.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerCancel);
  dom.addEventListener('wheel', onWheel, { passive: false });
  dom.addEventListener('contextmenu', onContextMenu);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);

  const keepInside = () => {
    center.x = THREE.MathUtils.clamp(center.x, MAP_BOUNDS.minX, MAP_BOUNDS.maxX);
    center.z = THREE.MathUtils.clamp(center.z, MAP_BOUNDS.minZ, MAP_BOUNDS.maxZ);
  };

  const applyZoom = (dt: number) => {
    const amount = zoom.step(dt);
    if (amount === 0) return;
    const want = THREE.MathUtils.clamp(mpp * Math.exp(amount), MIN_MPP, MAX_MPP);
    if (want === mpp) {
      zoom.clear(); // at the limit: drop the rest
      return;
    }
    // Keep the ground point under the cursor where it is on screen.
    if (zoomAnchor) {
      const a = ground(zoomAnchor.x, zoomAnchor.y);
      const f = want / mpp;
      center.x = a.x + (center.x - a.x) * f;
      center.z = a.z + (center.z - a.z) * f;
    }
    mpp = want;
  };

  const applyGlide = (dt: number) => {
    if (!glide) return;
    glide.t += dt;
    const k = Math.min(1, glide.t / GLIDE_S);
    const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2; // ease in and out
    center.x = glide.from.x + (glide.to.x - glide.from.x) * e;
    center.z = glide.from.z + (glide.to.z - glide.from.z) * e;
    mpp = glide.mppFrom * Math.pow(glide.mppTo / glide.mppFrom, e); // even zoom steps
    if (k >= 1) glide = null;
  };

  const applyKeys = (dt: number) => {
    let east = 0;
    let south = 0;
    for (const code of held) {
      const dir = PAN_KEYS[code];
      if (dir) {
        east += dir[0];
        south += dir[1];
      }
    }
    if (east === 0 && south === 0) return;
    const step = (size().h * mpp * PAN_SPEED * dt) / Math.hypot(east, south);
    center.x += east * step;
    center.z += south * step;
  };

  // The ground under the cursor changes when the cursor moves, and also
  // when the view pans or zooms under a still cursor: check every frame.
  const sendMove = () => {
    if (!cursor || lastDrag) return;
    const at = ground(cursor.x, cursor.y);
    const key = `${at.x},${at.z},${mpp}`;
    if (key === sentCursor) return;
    sentCursor = key;
    handlers.onMove(at, mpp);
  };

  const updateCamera = () => {
    const { w, h } = size();
    camera.left = (-w / 2) * mpp;
    camera.right = (w / 2) * mpp;
    camera.top = (h / 2) * mpp;
    camera.bottom = (-h / 2) * mpp;
    camera.position.set(center.x, CAMERA_Y_M, center.z);
    camera.lookAt(center.x, 0, center.z);
    camera.updateProjectionMatrix();
  };

  const updateGridAndScale = () => {
    grids.forEach((g, i) => {
      const opacity = gridOpacity(g.step, mpp) * (GRID_MAX_OPACITY[i] ?? 0.2);
      g.mat.opacity = opacity;
      g.lines.visible = opacity > 0;
    });
    const lengthM = scaleBarLengthM(mpp, SCALE_BAR_MAX_PX);
    const label = `${formatDistance(lengthM)} · grid ${formatDistance(finestGridStep(mpp))}`;
    const widthPx = `${Math.round(lengthM / mpp)}px`;
    if (label + widthPx !== shownScale) {
      shownScale = label + widthPx;
      scaleLine.style.width = widthPx;
      scaleText.textContent = label;
    }
  };

  return {
    camera,
    object: group,
    enter(c, viewHeightM) {
      active = true;
      center.x = c.x;
      center.z = c.z;
      mpp = THREE.MathUtils.clamp(viewHeightM / Math.max(size().h, 1), MIN_MPP, MAX_MPP);
      zoom.clear();
      keepInside();
      group.visible = true;
      scaleEl.hidden = false;
      updateCamera();
      updateGridAndScale();
    },
    exit() {
      active = false;
      glide = null;
      held.clear();
      onPointerCancel();
      zoom.clear();
      group.visible = false;
      scaleEl.hidden = true;
    },
    getCenter: () => ({ x: center.x, z: center.z }),
    getMetersPerPixel: () => mpp,
    glideToBox(min, max, pads) {
      const { w, h } = size();
      const freeW = Math.max(w - pads.left - pads.right, w * 0.3);
      const freeH = Math.max(h - pads.top - pads.bottom, h * 0.3);
      const want = THREE.MathUtils.clamp(
        Math.max((max.x - min.x) / (freeW * FIT_SHARE), (max.z - min.z) / (freeH * FIT_SHARE)),
        MIN_MPP,
        MAX_MPP,
      );
      // The box's middle goes to the middle of the free screen.
      const sx = pads.left + freeW / 2 - w / 2;
      const sz = pads.top + freeH / 2 - h / 2;
      const to = { x: (min.x + max.x) / 2 - sx * want, z: (min.z + max.z) / 2 - sz * want };
      zoom.clear();
      glide = { from: { x: center.x, z: center.z }, to, mppFrom: mpp, mppTo: want, t: 0 };
    },
    glideTo(p) {
      zoom.clear();
      glide = { from: { x: center.x, z: center.z }, to: { ...p }, mppFrom: mpp, mppTo: mpp, t: 0 };
    },
    update(dt) {
      if (!active) return;
      applyGlide(dt);
      applyKeys(dt);
      applyZoom(dt);
      keepInside();
      updateCamera();
      updateGridAndScale();
      sendMove();
    },
    dispose() {
      dom.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      dom.removeEventListener('wheel', onWheel);
      dom.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      for (const g of grids) {
        g.lines.geometry.dispose();
        g.mat.dispose();
      }
      scaleEl.remove();
    },
  };
}

/** Lines every stepM meters over the whole map, both ways. */
function gridGeometry(stepM: number): THREE.BufferGeometry {
  const { minX, maxX, minZ, maxZ } = MAP_BOUNDS;
  const pos: number[] = [];
  for (let x = minX; x <= maxX; x += stepM) pos.push(x, GRID_Y_M, minZ, x, GRID_Y_M, maxZ);
  for (let z = minZ; z <= maxZ; z += stepM) pos.push(minX, GRID_Y_M, z, maxX, GRID_Y_M, z);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return geo;
}
