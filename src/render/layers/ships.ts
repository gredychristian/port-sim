// Render layer: ships.
//
// A class with a model spec in ships.json (the feeder) is drawn with
// models/feederShip.ts: the hull, the holds, the deckhouse, and a hatch
// cover per 40 ft bay as a moving part. The covers follow the sim's hatch
// states (ShipView.hatches): closed on their coaming, lifted (hanging
// under the spreader of the HMC that carries it, Task 35; over its bay if
// that crane is not drawn), or on the quay where the sim put it down, on
// top of the covers under it in its stack (HatchView.level). Each ship
// picks LOD0 or LOD1 by its distance to the camera (render/lod.ts); in
// the design view always LOD1.
//
// A class without a model spec (the carrier) is a plain stand-in at the
// real size of its class: a hull with a pointed bow, a cargo block, and a
// white deckhouse. When it brings units with a model (HMC, RTG: GDD
// 3.5.4.2) they stand whole on its deck instead of the cargo block
// (models/deckCargo.ts), one InstancedMesh per LOD, lined up from the
// stern; the bow one goes ashore first, so the row shrinks from the bow.
//
// The model's keel is y = 0, so the ship's group is lowered by the draft:
// the waterline lies on the sea surface (y = 0). The model is built along
// +x (bow) and turned by the ship's heading, like the vehicles.
//
// Like the movers layer, it keeps the last few snapshot frames with their
// gameTime (render/frameHistory.ts) and draws each ship between the two
// frames around the drawing clock's moverTime (render/renderClock.ts), so
// it sails smoothly at any speed. There are few ships (<= 20),
// so each is its own small group of meshes. The containers on board are
// drawn by the containers layer, inside the ship's group (cargoHost).
import * as THREE from 'three';
import { CONTAINER_HEIGHT_M } from '../../shared/geometry';
import type { ShipView } from '../../shared/protocol';
import type { EquipmentItem, ShipClass, ShippingLine } from '../../shared/types';
import { FrameHistory } from '../frameHistory';
import { chooseLod, distanceToBox, type Lod } from '../lod';
import { modelMaterial, type ModelLods } from '../models/build';
import { buildDeckModel, deckSlots, type DeckModel } from '../models/deckCargo';
import { buildFeederShipModel, buildWaterplane, hasShipModel } from '../models/feederShip';
import { MARK, SHIP } from '../palette';
import type { DrawTimes } from '../renderClock';
import { WATER_CUT_ORDER, waterCutMaterial } from '../waterCut';
import { QUAY_TOP_Y } from '../../shared/levels';

const HIGHLIGHT_COLOR = MARK.highlight; // selected ship
/** Stand-in hull height above the water, as a part of the draft. */
const FREEBOARD_PER_DRAFT = 0.6;
const BOW_PER_LENGTH = 0.15; // the pointed part of the stand-in hull
const HOUSE_PER_LENGTH = 0.08;
const HOUSE_HEIGHT_M = 16;
const CARGO_PER_LENGTH = 0.62;
const CARGO_HEIGHT_M = 8;

/** The deck of a stand-in, where its cargo stands: from the deckhouse to the bow, at y. */
export function standInDeck(c: ShipClass): { from: number; to: number; y: number } {
  const l = c.lengthM;
  return {
    from: -l / 2 + l * HOUSE_PER_LENGTH * 2 + 2,
    to: l / 2 - l * BOW_PER_LENGTH,
    y: c.draftM * FREEBOARD_PER_DRAFT,
  };
}

/** A plain stand-in, its waterline at y = 0. */
interface StandIn {
  kind: 'standIn';
  hull: THREE.BufferGeometry;
  house: THREE.BufferGeometry;
  cargo: THREE.BufferGeometry;
}

/** The detailed model, its keel at y = 0. */
interface Detailed {
  kind: 'detailed';
  cls: ShipClass;
  lods: ModelLods;
  covers: THREE.Object3D[]; // the hatch cover parts, from the bow
  waterplane: THREE.BufferGeometry; // keeps the sea out of the hull (render/waterCut.ts)
}

type ShipModel = StandIn | Detailed;

interface DrawnShip {
  group: THREE.Group;
  model: ShipModel;
  hulls: THREE.Mesh[]; // the meshes that take the highlight
  lods: [THREE.Mesh, THREE.Mesh] | null;
  covers: THREE.Object3D[];
  lod: Lod;
  hatchKey: string; // the hatch states drawn now
  cargoBox: THREE.Mesh | null; // the stand-in's cargo block
  deck: DeckCargo | null; // the units on the stand-in's deck
}

