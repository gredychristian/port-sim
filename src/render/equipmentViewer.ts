// The equipment screen's 3D models (GDD 3.5 and 7.3, bridge/modelViewer.ts):
// a still picture per catalog item for the gallery cards, and one item
// drawn live in the detail pane, at work (models/index.ts equipmentEntry:
// the same demo as the asset gallery), with an orbit camera: drag to turn,
// right drag to pan, scroll to zoom. The models are drawn the way the game
// draws them: InstancedMesh, the model material, the instance color.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { ModelViewer } from '../bridge/modelViewer';
import type { ContainerSpec, EquipmentItem } from '../shared/types';
import { modelMaterial } from './models/build';
import { equipmentEntry, type GalleryEntry } from './models';
import { GALLERY, LIGHT } from './palette';

const THUMB_W = 360;
const THUMB_H = 240;
const THUMB_POSE_S = 4; // the demo's time in the still picture: the crane a little turned

/** One model in its own small scene: ground, lights, the model, its parts. */
interface Stage {
  scene: THREE.Scene;
  entry: GalleryEntry;
  model: THREE.Group; // the model and its parts, without the ground
  parts: Record<string, THREE.Object3D | undefined>;
  /** The floor and the fog for a camera this far from the model. */
  setViewDistance(distM: number): void;
  dispose(): void;
}

function buildStage(entry: GalleryEntry): Stage {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(GALLERY.background);
  const sun = new THREE.DirectionalLight(LIGHT.sun, 2.2);
  sun.position.set(0.4, 1, -0.3); // as in the game
  scene.add(sun, new THREE.HemisphereLight(LIGHT.sky, LIGHT.ground, 1.2));

  // A quiet floor: a disc that fades into the background at its rim, and
  // a 5 m grid near the model. No scene fog: the game's fog shader
  // (edgeFog.ts) fogs by the distance to the map edge, and this scene
  // stands at the map's corner.
  const disc = new THREE.CircleGeometry(1, 64).rotateX(-Math.PI / 2);
  const inner = new THREE.Color(GALLERY.ground);
  const rim = new THREE.Color(GALLERY.background);
  const colors: number[] = [];
  const at = disc.getAttribute('position');
  for (let i = 0; i < at.count; i++) {
    const k = Math.min(1, Math.hypot(at.getX(i), at.getZ(i)));
    colors.push(
      ...inner
        .clone()
        .lerp(rim, k * k)
        .toArray(),
    );
  }
  disc.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const ground = new THREE.Mesh(disc, new THREE.MeshBasicMaterial({ vertexColors: true }));
  ground.position.y = -0.01;
  scene.add(ground);
  let grid: THREE.GridHelper | null = null;

  const model = new THREE.Group();
  const material = modelMaterial();
  const mesh = new THREE.InstancedMesh(entry.lods.lod0, material, 1);
  mesh.setMatrixAt(0, new THREE.Matrix4().makeScale(1, entry.copies[0]?.scaleY ?? 1, 1));
  mesh.setColorAt(0, new THREE.Color(entry.copies[0]?.color ?? 0xffffff));
  model.add(mesh);
  const parts: Record<string, THREE.Object3D | undefined> = {};
  if (entry.showParts) {
    for (const part of Object.values(entry.lods.parts ?? {})) {
      if (part.parent === null) model.add(part); // the nested ones come with their root
    }
    for (const [name, part] of Object.entries(entry.lods.parts ?? {})) parts[name] = part;
    model.traverse((o) => {
      if (o.name === 'lod0' || o.name === 'lod1') o.visible = o.name === 'lod0';
    });
  }
  scene.add(model);
  return {
    scene,
    entry,
    model,
    parts,
    setViewDistance(distM) {
      ground.scale.setScalar(distM * 2.2);
      const sizeM = Math.ceil((distM * 1.1) / 10) * 10;
      if (grid?.userData.sizeM === sizeM) return;
      if (grid) {
        scene.remove(grid);
        grid.dispose();
      }
      grid = new THREE.GridHelper(sizeM, sizeM / 5, GALLERY.grid, GALLERY.grid);
      grid.userData.sizeM = sizeM;
      const material = grid.material as THREE.Material;
      material.transparent = true;
      material.opacity = 0.25;
      grid.position.y = 0.002;
      scene.add(grid);
    },
    dispose() {
      const geometries = new Set<THREE.BufferGeometry>([entry.lods.lod0, entry.lods.lod1]);
      const materials = new Set<THREE.Material>([material]);
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          geometries.add(o.geometry);
          for (const m of Array.isArray(o.material) ? o.material : [o.material]) materials.add(m);
        }
      });
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      grid?.dispose();
      mesh.dispose();
    },
  };
}

/** Where the camera looks from: the north west and above, where the sun lights the sides. */
const VIEW_DIR = new THREE.Vector3(-0.55, 0.45, -0.7).normalize();

