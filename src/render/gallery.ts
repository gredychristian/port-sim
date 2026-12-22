// Asset gallery (?gallery on the dev server, GDD 8.1.4): every model of
// src/render/models/ side by side on a 1 m grid, with an orbit camera, a
// switch between LOD0 and LOD1, and a label per model with its name, its
// size, and its triangle count. No sim runs here.
//
// The models are drawn the way the game draws them: InstancedMesh, the
// model material, and the instance color (for a container: a line color).
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { formatNumber } from '../shared/units';
import type { Lod } from './lod';
import { modelMaterial, triangleCount } from './models/build';
import type { GalleryEntry } from './models';
import { GALLERY, LIGHT } from './palette';

const GAP_M = 5; // between two models
const COPY_GAP_M = 0.6; // between copies of one model
const MIN_GRID_M = 100; // side of the grid, at least: longer rows get a bigger one
const LABEL_ABOVE_M = 1.2;

export interface Gallery {
  dispose(): void;
}

/** "6,058" : meters with three decimals, Indonesian style. */
function meters(m: number): string {
  return m.toLocaleString('id-ID', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
}

function button(text: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = text;
  b.addEventListener('click', onClick);
  return b;
}

/** The LOD an object of a part belongs to: its nearest 'lod0' or 'lod1' (itself or above). */
function lodOfObject(o: THREE.Object3D): Lod | null {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) {
    if (p.name === 'lod0') return 0;
    if (p.name === 'lod1') return 1;
  }
  return null;
}

/** The parts that are not inside another part: adding these adds them all. */
function rootParts(entry: GalleryEntry): THREE.Object3D[] {
  return Object.values(entry.lods.parts ?? {}).filter((p) => p.parent === null);
}

/** Triangles of a model in one LOD, its parts included when they are shown. */
function trianglesWithParts(entry: GalleryEntry, lod: Lod): number {
  let n = triangleCount(lod === 0 ? entry.lods.lod0 : entry.lods.lod1);
  if (!entry.showParts) return n;
  for (const part of rootParts(entry)) {
    part.traverse((o) => {
      if (o instanceof THREE.Mesh && lodOfObject(o) === lod) n += triangleCount(o.geometry);
    });
  }
  return n;
}

