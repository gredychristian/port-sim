// Scene, camera, lights, and the requestAnimationFrame loop.
//
// render/ only draws. It never decides game rules: everything it shows
// comes from the sim through bridge/. 1 unit = 1 m.
//
// Two views share one scene: the 3D view (perspective camera, camera.ts)
// and the 2D design view (orthographic camera from above, designView.ts).
// bridge/design.ts says which one is on.
import * as THREE from 'three';
import {
  emitDesignPointer,
  getPlanPreview,
  isDesignMode,
  onDesignMode,
  onPlanPreview,
  type PlanPreview,
} from '../bridge/design';
import { getSelectedId, onFocus, onSelection, setSelectedId } from '../bridge/selection';
import { setSelectionScreen } from '../bridge/selectionMark';
import { onFullState, onSnapshot } from '../bridge/simClient';
import {
  getGuideTargets,
  onLookRequest,
  setGuideScreen,
  type GuideScreenPoint,
  type GuideTarget,
} from '../bridge/tutorialGuide';
import { sampleHeight, type Heightmap } from '../shared/terrain/heightmap';
import type { ContainerFlow, ContainerSpec, Structure, Vec2 } from '../shared/types';
import { createCameraControls } from './camera';
import { createDesignView } from './designView';
import { createEdgeFog, setEdgeFogOn } from './edgeFog';
import { createFpsCounter, type FpsCounter } from './fps';
import { createBuildPreviewLayer } from './layers/buildPreview';
import { createContainerLayer } from './layers/containers';
import { createMoverLayer } from './layers/movers';
import { createEquipmentViewer } from './equipmentViewer';
import { provideModelViewer } from '../bridge/modelViewer';
import { SurfaceIndex } from './surface';
import { createPathMarkLayer } from './layers/pathMarks';
import { createShipLayer } from './layers/ships';
import { createSunShadow, markShadows, shadowsAllowed } from './shadows';
import { createStructureLayer } from './layers/structures';
import { createTerrain } from './layers/terrain';
import { createTutorialExampleLayer } from './layers/tutorialExample';
import { LIGHT, SKY } from './palette';
import { createRenderClock } from './renderClock';
import { startView } from './startView';
import { createWeatherEffect } from './weather';

/** The tutorial pointer stands this high over a unit or ship (meters), over the ground for a point. */
const GUIDE_OBJECT_Y_M = 12;
const GUIDE_GROUND_Y_M = 2;

/** Visible ground height of the 3D view at distance d (50 degree field of view, looking down). */
const VIEW_HEIGHT_PER_DISTANCE = 2 * Math.tan(THREE.MathUtils.degToRad(25));

const SKY_COLOR = SKY;

export interface Renderer {
  dispose(): void;
}