/** The units drawn on a carrier's deck. */
interface DeckCargo {
  equipmentId: string;
  meshes: [THREE.InstancedMesh, THREE.InstancedMesh]; // LOD0, LOD1, one instance per slot
  key: string; // the total and count drawn now
}

/** What the containers layer needs to draw the containers on board. */
export interface ShipCargoHost {
  /** The ship's group (model space: keel at y = 0, bow +x), or null when it is not drawn. */
  frameOf(shipId: number): THREE.Object3D | null;
  /** The ship's class, if it has a detailed model (containers are drawn only then). */
  classOf(shipId: number): ShipClass | null;
  /** True when the cover of 40 ft bay p is off its hold (the hold's containers show). */
  holdOpen(shipId: number, p: number): boolean;
  /** A text that changes whenever a cover of the ship moves between closed and open. */
  hatchKey(shipId: number): string;
  lodOf(shipId: number): Lod;
}

export interface ShipLayer {
  object: THREE.Object3D;
  /**
   * The ship classes, lines, and equipment (for the units a carrier brings) of
   * the world, once at start and after load. Clears all ships.
   */
  setWorld(classes: ShipClass[], lines: ShippingLine[], equipment?: EquipmentItem[]): void;
  /** A new snapshot arrived (or the full state): its ships and its gameTime. */
  push(ships: ShipView[], gameTime: number): void;
  /** Once per frame, after the drawing clock's update. */
  update(camera: THREE.Camera, designView: boolean): void;
  /** The nearest ship hit by the ray, and how far. */
  pick(raycaster: THREE.Raycaster): { id: number; distance: number } | null;
  setHighlight(id: number | null): void;
  cargoHost: ShipCargoHost;
  dispose(): void;
}

/** Shortest turn from a to b, so 359 degrees -> 1 degree goes +2, not -358. */
function lerpAngle(a: number, b: number, t: number): number {
  let d = (b - a) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d < -Math.PI) d += 2 * Math.PI;
  return a + d * t;
}

/** Geometry of a stand-in, built along +x with the waterline at y = 0. */
function buildStandIn(c: ShipClass): StandIn {
  const l = c.lengthM;
  const b = c.beamM;
  const freeboard = c.draftM * FREEBOARD_PER_DRAFT;

  // Hull outline seen from above, extruded upward from the keel.
  const outline = new THREE.Shape();
  outline.moveTo(-l / 2, -b / 2);
  outline.lineTo(l / 2 - l * BOW_PER_LENGTH, -b / 2);
  outline.lineTo(l / 2, 0);
  outline.lineTo(l / 2 - l * BOW_PER_LENGTH, b / 2);
  outline.lineTo(-l / 2, b / 2);
  outline.closePath();
  const hull = new THREE.ExtrudeGeometry(outline, {
    depth: c.draftM + freeboard,
    bevelEnabled: false,
  });
  // The shape lies in XY and is extruded along +z; turn it so it stands up along +y.
  hull.rotateX(-Math.PI / 2);
  hull.translate(0, -c.draftM, 0);

  const houseLength = l * HOUSE_PER_LENGTH;
  const house = new THREE.BoxGeometry(houseLength, HOUSE_HEIGHT_M, b * 0.9);
  house.translate(-l / 2 + houseLength * 1.2, freeboard + HOUSE_HEIGHT_M / 2, 0);

  const cargoLength = l * CARGO_PER_LENGTH;
  const cargo = new THREE.BoxGeometry(cargoLength, CARGO_HEIGHT_M, b * 0.86);
  // Between the deckhouse and the bow.
  cargo.translate(
    -l / 2 + houseLength * 2 + cargoLength / 2 + 2,
    freeboard + CARGO_HEIGHT_M / 2,
    0,
  );
  return { kind: 'standIn', hull, house, cargo };
}

function buildModel(c: ShipClass): ShipModel {
  if (!hasShipModel(c)) return buildStandIn(c);
  const lods = buildFeederShipModel(c);
  const covers = Array.from({ length: c.stowage.bays40 }, (_, p) => lods.parts![`hatch${p}`]!);
  return { kind: 'detailed', cls: c, lods, covers, waterplane: buildWaterplane(c) };
}

/** "c" closed, "o" off its hold (lifted or on the quay), one letter per cover. */
function hatchKeyOf(s: ShipView): string {
  return s.hatches.map((h) => (h.state === 'closed' ? 'c' : 'o')).join('');
}