/** The box around the visible model (lod0 only), its parts posed as they are now. */
function visibleBox(model: THREE.Object3D, into = new THREE.Box3()): THREE.Box3 {
  model.updateMatrixWorld(true);
  const part = new THREE.Box3();
  model.traverseVisible((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    if (o instanceof THREE.InstancedMesh) {
      if (!o.boundingBox) o.computeBoundingBox();
      part.copy(o.boundingBox!).applyMatrix4(o.matrixWorld);
    } else {
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      part.copy(o.geometry.boundingBox!).applyMatrix4(o.matrixWorld);
    }
    into.union(part);
  });
  return into;
}

/**
 * The camera from VIEW_DIR at the box's center, as close as it can be with
 * every corner of the box in view (the box fills `fill` of the frame where
 * it is tightest). Returns the camera's distance from the center.
 */
function frame(
  camera: THREE.PerspectiveCamera,
  box: THREE.Box3,
  target: THREE.Vector3,
  fill: number,
): number {
  box.getCenter(target);
  camera.position.copy(target).add(VIEW_DIR);
  camera.lookAt(target);
  camera.updateMatrixWorld();
  const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
  const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
  const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * fill;
  const tanH = tanV * camera.aspect;
  let dist = 0;
  const v = new THREE.Vector3();
  for (let i = 0; i < 8; i++) {
    v.set(
      i & 1 ? box.max.x : box.min.x,
      i & 2 ? box.max.y : box.min.y,
      i & 4 ? box.max.z : box.min.z,
    );
    v.sub(target);
    const toward = v.dot(VIEW_DIR); // a corner nearer the camera needs more room
    dist = Math.max(
      dist,
      toward + Math.abs(v.dot(right)) / tanH,
      toward + Math.abs(v.dot(up)) / tanV,
    );
  }
  camera.position.copy(target).addScaledVector(VIEW_DIR, dist);
  camera.near = Math.max(0.05, dist / 100);
  camera.far = dist * 30;
  camera.updateProjectionMatrix();
  camera.lookAt(target);
  return dist;
}

/** The viewer. containerSpec gives the container sizes (from the full state; null before). */
export function createEquipmentViewer(containerSpec: () => ContainerSpec | null): ModelViewer & {
  dispose(): void;
} {
  const thumbs = new Map<string, string | null>();
  let thumbRenderer: THREE.WebGLRenderer | null = null;

  const entryOf = (item: EquipmentItem): GalleryEntry | null => {
    const c = containerSpec();
    return c ? equipmentEntry(item, c) : null;
  };

  return {
    thumbnail(item) {
      if (thumbs.has(item.id)) return thumbs.get(item.id)!;
      const entry = entryOf(item);
      if (!entry) return null; // no model, or no data yet: try again later
      thumbRenderer ??= new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
      thumbRenderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      thumbRenderer.setSize(THUMB_W, THUMB_H, false);
      const stage = buildStage(entry);
      entry.animate?.(stage.parts, THUMB_POSE_S);
      const camera = new THREE.PerspectiveCamera(30, THUMB_W / THUMB_H, 0.1, 2000);
      stage.setViewDistance(frame(camera, visibleBox(stage.model), new THREE.Vector3(), 0.9));
      thumbRenderer.render(stage.scene, camera);
      const url = thumbRenderer.domElement.toDataURL('image/png');
      stage.dispose();
      thumbs.set(item.id, url);
      return url;
    },

    mount(canvas, item) {
      const entry = entryOf(item);
      if (!entry) return () => {};
      const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      const stage = buildStage(entry);
      const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 2000);
      const controls = new OrbitControls(camera, canvas);
      // Framed around everything the demo reaches (a crane's boom slews round).
      const box = new THREE.Box3();
      for (let t = 0; t <= 40; t += 2.5) {
        entry.animate?.(stage.parts, t);
        visibleBox(stage.model, box);
      }
      controls.enableDamping = true;
      controls.maxPolarAngle = Math.PI / 2 - 0.03; // stay above the ground

      const resize = () => {
        const w = canvas.clientWidth;
        const h = canvas.clientHeight;
        if (w === 0 || h === 0) return;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        const dist = frame(camera, box, controls.target, 0.9);
        stage.setViewDistance(dist);
        controls.minDistance = dist * 0.2;
        controls.maxDistance = dist * 2.5;
        controls.update();
      };
      const observer = new ResizeObserver(resize);
      observer.observe(canvas);
      resize();

      let frameId = 0;
      const startMs = performance.now();
      const draw = (now: number) => {
        entry.animate?.(stage.parts, (now - startMs) / 1000);
        controls.update();
        renderer.render(stage.scene, camera);
        frameId = requestAnimationFrame(draw);
      };
      frameId = requestAnimationFrame(draw);
      return () => {
        cancelAnimationFrame(frameId);
        observer.disconnect();
        controls.dispose();
        stage.dispose();
        renderer.dispose();
      };
    },

    dispose() {
      thumbRenderer?.dispose();
      thumbRenderer = null;
      thumbs.clear();
    },
  };
}