/** Draws the gallery into sceneEl (the canvas) and hudEl (buttons and labels). */
export function createGallery(
  sceneEl: HTMLElement,
  hudEl: HTMLElement,
  entries: GalleryEntry[],
  view?: { fit?: boolean; from?: [number, number, number] },
): Gallery {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  sceneEl.appendChild(renderer.domElement);
  const labels = new CSS2DRenderer();
  Object.assign(labels.domElement.style, {
    position: 'absolute',
    inset: '0',
    pointerEvents: 'none',
  });
  sceneEl.appendChild(labels.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(GALLERY.background);
  const sun = new THREE.DirectionalLight(LIGHT.sun, 2.2);
  sun.position.set(0.4, 1, -0.3); // as in the game
  scene.add(sun, new THREE.HemisphereLight(LIGHT.sky, LIGHT.ground, 1.2));

  // Ground with a 1 m grid and heavier lines every 10 m, long enough for the whole row.
  const rowM = entries.reduce((n, e) => n + e.sizeM.length + GAP_M, 0);
  const GRID_M = Math.max(MIN_GRID_M, Math.ceil(rowM / 20) * 20 + 20);
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(GRID_M, GRID_M).rotateX(-Math.PI / 2),
    new THREE.MeshLambertMaterial({ color: GALLERY.ground }),
  );
  ground.position.y = -0.005;
  const fine = new THREE.GridHelper(GRID_M, GRID_M, GALLERY.grid, GALLERY.grid);
  fine.position.y = 0.002;
  const major = new THREE.GridHelper(GRID_M, GRID_M / 10, GALLERY.gridMajor, GALLERY.gridMajor);
  major.position.y = 0.004;
  scene.add(ground, fine, major);

  // Models one after the other along -x (their length), standing on y = 0,
  // so the first is on the left as seen from the camera (north of the row).
  // The copies of one model stand side by side across (z), centered on z = 0.
  const material = modelMaterial();
  const meshes: [THREE.InstancedMesh, THREE.InstancedMesh][] = [];
  const partGroups: THREE.Object3D[] = []; // moving parts (hatch covers, crane parts), each with lod0 and lod1
  const animations: {
    animate: NonNullable<GalleryEntry['animate']>;
    parts: Record<string, THREE.Object3D | undefined>;
  }[] = [];
  const labelTexts: { entry: GalleryEntry; tris: HTMLElement }[] = [];
  let x = 0;
  const matrix = new THREE.Matrix4();
  for (const entry of entries) {
    const step = entry.sizeM.width + COPY_GAP_M;
    const xc = x - entry.sizeM.length / 2;
    const make = (geometry: THREE.BufferGeometry) => {
      const mesh = new THREE.InstancedMesh(geometry, material, entry.copies.length);
      entry.copies.forEach((copy, i) => {
        const zc = (i - (entry.copies.length - 1) / 2) * step;
        matrix.makeScale(1, copy.scaleY ?? 1, 1).setPosition(xc, 0, zc);
        mesh.setMatrixAt(i, matrix);
        mesh.setColorAt(i, new THREE.Color(copy.color));
      });
      scene.add(mesh);
      return mesh;
    };
    const pair: [THREE.InstancedMesh, THREE.InstancedMesh] = [
      make(entry.lods.lod0),
      make(entry.lods.lod1),
    ];
    meshes.push(pair);
    if (entry.showParts) {
      // Each copy gets its own parts, beside it.
      entry.copies.forEach((_, i) => {
        const zc = (i - (entry.copies.length - 1) / 2) * step;
        const copies: THREE.Object3D[] = [];
        for (const part of rootParts(entry)) {
          const copy = part.clone();
          copy.position.x += xc;
          copy.position.z += zc;
          scene.add(copy);
          partGroups.push(copy);
          copies.push(copy);
        }
        if (entry.animate) {
          // The parts of the copy by name (the nested ones were cloned with their root).
          const parts: Record<string, THREE.Object3D | undefined> = {};
          for (const name of Object.keys(entry.lods.parts ?? {})) {
            parts[name] = copies.map((c) => c.getObjectByName(name)).find((o) => o !== undefined);
          }
          animations.push({ animate: entry.animate, parts });
        }
      });
    }

    const label = document.createElement('div');
    Object.assign(label.style, {
      padding: '4px 8px',
      borderRadius: '6px',
      background: 'var(--surface)',
      boxShadow: 'var(--shadow)',
      font: '12px var(--font)',
      color: 'var(--fg)',
      textAlign: 'center',
      lineHeight: '1.4',
      whiteSpace: 'nowrap',
    });
    const name = document.createElement('div');
    name.style.fontWeight = '600';
    name.textContent = entry.name;
    const dims = document.createElement('div');
    const s = entry.sizeM;
    dims.textContent = `${meters(s.length)} × ${meters(s.width)} × ${meters(s.height)} m`;
    const tris = document.createElement('div');
    tris.className = 'muted';
    label.append(name, dims, tris);
    const anchor = new CSS2DObject(label);
    anchor.position.set(xc, s.height + LABEL_ABOVE_M, 0);
    anchor.center.set(0.5, 1);
    scene.add(anchor);
    labelTexts.push({ entry, tris });
    x -= entry.sizeM.length + GAP_M;
  }
  // Center the row on the grid.
  const shift = -(x + GAP_M) / 2;
  for (const o of scene.children) {
    if (o instanceof THREE.InstancedMesh || o instanceof CSS2DObject) o.position.x += shift;
  }
  for (const g of partGroups) g.position.x += shift;

  // LOD and wireframe switches.
  let lod: Lod = 0;
  const panel = document.createElement('div');
  panel.className = 'card';
  Object.assign(panel.style, {
    position: 'absolute',
    top: '16px',
    left: '16px',
    maxWidth: '320px',
  });
  const title = document.createElement('div');
  title.textContent = 'Galeri aset';
  Object.assign(title.style, {
    fontWeight: '600',
    fontSize: 'var(--text-lg)',
    marginBottom: '8px',
  });
  const lodRow = document.createElement('div');
  lodRow.className = 'segmented';
  Object.assign(lodRow.style, { display: 'flex', gap: '6px', marginBottom: '8px' });
  const lodButtons = ([0, 1] as const).map((l) => button(`LOD${l}`, () => setLod(l)));
  const wire = button('Wireframe', () => {
    material.wireframe = !material.wireframe;
    wire.setAttribute('aria-pressed', String(material.wireframe));
  });
  wire.setAttribute('aria-pressed', 'false');
  lodRow.append(...lodButtons, wire);
  const help = document.createElement('div');
  help.className = 'muted';
  help.style.fontSize = 'var(--text-sm)';
  help.textContent =
    'Seret kiri: putar. Seret kanan: geser. Scroll: zoom. Grid 1 m, garis tebal tiap 10 m.';
  panel.append(title, lodRow, help);
  hudEl.appendChild(panel);

  function setLod(next: Lod): void {
    lod = next;
    for (const [near, far] of meshes) {
      near.visible = lod === 0;
      far.visible = lod === 1;
    }
    for (const g of partGroups) {
      g.traverse((o) => {
        if (o.name === 'lod0' || o.name === 'lod1') o.visible = o.name === `lod${lod}`;
      });
    }
    lodButtons.forEach((b, i) => b.setAttribute('aria-pressed', String(i === lod)));
    for (const { entry, tris } of labelTexts) {
      const n0 = formatNumber(trianglesWithParts(entry, 0));
      const n1 = formatNumber(trianglesWithParts(entry, 1));
      tris.textContent =
        lod === 0 ? `LOD0: ${n0} segitiga (LOD1: ${n1})` : `LOD1: ${n1} segitiga (LOD0: ${n0})`;
    }
  }
  setLod(0);

  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 2000);
  // From the north, where the sun lights the sides, a little to the west
  // so the doors (-x) show too; the whole row in view.
  camera.position.set(-12, 18, -42);
  if (rowM > MIN_GRID_M)
    camera.position.multiplyScalar(rowM / 90); // the whole row in view
  else if (view?.fit) {
    // Few models (?only=): close enough that they fill the view.
    const big = Math.max(
      ...entries.map((e) => Math.max(e.sizeM.length, e.sizeM.width, e.sizeM.height)),
    );
    camera.position.multiplyScalar(Math.max(0.15, (big * 2.2) / 47));
  }
  if (view?.from) camera.position.set(...view.from);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 1.3, 0);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI / 2 - 0.02; // stay above the ground
  controls.update();

  const resize = () => {
    const w = sceneEl.clientWidth;
    const h = sceneEl.clientHeight;
    if (w === 0 || h === 0) return;
    renderer.setSize(w, h);
    labels.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(sceneEl);
  resize();

  let frameId = 0;
  const startMs = performance.now();
  const frame = (now: number) => {
    for (const a of animations) a.animate(a.parts, (now - startMs) / 1000);
    controls.update();
    renderer.render(scene, camera);
    labels.render(scene, camera);
    frameId = requestAnimationFrame(frame);
  };
  frameId = requestAnimationFrame(frame);

  return {
    dispose() {
      cancelAnimationFrame(frameId);
      observer.disconnect();
      controls.dispose();
      for (const pair of meshes) for (const m of pair) m.dispose();
      material.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      labels.domElement.remove();
      panel.remove();
    },
  };
}