/** Says where a crane's spreader is this frame (bottom middle, turned to its yaw): movers.spreaderMatrix. */
export type SpreaderMatrix = (craneId: number, out: THREE.Matrix4) => boolean;

/**
 * times: the game times to draw at (the shared drawing clock,
 * render/renderClock.ts). Without one, the newest pose of every ship.
 */
export function createShipLayer(
  spreaderOf: SpreaderMatrix = () => false,
  times: DrawTimes = { craneTime: Infinity, moverTime: Infinity },
): ShipLayer {
  const group = new THREE.Group();
  group.name = 'ships';

  const hullMat = new THREE.MeshLambertMaterial({ color: SHIP.hull });
  const highlightMat = new THREE.MeshLambertMaterial({ color: HIGHLIGHT_COLOR });
  const houseMat = new THREE.MeshLambertMaterial({ color: SHIP.house });
  const cargoMats = new Map<string, THREE.MeshLambertMaterial>(); // by line id
  const fallbackCargoMat = new THREE.MeshLambertMaterial({ color: SHIP.cargo });
  const modelMat = modelMaterial();
  const waterCutMat = waterCutMaterial();
  const modelHighlightMat = new THREE.MeshLambertMaterial({
    color: HIGHLIGHT_COLOR,
    vertexColors: true,
  });

  let classes = new Map<string, ShipClass>();
  const models = new Map<string, ShipModel>(); // by class id
  let equipmentItems = new Map<string, EquipmentItem>();
  const deckModels = new Map<string, DeckModel | null>(); // by equipment id
  const drawn = new Map<number, DrawnShip>(); // by ship id
  let highlightId: number | null = null;

  const history = new FrameHistory<Map<number, ShipView>>();
  let cur: ShipView[] = [];
  const views = new Map<number, ShipView>(); // the latest view of each ship
  let pickId = 0;
  const pickShip = (f: Map<number, ShipView>) => f.get(pickId);

  const modelOf = (classId: string): ShipModel | null => {
    let m = models.get(classId);
    if (!m) {
      const c = classes.get(classId);
      if (!c) return null;
      m = buildModel(c);
      models.set(classId, m);
    }
    return m;
  };

  const deckModelOf = (equipmentId: string): DeckModel | null => {
    if (!deckModels.has(equipmentId)) {
      const item = equipmentItems.get(equipmentId);
      deckModels.set(equipmentId, item ? buildDeckModel(item) : null);
    }
    return deckModels.get(equipmentId) ?? null;
  };

  function setLod(d: DrawnShip, lod: Lod): void {
    d.lod = lod;
    if (d.deck) {
      d.deck.meshes[0].visible = lod === 0;
      d.deck.meshes[1].visible = lod === 1;
    }
    if (d.lods) {
      d.lods[0].visible = lod === 0;
      d.lods[1].visible = lod === 1;
    }
    for (const c of d.covers) {
      for (const child of c.children) child.visible = child.name === `lod${lod}`;
    }
  }

  const add = (s: ShipView): DrawnShip | null => {
    const m = modelOf(s.classId);
    if (!m) return null;
    const g = new THREE.Group();
    g.userData.shipId = s.id;
    const selected = s.id === highlightId;
    let d: DrawnShip;
    if (m.kind === 'standIn') {
      const hull = new THREE.Mesh(m.hull, selected ? highlightMat : hullMat);
      const house = new THREE.Mesh(m.house, houseMat);
      const cargo = new THREE.Mesh(m.cargo, cargoMats.get(s.lineId) ?? fallbackCargoMat);
      g.add(hull, house, cargo);
      d = {
        group: g,
        model: m,
        hulls: [hull],
        lods: null,
        covers: [],
        lod: 1,
        hatchKey: '',
        cargoBox: cargo,
        deck: null,
      };
    } else {
      const near = new THREE.Mesh(m.lods.lod0, selected ? modelHighlightMat : modelMat);
      const far = new THREE.Mesh(m.lods.lod1, selected ? modelHighlightMat : modelMat);
      near.visible = false;
      const cut = new THREE.Mesh(m.waterplane, waterCutMat);
      cut.renderOrder = WATER_CUT_ORDER;
      cut.raycast = () => {}; // not a part of the ship to click
      g.add(near, far, cut);
      const covers = m.covers.map((part) => {
        const copy = part.clone(); // shares the geometry and the material
        copy.userData.shipId = s.id;
        g.add(copy);
        return copy;
      });
      d = {
        group: g,
        model: m,
        hulls: [near, far],
        lods: [near, far],
        covers,
        lod: 1,
        hatchKey: '',
        cargoBox: null,
        deck: null,
      };
    }
    group.add(g);
    drawn.set(s.id, d);
    setLod(d, 1);
    return d;
  };

  const dropDeck = (d: DrawnShip) => {
    if (!d.deck) return;
    for (const mesh of d.deck.meshes) {
      d.group.remove(mesh);
      mesh.dispose(); // the instance buffers; the geometry is the shared deck model
    }
    d.deck = null;
  };

  const deckMatrix = new THREE.Matrix4();

  /** The units still on a stand-in's deck: the real models in their slots, or the cargo block. */
  const placeDeck = (d: DrawnShip, s: ShipView, cls: ShipClass) => {
    if (!d.cargoBox) return;
    const cargo = s.cargo;
    const model = cargo ? deckModelOf(cargo.equipmentId) : null;
    d.cargoBox.visible = model === null;
    if (!cargo || !model) {
      dropDeck(d);
      return;
    }
    const key = `${cargo.total}:${cargo.count}`;
    if (d.deck?.equipmentId === cargo.equipmentId && d.deck.key === key) return;
    const total = Math.max(1, cargo.total);
    const fits =
      d.deck?.equipmentId === cargo.equipmentId && d.deck.meshes[0].instanceMatrix.count >= total;
    if (!d.deck || !fits) {
      dropDeck(d);
      const mesh = (g: THREE.BufferGeometry) => {
        const m = new THREE.InstancedMesh(g, modelMat, total);
        m.userData.shipId = s.id;
        d.group.add(m);
        return m;
      };
      d.deck = {
        equipmentId: cargo.equipmentId,
        meshes: [mesh(model.lod0), mesh(model.lod1)],
        key: '',
      };
      setLod(d, d.lod);
    }
    const deck = standInDeck(cls);
    const slots = deckSlots(deck.from, deck.to, total, model);
    const left = Math.min(cargo.count, total);
    for (const mesh of d.deck.meshes) {
      for (let i = 0; i < left; i++) {
        mesh.setMatrixAt(i, deckMatrix.makeTranslation(slots[i]!, deck.y, 0));
      }
      mesh.count = left;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
    d.deck.key = key;
  };

  const removeShip = (id: number, d: DrawnShip) => {
    dropDeck(d);
    for (const c of d.covers) c.parent?.remove(c);
    group.remove(d.group);
    drawn.delete(id);
  };

  const spreader = new THREE.Matrix4();
  const spreaderPos = new THREE.Vector3();
  const spreaderRot = new THREE.Quaternion();
  const spreaderScale = new THREE.Vector3();

  /** Puts the covers where the sim says: on the hold, on a crane's spreader, or on the quay. */
  const placeCovers = (d: DrawnShip, s: ShipView) => {
    if (d.model.kind !== 'detailed') return;
    const cls = d.model.cls;
    const thick = cls.model?.hatchCoverM ?? 0; // the cover model's thickness
    d.covers.forEach((cover, p) => {
      const h = s.hatches[p];
      const closedAt = (d.model as Detailed).covers[p]!.position;
      if (h?.state === 'onQuay' && h.pos) {
        if (cover.parent !== group) group.add(cover);
        cover.position.set(h.pos.x, QUAY_TOP_Y + h.level * thick, h.pos.z);
        cover.rotation.set(0, h.heading ?? 0, 0);
        return;
      }
      if (h?.state === 'lifted' && h.craneId !== null && spreaderOf(h.craneId, spreader)) {
        // Under the spreader: the cover's top at its bottom.
        spreader.decompose(spreaderPos, spreaderRot, spreaderScale);
        if (cover.parent !== group) group.add(cover);
        cover.position.set(spreaderPos.x, spreaderPos.y - thick, spreaderPos.z);
        cover.quaternion.copy(spreaderRot);
        return;
      }
      if (cover.parent !== d.group) d.group.add(cover);
      cover.rotation.set(0, 0, 0);
      cover.position.copy(closedAt);
      if (h?.state === 'lifted') cover.position.y += cls.stowage.deck.tiers * CONTAINER_HEIGHT_M;
    });
    d.hatchKey = hatchKeyOf(s);
  };

  const clearShips = () => {
    for (const [id, d] of [...drawn]) removeShip(id, d);
    history.clear();
    cur = [];
    views.clear();
  };

  const freeModels = () => {
    for (const m of models.values()) {
      if (m.kind === 'standIn') {
        m.hull.dispose();
        m.house.dispose();
        m.cargo.dispose();
      } else {
        m.lods.lod0.dispose();
        m.lods.lod1.dispose();
        m.waterplane.dispose();
        const first = m.covers[0];
        first?.traverse((o) => {
          if (o instanceof THREE.Mesh) {
            o.geometry.dispose();
            (o.material as THREE.Material).dispose();
          }
        });
      }
    }
    models.clear();
    for (const m of deckModels.values()) {
      m?.lod0.dispose();
      m?.lod1.dispose();
    }
    deckModels.clear();
  };

  const camPos = new THREE.Vector3();

  return {
    object: group,

    setWorld(shipClasses, lines, equipment = []) {
      clearShips();
      freeModels();
      classes = new Map(shipClasses.map((c) => [c.id, c]));
      equipmentItems = new Map(equipment.map((i) => [i.id, i]));
      for (const mat of cargoMats.values()) mat.dispose();
      cargoMats.clear();
      for (const line of lines) {
        cargoMats.set(line.id, new THREE.MeshLambertMaterial({ color: line.color }));
      }
    },

    push(ships, gameTime) {
      cur = ships;
      views.clear();
      for (const s of ships) views.set(s.id, s);
      history.push(gameTime, new Map(views));
      for (const [id, d] of drawn) if (!views.has(id)) removeShip(id, d);
    },

    update(camera, designView) {
      camera.getWorldPosition(camPos);
      for (const s of cur) {
        const d = drawn.get(s.id) ?? add(s);
        if (!d) continue;
        // Between the two frames around the mover time, by game time.
        pickId = s.id;
        const p = history.around(times.moverTime, pickShip);
        const a = p?.a ?? s;
        const b = p?.b ?? s;
        const t = p?.f ?? 0;
        const x = a.pos.x + (b.pos.x - a.pos.x) * t;
        const z = a.pos.z + (b.pos.z - a.pos.z) * t;
        const heading = lerpAngle(a.heading, b.heading, t);
        const detailed = d.model.kind === 'detailed';
        const cls = classes.get(s.classId);
        d.group.position.set(x, detailed && cls ? -cls.draftM : 0, z);
        d.group.rotation.y = heading;
        placeCovers(d, s);
        if (cls) placeDeck(d, s, cls);
        if (cls) {
          const r = cls.lengthM / 2;
          const box = {
            minX: x - r,
            maxX: x + r,
            minY: -cls.draftM,
            maxY: cls.draftM * 3,
            minZ: z - r,
            maxZ: z + r,
          };
          const lod = designView
            ? 1
            : chooseLod(distanceToBox(camPos.x, camPos.y, camPos.z, box), d.lod);
          if (lod !== d.lod) setLod(d, lod);
        }
      }
    },

    pick(raycaster) {
      const hits = raycaster.intersectObjects(group.children, true);
      for (const hit of hits) {
        let o: THREE.Object3D | null = hit.object;
        while (o && o.userData.shipId === undefined) o = o.parent;
        if (o) return { id: o.userData.shipId as number, distance: hit.distance };
      }
      return null;
    },

    setHighlight(id) {
      highlightId = id;
      for (const [shipId, d] of drawn) {
        const on = shipId === id;
        for (const mesh of d.hulls) {
          mesh.material =
            d.model.kind === 'detailed'
              ? on
                ? modelHighlightMat
                : modelMat
              : on
                ? highlightMat
                : hullMat;
        }
      }
    },

    cargoHost: {
      frameOf: (id) => drawn.get(id)?.group ?? null,
      classOf: (id) => {
        const d = drawn.get(id);
        return d?.model.kind === 'detailed' ? d.model.cls : null;
      },
      holdOpen: (id, p) => {
        const h = views.get(id)?.hatches[p];
        return h !== undefined && h.state !== 'closed';
      },
      hatchKey: (id) => {
        const s = views.get(id);
        return s ? hatchKeyOf(s) : '';
      },
      lodOf: (id) => drawn.get(id)?.lod ?? 1,
    },

    dispose() {
      clearShips();
      freeModels();
      hullMat.dispose();
      highlightMat.dispose();
      houseMat.dispose();
      fallbackCargoMat.dispose();
      modelMat.dispose();
      waterCutMat.dispose();
      modelHighlightMat.dispose();
      for (const mat of cargoMats.values()) mat.dispose();
    },
  };
}