/** Creates a full-size canvas inside container and starts drawing. */
export function createRenderer(container: HTMLElement): Renderer {
  // logarithmicDepthBuffer: the view goes from 20 m to over 10 km, which
  // is too much range for a normal depth buffer (far surfaces would flicker).
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    logarithmicDepthBuffer: true,
    stencil: true, // the sea's hole under each hull (waterCut.ts)
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(SKY_COLOR);
  // The map fades into the sky near its edges (edgeFog.ts), so its end is not a hard line.
  const fog = createEdgeFog(SKY_COLOR);
  scene.fog = fog;

  const camera = new THREE.PerspectiveCamera(50, 1, 1, 60000);

  // Sun high in the north-east sky plus soft light from all around.
  const sun = new THREE.DirectionalLight(LIGHT.sun, 2.2);
  sun.position.set(0.4, 1, -0.3);
  scene.add(sun);
  const ambient = new THREE.HemisphereLight(LIGHT.sky, LIGHT.ground, 1.2);
  scene.add(ambient);
  // Shadows near the camera, off far out and in the design view, `?shadows=0` for none (shadows.ts).
  const sunShadow = createSunShadow(renderer, scene, sun, shadowsAllowed(location.search));
  // Grayer sky and rain in bad weather (weather.ts).
  const weather = createWeatherEffect({ scene, fog, skyColor: SKY_COLOR, sun, ambient });

  const terrain = createTerrain();
  scene.add(terrain.object);

  const surface = new SurfaceIndex(); // what the land units stand on
  // One drawing clock for every moving thing (renderClock.ts, architecture.md section 6).
  const clock = createRenderClock();
  const movers = createMoverLayer(surface, clock);
  // A hatch cover on a crane hangs under its spreader.
  const ships = createShipLayer((id, out) => movers.spreaderMatrix(id, out), clock);
  // Containers on trucks and cranes go where the movers hold them; those on board in the ship's group.
  const containers = createContainerLayer(
    (id, out, heightM) => movers.carryMatrix(id, out, heightM),
    ships.cargoHost,
  );
  const structures = createStructureLayer();
  const preview = createBuildPreviewLayer();
  preview.object.visible = false;
  const pathMarks = createPathMarkLayer();
  const example = createTutorialExampleLayer(); // the tutorial's example (design view only)
  example.object.visible = false;
  scene.add(
    example.object,
    containers.object,
    movers.object,
    structures.object,
    preview.object,
    pathMarks.object,
    ships.object,
  );
  // The camera keeps above the terrain (set once the controls exist, below).
  let setGround: (hm: Heightmap | null) => void = () => {};

  // Middles of the built structures, by id (focusObject, the tutorial pointer).
  let structureById = new Map<number, Structure>();
  const setStructureIndex = (list: readonly Structure[]) => {
    structureById = new Map(list.map((x) => [x.id, x]));
  };
  let heightAt: (x: number, z: number) => number = () => 0;

  // Warning signs: places no road reaches, and quays ships cannot reach.
  let pathPoints: Vec2[] = [];
  let seaPoints: Vec2[] = [];
  const showWarnings = () => pathMarks.setWarnings([...pathPoints, ...seaPoints]);
  // The equipment screen's 3D models (bridge/modelViewer.ts).
  let containerSpec: ContainerSpec | null = null;
  const viewer = createEquipmentViewer(() => containerSpec);
  provideModelViewer(viewer);
  const stopFullState = onFullState((full) => {
    containerSpec = full.containerSpec;
    if (!full.map) {
      console.warn(`Peta "${full.mapId}" tidak dikenal: hanya laut yang digambar.`);
    }
    terrain.setMap(full.map);
    setGround(full.map?.terrain ?? null);
    containers.reset(full);
    clock.reset(); // a new world: start over at its next snapshot, even back in time
    movers.reset();
    movers.setEquipment(full.equipment, full.gateTrucks);
    structures.setWorld(full.map, full.buildRules, full.equipment);
    structures.setModels(full.structureModels);
    structures.setStructures(full.structures);
    surface.setStructures(full.structures);
    setStructureIndex(full.structures);
    preview.setWorld(full.map, full.buildRules, full.structureModels, full.equipment);
    pathPoints = full.pathWarnings.map((w) => w.at);
    seaPoints = full.seaWarnings.map((w) => w.at);
    showWarnings();
    showPlan(getPlanPreview());
    ships.setWorld([...full.shipClasses, full.carrierClass], full.shippingLines, full.equipment);
    ships.push(full.ships, full.gameTime);
    weather.setWeather(full.weather.state, full.weather.windMs);
    setSelectedId(null); // new world (start or load): old ids mean nothing
  });
  const stopSnapshot = onSnapshot((s) => {
    if (s.yardBlocks) containers.setBlocks(s.yardBlocks);
    containers.applyChanges(s.containerChanges);
    if (s.structures) {
      structures.setStructures(s.structures);
      surface.setStructures(s.structures);
      setStructureIndex(s.structures);
    }
    if (s.terrain) {
      terrain.setTerrain(s.terrain);
      setGround(s.terrain);
    }
    if (s.pathWarnings) pathPoints = s.pathWarnings.map((w) => w.at);
    if (s.seaWarnings) {
      seaPoints = s.seaWarnings.map((w) => w.at);
      showPlan(getPlanPreview());
    }
    if (s.pathWarnings || s.seaWarnings) showWarnings();
    clock.push(s.clockTime, s.speed, performance.now());
    movers.push(s.movers, s.gameTime);
    movers.pushCranes(s.cranes, s.gameTime);
    movers.pushYardMachines(s.yardMachines);
    ships.push(s.ships, s.gameTime);
    weather.setWeather(s.weather.state, s.weather.windMs);
  });

  // Plan of the design mode (from ui/ through bridge/).
  let shownExample: PlanPreview['example'] = null;
  const showPlan = (p: PlanPreview) => {
    preview.setPreview(p);
    if (p.example !== shownExample) {
      shownExample = p.example;
      example.setExample(p.example);
    }
    pathMarks.setPreview([...p.pathWarnings, ...seaPoints], p.snap, p.handles);
    const demolish = new Set<number>();
    const newUses = new Map<number, ContainerFlow>();
    for (const item of p.items) {
      if (item.action === 'demolish') demolish.add(item.structureId);
      else if (item.action === 'setYardUse') newUses.set(item.structureId, item.use);
    }
    structures.setMarks(demolish, p.selectedStructureId, newUses, new Set(p.resizedIds));
  };
  showPlan(getPlanPreview());
  const stopPlan = onPlanPreview(showPlan);

  // Selection: left click picks the object under the cursor, right click
  // clears it. Ships, equipment (movers), containers, and structures
  // (container yards, quays, trestles, roads, gates) can be picked. Ships
  // are at sea, equipment stands on the quays and yards, containers stand
  // on the yards: ships first (or a container on board, when it is nearer
  // than the hull), then equipment, then containers, then the structure
  // under them.
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const pickAt = (x: number, y: number): number | null => {
    const el = renderer.domElement;
    ndc.set((x / el.clientWidth) * 2 - 1, -(y / el.clientHeight) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const ship = ships.pick(raycaster);
    const onBoard = containers.pickOnShips(raycaster);
    if (onBoard && (!ship || onBoard.distance <= ship.distance + 1e-3)) return onBoard.id;
    return (
      ship?.id ?? movers.pick(raycaster) ?? containers.pick(raycaster) ?? structures.pick(raycaster)
    );
  };
  containers.setHighlight(getSelectedId());
  ships.setHighlight(getSelectedId());
  structures.setHighlight(getSelectedId());
  const stopSelection = onSelection((id) => {
    containers.setHighlight(id);
    ships.setHighlight(id);
    structures.setHighlight(id);
  });

  const controls = createCameraControls(camera, renderer.domElement, {
    onSelect: (x, y) => setSelectedId(pickAt(x, y)), // empty spot: deselect
    onDeselect: () => setSelectedId(null),
  });
  setGround = (hm) => {
    heightAt = hm ? (x, z) => sampleHeight(hm, x, z) : () => 0;
    controls.setGroundHeight(heightAt);
  };

  /** Where an object is on the ground now: a unit or vehicle, a ship, or a structure's middle. */
  const shipAt = new THREE.Vector3();
  const positionOfObject = (id: number): Vec2 | null => {
    const unit = movers.positionOf(id);
    if (unit) return unit;
    const ship = ships.cargoHost.frameOf(id);
    if (ship) {
      ship.getWorldPosition(shipAt);
      return { x: shipAt.x, z: shipAt.z };
    }
    const structure = structureById.get(id);
    return structure ? { ...structure.center } : null;
  };
  const positionOfTarget = (t: GuideTarget): Vec2 | null =>
    t.kind === 'ground' ? t.at : positionOfObject(t.id);

  // A notice click (a unit that just arrived, a ship, a structure): the camera slides to it.
  const stopFocus = onFocus((id) => {
    const at = positionOfObject(id);
    if (at) controls.lookAtGround(at);
  });
  // FPS counter: on the dev server, and in a build with ?fps=1 (docs/perf-notes.md).
  const showFps =
    import.meta.env.DEV || new URLSearchParams(window.location.search).get('fps') === '1';
  const fps: FpsCounter | null = showFps ? createFpsCounter(container) : null;

  // 2D design view. Entering starts where the 3D camera looks, at about
  // the same scale; leaving moves the 3D camera to where the 2D view was.
  const design = createDesignView(renderer.domElement, container, {
    onClick: (at, mpp) => emitDesignPointer({ type: 'click', at, mpp }),
    onMove: (at, mpp) => emitDesignPointer({ type: 'move', at, mpp }),
    onCancel: () => emitDesignPointer({ type: 'cancel' }),
  });
  scene.add(design.object);
  let designOn = false;
  const setDesign = (on: boolean) => {
    if (on === designOn) return;
    designOn = on;
    if (on) {
      const view = controls.getView();
      controls.setEnabled(false);
      design.enter(view.target, view.distance * VIEW_HEIGHT_PER_DISTANCE);
    } else {
      controls.lookAtGround(design.getCenter());
      design.exit();
      controls.setEnabled(true);
    }
    preview.object.visible = on;
    example.object.visible = on;
    setEdgeFogOn(fog, !on); // the masterplan stays sharp up to the map edge
    weather.setEnabled(!on); // and plain: no dark sky, no rain
    terrain.setDesignMode(on);
    structures.setDesignMode(on);
    pathMarks.setDesignMode(on);
  };
  setDesign(isDesignMode());
  const stopDesignMode = onDesignMode(setDesign);

  // The tutorial (bridge/tutorialGuide.ts): slide to what the card points at.
  const stopLook = onLookRequest((req) => {
    if (req.kind === 'box') {
      if (designOn) design.glideToBox(req.min, req.max, req.pads);
      else controls.glideTo({ x: (req.min.x + req.max.x) / 2, z: (req.min.z + req.max.z) / 2 });
      return;
    }
    const at = req.targets.map(positionOfTarget).find((p) => p !== null);
    if (!at) return;
    if (designOn) design.glideTo(at);
    else controls.glideTo(at);
  });

  // A point on the ground, `upM` above it, on screen (CSS pixels from the window's top left);
  // off screen or behind the camera: toward it (the edge arrows).
  const guideV = new THREE.Vector3();
  let canvasLeft = 0;
  let canvasTop = 0;
  const toScreen = (cam: THREE.Camera, at: Vec2, upM: number) => {
    const w = renderer.domElement.clientWidth;
    const h = renderer.domElement.clientHeight;
    const ground = Math.max(0, heightAt(at.x, at.z));
    guideV.set(at.x, ground + upM, at.z).project(cam);
    let nx = guideV.x;
    let ny = guideV.y;
    const behind = guideV.z > 1;
    if (behind) {
      nx = -nx; // behind the camera: the way to turn is mirrored
      ny = -ny;
    }
    return {
      x: canvasLeft + ((nx + 1) / 2) * w,
      y: canvasTop + ((1 - ny) / 2) * h,
      onScreen: !behind && Math.abs(nx) <= 1 && Math.abs(ny) <= 1,
    };
  };

  // The tutorial pointer: where its targets are on screen, each frame, sent only when moved.
  // No targets: nothing is computed (no cost while the tutorial is off).
  let guideSent = '';
  const projectGuide = (cam: THREE.Camera) => {
    const targets = getGuideTargets();
    if (targets.length === 0) {
      if (guideSent !== '') {
        guideSent = '';
        setGuideScreen([]);
      }
      return;
    }
    const out: GuideScreenPoint[] = [];
    for (const t of targets) {
      const at = positionOfTarget(t);
      if (!at) continue;
      const up = t.kind === 'object' ? GUIDE_OBJECT_Y_M : GUIDE_GROUND_Y_M;
      out.push({ ...toScreen(cam, at, up), label: t.label ?? null });
    }
    const key = out.map((p) => `${Math.round(p.x)},${Math.round(p.y)},${p.onScreen}`).join(';');
    if (key === guideSent) return;
    guideSent = key || 'none';
    setGuideScreen(out);
  };

  // The mark over the selected object (bridge/selectionMark.ts, GDD 7.3.11): where it is on
  // screen, each frame, sent only when moved. Nothing selected: nothing is computed.
  let markSent = '';
  const projectSelection = (cam: THREE.Camera) => {
    const id = getSelectedId();
    const at = id === null ? null : positionOfObject(id);
    if (!at) {
      if (markSent !== '') {
        markSent = '';
        setSelectionScreen(null);
      }
      return;
    }
    const p = toScreen(cam, at, GUIDE_OBJECT_Y_M);
    const key = `${id}:${Math.round(p.x)},${Math.round(p.y)},${p.onScreen}`;
    if (key === markSent) return;
    markSent = key;
    setSelectionScreen(p);
  };

  // A new world (GDD 7.2.4): a new game starts at its map's start view by
  // the coast, a loaded game at the player's terminal (startView.ts). The
  // design view, when on, moves there too.
  const stopStartView = onFullState((full) => {
    const view = startView(full.map, full.structures, full.yardBlocks);
    controls.setView(view.target, view.distanceM);
    if (designOn) design.enter(view.target, view.distanceM * VIEW_HEIGHT_PER_DISTANCE);
  });

  // Match the canvas to the container size.
  const resize = () => {
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (w === 0 || h === 0) return;
    renderer.setSize(w, h);
    const rect = container.getBoundingClientRect();
    canvasLeft = rect.left;
    canvasTop = rect.top;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    // The design camera reads the canvas size itself, every frame.
  };
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  resize();

  let last = performance.now();
  let frameId = 0;
  // Layers add meshes as the game goes on (new ships, cranes, stacks):
  // mark them for shadows every so many frames while shadows are on.
  const SHADOW_MARK_EVERY = 30;
  let shadowMarkIn = 0;
  const shadowAt = new THREE.Vector3();
  const markLayers = () => {
    for (const layer of [containers, movers, ships, structures]) {
      markShadows(layer.object, true, true);
    }
  };
  const frame = (now: number) => {
    const dt = Math.min((now - last) / 1000, 0.1); // cap after a tab switch
    last = now;
    if (designOn) {
      design.update(dt);
      pathMarks.update(design.getMetersPerPixel());
      example.update(design.getMetersPerPixel(), now);
    } else {
      controls.update(dt);
      weather.update(dt, camera);
    }
    clock.update(now); // before the layers: they draw at its times
    movers.update(designOn ? design.camera : camera, designOn);
    ships.update(designOn ? design.camera : camera, designOn);
    containers.update(designOn ? design.camera : camera, designOn);
    structures.update(designOn ? undefined : camera, designOn);
    const view = controls.getView();
    const wasOn = sunShadow.isOn();
    sunShadow.update(shadowAt.set(view.target.x, 0, view.target.z), view.distance, designOn);
    containers.setShadows(sunShadow.isOn());
    if (sunShadow.isOn() && (!wasOn || --shadowMarkIn <= 0)) {
      markLayers();
      shadowMarkIn = SHADOW_MARK_EVERY;
    }
    renderer.render(scene, designOn ? design.camera : camera);
    projectGuide(designOn ? design.camera : camera);
    projectSelection(designOn ? design.camera : camera);
    fps?.frame(now);
    frameId = requestAnimationFrame(frame);
  };
  frameId = requestAnimationFrame(frame);

  return {
    dispose() {
      cancelAnimationFrame(frameId);
      stopFullState();
      provideModelViewer(null);
      viewer.dispose();
      stopSnapshot();
      stopSelection();
      stopFocus();
      stopLook();
      stopPlan();
      stopDesignMode();
      stopStartView();
      observer.disconnect();
      design.dispose();
      controls.dispose();
      structures.dispose();
      containers.dispose();
      preview.dispose();
      pathMarks.dispose();
      example.dispose();
      ships.dispose();
      weather.dispose();
      terrain.dispose();
      fps?.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
