// Render layer: ships (placeholder model until models/feeder.glb exists).
//
// Each ship is a low-poly stand-in at the real size of its class
// (ships.json, sent in FullState.shipClasses): a hull with a pointed bow,
// a block of containers on deck in the color of its shipping line, and a
// white deckhouse at the stern. The hull goes down to the ship's draft,
// below the sea surface (y = 0). The model is built along +x (bow) and
// turned by the ship's heading, like the vehicles.
//
// Like the movers layer, it keeps the last two snapshots and draws each
// ship between them, so it sails smoothly. There are few ships (<= 20),
// so each is its own small group of meshes.
import * as THREE from 'three';
import type { ShipView } from '../../shared/protocol';
import type { ShipClass, ShippingLine } from '../../shared/types';
import { MARK, SHIP } from '../palette';

const HULL_COLOR = SHIP.hull;
const HIGHLIGHT_COLOR = MARK.highlight; // selected ship
const HOUSE_COLOR = SHIP.house;
const CARGO_COLOR = SHIP.cargo; // line color unknown
/** Hull height above the water, as a part of the draft. */
const FREEBOARD_PER_DRAFT = 0.6;
const BOW_PER_LENGTH = 0.15; // the pointed part of the hull
const HOUSE_PER_LENGTH = 0.08;
const HOUSE_HEIGHT_M = 16;
const CARGO_PER_LENGTH = 0.62;
const CARGO_HEIGHT_M = 8;

interface ShipModel {
  hull: THREE.BufferGeometry;
  house: THREE.BufferGeometry;
  cargo: THREE.BufferGeometry;
}

interface DrawnShip {
  group: THREE.Group;
  hull: THREE.Mesh;
}

export interface ShipLayer {
  object: THREE.Object3D;
  /** The ship classes and lines of the world (once at start and after load). Clears all ships. */
  setWorld(classes: ShipClass[], lines: ShippingLine[]): void;
  push(ships: ShipView[], timeMs: number): void; // a new snapshot arrived
  update(nowMs: number): void; // once per frame
  pick(raycaster: THREE.Raycaster): number | null;
  setHighlight(id: number | null): void;
  dispose(): void;
}

/** Shortest turn from a to b, so 359 degrees -> 1 degree goes +2, not -358. */
function lerpAngle(a: number, b: number, t: number): number {
  let d = (b - a) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d < -Math.PI) d += 2 * Math.PI;
  return a + d * t;
}

/** Geometry of one ship class, built along +x with the waterline at y = 0. */
function buildModel(c: ShipClass): ShipModel {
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
  return { hull, house, cargo };
}

export function createShipLayer(): ShipLayer {
  const group = new THREE.Group();
  group.name = 'ships';

  const hullMat = new THREE.MeshLambertMaterial({ color: HULL_COLOR });
  const highlightMat = new THREE.MeshLambertMaterial({ color: HIGHLIGHT_COLOR });
  const houseMat = new THREE.MeshLambertMaterial({ color: HOUSE_COLOR });
  const cargoMats = new Map<string, THREE.MeshLambertMaterial>(); // by line id
  const fallbackCargoMat = new THREE.MeshLambertMaterial({ color: CARGO_COLOR });

  let classes = new Map<string, ShipClass>();
  const models = new Map<string, ShipModel>(); // by class id
  const drawn = new Map<number, DrawnShip>(); // by ship id
  let highlightId: number | null = null;

  let prev = new Map<number, ShipView>();
  let prevTimeMs = 0;
  let cur: ShipView[] = [];
  let curTimeMs = 0;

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

  const add = (s: ShipView): DrawnShip | null => {
    const m = modelOf(s.classId);
    if (!m) return null;
    const g = new THREE.Group();
    g.userData.shipId = s.id;
    const hull = new THREE.Mesh(m.hull, s.id === highlightId ? highlightMat : hullMat);
    const house = new THREE.Mesh(m.house, houseMat);
    const cargo = new THREE.Mesh(m.cargo, cargoMats.get(s.lineId) ?? fallbackCargoMat);
    g.add(hull, house, cargo);
    group.add(g);
    const d = { group: g, hull };
    drawn.set(s.id, d);
    return d;
  };

  const clearShips = () => {
    for (const d of drawn.values()) group.remove(d.group);
    drawn.clear();
    prev = new Map();
    cur = [];
  };

  const freeModels = () => {
    for (const m of models.values()) {
      m.hull.dispose();
      m.house.dispose();
      m.cargo.dispose();
    }
    models.clear();
  };

  return {
    object: group,

    setWorld(shipClasses, lines) {
      clearShips();
      freeModels();
      classes = new Map(shipClasses.map((c) => [c.id, c]));
      for (const mat of cargoMats.values()) mat.dispose();
      cargoMats.clear();
      for (const line of lines) {
        cargoMats.set(line.id, new THREE.MeshLambertMaterial({ color: line.color }));
      }
    },

    push(ships, timeMs) {
      prev = new Map(cur.map((s) => [s.id, s]));
      prevTimeMs = curTimeMs;
      cur = ships;
      curTimeMs = timeMs;
      const alive = new Set(ships.map((s) => s.id));
      for (const [id, d] of drawn) {
        if (alive.has(id)) continue;
        group.remove(d.group);
        drawn.delete(id);
      }
    },

    update(nowMs) {
      // t goes 0 -> 1 over one snapshot interval after cur arrived.
      const interval = Math.max(1, curTimeMs - prevTimeMs);
      const t = Math.min(1, Math.max(0, (nowMs - curTimeMs) / interval));
      for (const s of cur) {
        const d = drawn.get(s.id) ?? add(s);
        if (!d) continue;
        const p = prev.get(s.id);
        const x = p ? p.pos.x + (s.pos.x - p.pos.x) * t : s.pos.x;
        const z = p ? p.pos.z + (s.pos.z - p.pos.z) * t : s.pos.z;
        const heading = p ? lerpAngle(p.heading, s.heading, t) : s.heading;
        d.group.position.set(x, 0, z);
        d.group.rotation.y = heading;
      }
    },

    pick(raycaster) {
      const hits = raycaster.intersectObjects(group.children, true);
      for (const hit of hits) {
        let o: THREE.Object3D | null = hit.object;
        while (o && o.userData.shipId === undefined) o = o.parent;
        if (o) return o.userData.shipId as number;
      }
      return null;
    },

    setHighlight(id) {
      highlightId = id;
      for (const [shipId, d] of drawn) d.hull.material = shipId === id ? highlightMat : hullMat;
    },

    dispose() {
      clearShips();
      freeModels();
      hullMat.dispose();
      highlightMat.dispose();
      houseMat.dispose();
      fallbackCargoMat.dispose();
      for (const mat of cargoMats.values()) mat.dispose();
    },
  };
}
