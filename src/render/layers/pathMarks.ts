// Render layer: warning marks where no road reaches a quay, yard block,
// or gate (GDD 3.6.6), and the snap point of the road being drawn.
//
// - 3D view: the sim's path warnings (Snapshot.pathWarnings), as warning
//   signs that keep the same size on screen at any zoom, drawn over
//   everything.
// - Design view: the warnings after the plan (from ui/ through
//   bridge/design.ts, so they follow the drawing), a blue ring where a
//   road end snapped, and white square handles on the sides of the
//   selected quay or container yard (click one to resize). The design
//   camera is orthographic, so the size on screen is kept by update()
//   with the zoom.
import * as THREE from 'three';
import type { Vec2 } from '../../shared/types';
import { cssColor, MARK } from '../palette';
import { LAND_HEIGHT_M } from './terrain';

const MARK_PX = 26; // size on screen in the design view, CSS pixels
const SNAP_PX = 14;
const HANDLE_PX = 14;
const MARK_3D_SCALE = 0.04; // part of the view height in the 3D view
const MARK_3D_Y_M = LAND_HEIGHT_M + 2; // the sign stands on this, over the place
const DESIGN_Y_M = LAND_HEIGHT_M + 25; // above the plan preview
const WARNING_COLOR = cssColor(MARK.warning);
const SNAP_COLOR = cssColor(MARK.snap);
const SYMBOL_COLOR = cssColor(MARK.symbol);
const SYMBOL_OUTLINE = cssColor(MARK.symbolOutline);

export interface PathMarkLayer {
  object: THREE.Group;
  /** The sim's warnings: shown in the 3D view. */
  setWarnings(points: readonly Vec2[]): void;
  /** Warnings after the plan, the snap point, and the resize handles: shown in the design view. */
  setPreview(points: readonly Vec2[], snap: Vec2 | null, handles: readonly Vec2[]): void;
  setDesignMode(on: boolean): void;
  /** Call every frame while the design view is on: mpp = meters per CSS pixel. */
  update(mpp: number): void;
  dispose(): void;
}

export function createPathMarkLayer(): PathMarkLayer {
  const group = new THREE.Group();
  group.name = 'path-marks';

  const warningTex = canvasTexture(drawWarning);
  const snapTex = canvasTexture(drawSnapRing);
  const handleTex = canvasTexture(drawHandle);
  const mat = (map: THREE.Texture, sizeAttenuation: boolean) =>
    new THREE.SpriteMaterial({ map, sizeAttenuation, depthTest: false, depthWrite: false });
  const warning3d = mat(warningTex, false);
  const warning2d = mat(warningTex, true);
  const snap2d = mat(snapTex, true);
  const handle2d = mat(handleTex, true);

  let designMode = false;
  let simPoints: readonly Vec2[] = [];
  let previewPoints: readonly Vec2[] = [];
  let snapPoint: Vec2 | null = null;
  let handles: readonly Vec2[] = [];
  let sprites: { sprite: THREE.Sprite; px: number }[] = [];
  let lastMpp = 1;

  const rebuild = () => {
    for (const { sprite } of sprites) group.remove(sprite);
    sprites = [];
    const add = (p: Vec2, material: THREE.SpriteMaterial, px: number, y: number) => {
      const sprite = new THREE.Sprite(material);
      sprite.position.set(p.x, y, p.z);
      sprite.renderOrder = 10;
      group.add(sprite);
      sprites.push({ sprite, px });
      return sprite;
    };
    if (designMode) {
      for (const p of previewPoints) add(p, warning2d, MARK_PX, DESIGN_Y_M);
      if (snapPoint) add(snapPoint, snap2d, SNAP_PX, DESIGN_Y_M + 1);
      for (const h of handles) add(h, handle2d, HANDLE_PX, DESIGN_Y_M + 2);
      resize(lastMpp);
    } else {
      for (const p of simPoints) {
        const sprite = add(p, warning3d, 0, MARK_3D_Y_M);
        sprite.center.set(0.5, 0); // stands on the place
        sprite.scale.setScalar(MARK_3D_SCALE);
      }
    }
  };

  const resize = (mpp: number) => {
    lastMpp = mpp;
    for (const { sprite, px } of sprites) sprite.scale.setScalar(px * mpp);
  };

  return {
    object: group,
    setWarnings(points) {
      simPoints = points;
      if (!designMode) rebuild();
    },
    setPreview(points, snap, sideHandles) {
      previewPoints = points;
      snapPoint = snap;
      handles = sideHandles;
      if (designMode) rebuild();
    },
    setDesignMode(on) {
      designMode = on;
      rebuild();
    },
    update(mpp) {
      if (designMode && mpp !== lastMpp) resize(mpp);
    },
    dispose() {
      for (const { sprite } of sprites) group.remove(sprite);
      sprites = [];
      warning3d.dispose();
      warning2d.dispose();
      snap2d.dispose();
      handle2d.dispose();
      handleTex.dispose();
      warningTex.dispose();
      snapTex.dispose();
    },
  };
}

const TEX_PX = 64;

function canvasTexture(draw: (ctx: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = TEX_PX;
  canvas.height = TEX_PX;
  const ctx = canvas.getContext('2d');
  if (ctx) draw(ctx);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Warning sign: an orange triangle with a white edge and "!". */
function drawWarning(ctx: CanvasRenderingContext2D): void {
  const s = TEX_PX;
  ctx.beginPath();
  ctx.moveTo(s / 2, 4);
  ctx.lineTo(s - 4, s - 6);
  ctx.lineTo(4, s - 6);
  ctx.closePath();
  ctx.fillStyle = WARNING_COLOR;
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = SYMBOL_COLOR;
  ctx.stroke();
  ctx.fillStyle = SYMBOL_COLOR;
  ctx.font = `bold ${s * 0.5}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('!', s / 2, s * 0.6);
}

/** Snap point: a blue ring. */
function drawSnapRing(ctx: CanvasRenderingContext2D): void {
  const s = TEX_PX;
  ctx.beginPath();
  ctx.arc(s / 2, s / 2, s / 2 - 6, 0, Math.PI * 2);
  ctx.lineWidth = 8;
  ctx.strokeStyle = SNAP_COLOR;
  ctx.stroke();
}

/** Resize handle: a white square with a dark edge. */
function drawHandle(ctx: CanvasRenderingContext2D): void {
  const s = TEX_PX;
  ctx.fillStyle = SYMBOL_COLOR;
  ctx.fillRect(8, 8, s - 16, s - 16);
  ctx.lineWidth = 6;
  ctx.strokeStyle = SYMBOL_OUTLINE;
  ctx.strokeRect(8, 8, s - 16, s - 16);
}
