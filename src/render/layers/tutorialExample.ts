// Render layer: the tutorial's example in the design view (GDD 7.5.12,
// ui/tutorialLayout.ts): each shape still to draw as a dashed outline over
// a see-through fill in the accent color, the numbered click points (the
// next one pulses, still with prefers-reduced-motion), and arrows along a
// one-way road. Only in the design view.
//
// It comes from ui/ with the plan preview (PlanPreview.example). It is
// small, so it is rebuilt on each change; update() keeps the points and the
// dashes the same size on screen at any zoom.
import * as THREE from 'three';
import type { ExampleView } from '../../bridge/design';
import { shapePolygon } from '../../shared/plan';
import type { Vec2 } from '../../shared/types';
import { cssColor, TUTORIAL } from '../palette';
import { LAND_HEIGHT_M } from './terrain';

const Y_M = LAND_HEIGHT_M + 22; // above the plan preview (20 m)
const POINT_PX = 26; // a numbered point on screen, CSS pixels
const PULSE = 0.25; // the next point grows by this much at its pulse
const PULSE_S = 1.2;
const DASH_PX = 10;
const GAP_PX = 6;
const FILL_OPACITY = 0.16;
const ARROW_EVERY_M = 40; // one-way arrows along the road
const TEX_PX = 64;

export interface TutorialExampleLayer {
  object: THREE.Group;
  setExample(example: ExampleView | null): void;
  /** Every frame while the design view is on: mpp = meters per CSS pixel, now = ms. */
  update(mpp: number, now: number): void;
  dispose(): void;
}

export function createTutorialExampleLayer(): TutorialExampleLayer {
  const group = new THREE.Group();
  group.name = 'tutorial-example';
  const fill = new THREE.MeshBasicMaterial({
    color: TUTORIAL.example,
    transparent: true,
    opacity: FILL_OPACITY,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const line = new THREE.LineDashedMaterial({
    color: TUTORIAL.example,
    dashSize: 4,
    gapSize: 3,
    depthTest: false,
  });
  const arrowMat = new THREE.MeshBasicMaterial({
    color: TUTORIAL.example,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const textures = new Map<string, THREE.CanvasTexture>();
  const spriteMats = new Map<string, THREE.SpriteMaterial>();
  const pointMat = (n: number, next: boolean) => {
    const key = `${n}:${next}`;
    let mat = spriteMats.get(key);
    if (!mat) {
      const tex = numberTexture(n, next);
      textures.set(key, tex);
      mat = new THREE.SpriteMaterial({ map: tex, depthTest: false, depthWrite: false });
      spriteMats.set(key, mat);
    }
    return mat;
  };
  const reduceMotion =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

  let points: { sprite: THREE.Sprite; next: boolean }[] = [];
  let lastMpp = 0;

  const clear = () => {
    for (const child of [...group.children]) {
      group.remove(child);
      if (child instanceof THREE.Mesh || child instanceof THREE.LineLoop) child.geometry.dispose();
    }
    points = [];
  };

  const resize = (mpp: number, now: number) => {
    lastMpp = mpp;
    line.dashSize = DASH_PX * mpp;
    line.gapSize = GAP_PX * mpp;
    const beat = reduceMotion ? 0 : (Math.sin((now / 1000 / PULSE_S) * 2 * Math.PI) + 1) / 2;
    for (const p of points) {
      p.sprite.scale.setScalar(POINT_PX * mpp * (p.next ? 1 + PULSE * beat : 1));
    }
  };

  return {
    object: group,
    setExample(example) {
      clear();
      if (!example) return;
      for (const shape of example.shapes) {
        const poly = shapePolygon(shape);
        const outline = new THREE.Shape(poly.map((p) => new THREE.Vector2(p.x, -p.z)));
        const geo = new THREE.ShapeGeometry(outline);
        geo.rotateX(-Math.PI / 2); // the shape's y is -z: lay it flat
        const mesh = new THREE.Mesh(geo, fill);
        mesh.position.y = Y_M;
        mesh.renderOrder = 11;
        group.add(mesh);
        const loop = new THREE.LineLoop(
          new THREE.BufferGeometry().setFromPoints(
            poly.map((p) => new THREE.Vector3(p.x, Y_M + 0.1, p.z)),
          ),
          line,
        );
        loop.computeLineDistances();
        loop.renderOrder = 12;
        group.add(loop);
      }
      for (const [a, b] of example.arrows) {
        for (const at of arrowSpots(a, b)) {
          const mesh = new THREE.Mesh(arrowGeometry(), arrowMat);
          mesh.position.set(at.x, Y_M + 0.2, at.z);
          mesh.rotation.y = Math.atan2(a.z - b.z, b.x - a.x); // game angle: 0 east, counter-clockwise
          mesh.renderOrder = 12;
          group.add(mesh);
        }
      }
      for (const p of example.points) {
        const sprite = new THREE.Sprite(pointMat(p.n, p.next));
        sprite.position.set(p.at.x, Y_M + (p.next ? 2 : 1), p.at.z);
        sprite.renderOrder = p.next ? 14 : 13;
        group.add(sprite);
        points.push({ sprite, next: p.next });
      }
      if (lastMpp > 0) resize(lastMpp, performance.now());
    },
    update(mpp, now) {
      if (points.length === 0 && mpp === lastMpp) return;
      resize(mpp, now);
    },
    dispose() {
      clear();
      fill.dispose();
      line.dispose();
      arrowMat.dispose();
      for (const m of spriteMats.values()) m.dispose();
      for (const t of textures.values()) t.dispose();
    },
  };
}

/** Where the arrows of a one-way road go: along its center line, at least one. */
function arrowSpots(a: Vec2, b: Vec2): Vec2[] {
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  const n = Math.max(1, Math.floor(len / ARROW_EVERY_M));
  return Array.from({ length: n }, (_, i) => {
    const k = (i + 0.5) / n;
    return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k };
  });
}

/** A flat arrow head 6 m long pointing along +x (turned to the road by rotation.y). */
function arrowGeometry(): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  // prettier-ignore
  geo.setAttribute('position', new THREE.Float32BufferAttribute([
    3, 0, 0,  -3, 0, -3,  -1.5, 0, 0,
    3, 0, 0,  -1.5, 0, 0,  -3, 0, 3,
  ], 3));
  return geo;
}

/** A numbered point: a filled accent circle (the next one with a white ring) and its number. */
function numberTexture(n: number, next: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = TEX_PX;
  canvas.height = TEX_PX;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const s = TEX_PX;
    ctx.beginPath();
    ctx.arc(s / 2, s / 2, s / 2 - 4, 0, Math.PI * 2);
    ctx.fillStyle = cssColor(TUTORIAL.example);
    ctx.fill();
    ctx.lineWidth = next ? 6 : 3;
    ctx.strokeStyle = cssColor(TUTORIAL.number);
    ctx.stroke();
    ctx.fillStyle = cssColor(TUTORIAL.number);
    ctx.font = `bold ${s * 0.5}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(n), s / 2, s * 0.54);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
