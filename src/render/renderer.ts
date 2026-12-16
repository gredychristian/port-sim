// Scene, camera, lights, and the requestAnimationFrame loop.
//
// render/ only draws. It never decides game rules: everything it shows
// comes from the sim through bridge/. 1 unit = 1 m.
import * as THREE from 'three';
import { getSelectedId, onSelection, setSelectedId } from '../bridge/selection';
import { onFullState, onSnapshot } from '../bridge/simClient';
import { createCameraControls } from './camera';
import { createFpsCounter, type FpsCounter } from './fps';
import { createContainerLayer } from './layers/containers';
import { createMoverLayer } from './layers/movers';
import { createTerrain } from './layers/terrain';

const SKY_COLOR = 0xdce8f0; // plain light sky

export interface Renderer {
  dispose(): void;
}

/** Creates a full-size canvas inside container and starts drawing. */
export function createRenderer(container: HTMLElement): Renderer {
  // logarithmicDepthBuffer: the view goes from 20 m to over 10 km, which
  // is too much range for a normal depth buffer (far surfaces would flicker).
  const renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(SKY_COLOR);

  const camera = new THREE.PerspectiveCamera(50, 1, 1, 60000);

  // Sun high in the north-east sky plus soft light from all around.
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(0.4, 1, -0.3);
  scene.add(sun);
  scene.add(new THREE.HemisphereLight(0xeef4ff, 0x8a8f94, 1.2));

  const terrain = createTerrain();
  scene.add(terrain.object);

  const containers = createContainerLayer();
  const movers = createMoverLayer();
  scene.add(containers.object, movers.object);
  const stopFullState = onFullState((full) => {
    if (!full.map) {
      console.warn(
        `Peta "${full.mapId}" belum dibuat: daratan sementara dipakai. Lihat tools/build-map/README.md.`,
      );
    }
    terrain.setMap(full.map);
    containers.reset(full);
    setSelectedId(null); // new world (start or load): old ids mean nothing
  });
  const stopSnapshot = onSnapshot((s) => {
    containers.applyChanges(s.containerChanges);
    movers.push(s.movers, performance.now());
  });

  // Selection: left click picks the object under the cursor, right click
  // clears it. Only containers can be picked so far; more layers add
  // their own pick() here later (vehicles, cranes, ships, structures).
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const pickAt = (x: number, y: number): number | null => {
    const el = renderer.domElement;
    ndc.set((x / el.clientWidth) * 2 - 1, -(y / el.clientHeight) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    return containers.pick(raycaster);
  };
  containers.setHighlight(getSelectedId());
  const stopSelection = onSelection((id) => containers.setHighlight(id));

  const controls = createCameraControls(camera, renderer.domElement, {
    onSelect: (x, y) => setSelectedId(pickAt(x, y)), // empty spot: deselect
    onDeselect: () => setSelectedId(null),
  });
  const fps: FpsCounter | null = import.meta.env.DEV ? createFpsCounter(container) : null;

  // Match the canvas to the container size.
  const resize = () => {
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (w === 0 || h === 0) return;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  resize();

  let last = performance.now();
  let frameId = 0;
  const frame = (now: number) => {
    const dt = Math.min((now - last) / 1000, 0.1); // cap after a tab switch
    last = now;
    controls.update(dt);
    movers.update(now);
    renderer.render(scene, camera);
    fps?.frame(now);
    frameId = requestAnimationFrame(frame);
  };
  frameId = requestAnimationFrame(frame);

  return {
    dispose() {
      cancelAnimationFrame(frameId);
      stopFullState();
      stopSnapshot();
      stopSelection();
      observer.disconnect();
      controls.dispose();
      terrain.dispose();
      fps?.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
