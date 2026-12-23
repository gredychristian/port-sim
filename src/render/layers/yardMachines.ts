// Render layer part: the detailed yard machines (Task 37), RTGs
// (models/rtg.ts) and reach stackers (models/reachStacker.ts), drawn by
// the movers layer (layers/movers.ts) in place of their stand-in boxes.
//
// One copy per machine (there are few), posed from Snapshot.yardMachines:
// the sim sends each machine's whole spreader motion (sim/yardWork.ts,
// shared/yardMachines.ts). The spreader is drawn at the drawing clock's
// craneTime (render/renderClock.ts), softly between the keys
// (shared/easing.ts), stopped at a latch the sim has not done yet, so a
// container never leaves the truck or the stack, or lands, before the
// snapshot that moves it. The machine's body follows the moverTime, like
// the vehicles, so it does not jump between driving and working: while
// the motion runs (by that time) it stands where the motion says (an RTG
// drives its gantry, a reach stacker drives and turns); before and after
// it, where the movers put it, its spreader held where it was relative to
// it. An RTG's model is built as wide as its block needs
// (YardMachineView.spanM), one per span.
//
// add() returns where the spreader is this frame: the movers layer hangs
// the carried container under it (carryMatrix).
import * as THREE from 'three';
import { MoverKind, type YardMachineView } from '../../shared/protocol';
import type { EquipmentItem, YardKey } from '../../shared/types';
import { easeSegment } from '../../shared/easing';
import { bodyAt, spreaderAt, yardPoseAt } from '../../shared/yardMachines';
import { chooseLod, distanceToBox, type Lod } from '../lod';
import { modelMaterial, type ModelLods } from '../models/build';
import {
  buildReachStackerModel,
  hasReachStackerModel,
  poseReachStacker,
  type ReachStackerItem,
} from '../models/reachStacker';
import { buildRtgModel, hasRtgModel, poseRtg, type RtgItem, type RtgLayout } from '../models/rtg';
import type { DrawTimes } from '../renderClock';
import { SurfaceIndex } from '../surface';

/** Where a machine's spreader is this frame (its bottom middle, world), and its yaw. */
export interface YardHook {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface YardMachineDrawer {
  /** The equipment catalog (full state): the items with an RTG or reach stacker model. */
  setModels(items: EquipmentItem[]): void;
  /** True when machines of this mover kind are drawn here. */
  has(kind: number): boolean;
  /** The machines of the latest snapshot. */
  setViews(views: YardMachineView[]): void;
  begin(camPos: THREE.Vector3 | null, designView: boolean): void;
  /**
   * Draws machine id (the movers put it at x, z, heading): its spreader at
   * times.craneTime, its body at times.moverTime; a latch after snapTime
   * (the snapshot's game time) holds both. Returns its spreader, or null
   * when it is not drawn here.
   */
  add(
    id: number,
    kind: number,
    x: number,
    z: number,
    heading: number,
    times: DrawTimes,
    snapTime: number,
  ): YardHook | null;
  end(): void;
  pick(raycaster: THREE.Raycaster): { id: number; distance: number } | null;
}

/** A machine drawn this frame. */
interface Drawn {
  root: THREE.Group;
  parts: Record<string, THREE.Object3D | undefined>;
  lodObjects: THREE.Object3D[]; // named lod0 / lod1, for the switch
  lod: Lod;
  seen: number; // the frame it was last drawn in
  model: string; // which model it is a copy of (the RTG's per span)
}

export function createYardMachineDrawer(
  group: THREE.Object3D,
  surface: SurfaceIndex = new SurfaceIndex(),
): YardMachineDrawer {
  const material = modelMaterial();
  let rtgItems = new Map<string, RtgItem>();
  let rsItems = new Map<string, { item: ReachStackerItem; lods: ModelLods }>();
  const rtgModels = new Map<string, { lods: ModelLods; layout: RtgLayout }>();
  const drawn = new Map<number, Drawn>();
  let views = new Map<number, YardMachineView>();
  let frameNo = 0;
  let camPos: THREE.Vector3 | null = null;
  let designView = false;

  const drop = (id: number) => {
    const d = drawn.get(id);
    if (d) group.remove(d.root);
    drawn.delete(id);
  };

  const setLod = (d: Drawn, lod: Lod) => {
    d.lod = lod;
    for (const o of d.lodObjects) o.visible = o.name === `lod${lod}`;
  };

  const copy = (id: number, model: string, lods: ModelLods): Drawn => {
    const root = new THREE.Group();
    root.userData.unitId = id;
    const near = new THREE.Mesh(lods.lod0, material);
    near.name = 'lod0';
    const far = new THREE.Mesh(lods.lod1, material);
    far.name = 'lod1';
    root.add(near, far);
    const parts: Record<string, THREE.Object3D | undefined> = {};
    for (const p of Object.values(lods.parts ?? {})) if (p.parent === null) root.add(p.clone());
    for (const name of Object.keys(lods.parts ?? {})) parts[name] = root.getObjectByName(name);
    const lodObjects: THREE.Object3D[] = [];
    root.traverse((o) => {
      if (o.name === 'lod0' || o.name === 'lod1') lodObjects.push(o);
    });
    const d: Drawn = { root, parts, lodObjects, lod: 1, seen: 0, model };
    setLod(d, 1);
    group.add(root);
    drawn.set(id, d);
    return d;
  };

  /** The RTG model for an item and a span (built once per span). */
  const rtgModel = (item: RtgItem, spanM: number) => {
    const key = `${item.id}:${spanM.toFixed(2)}`;
    let m = rtgModels.get(key);
    if (!m) {
      const built = buildRtgModel(item, spanM);
      m = { lods: built, layout: built.layout };
      rtgModels.set(key, m);
    }
    return { key, ...m };
  };

  /**
   * The spreader's pose (in the machine's frame, at the crane time) and
   * where the machine stands and faces (at the mover time). The key's
   * heading is the body's; its yaw is the spreader's on the ground.
   */
  const poseOf = (
    view: YardMachineView,
    x: number,
    z: number,
    heading: number,
    times: DrawTimes,
    snapTime: number,
  ): { key: YardKey; body: { x: number; z: number } } => {
    const m = view.motion;
    // Not past a latch the snapshot has not shown yet: the container has not changed hands.
    const hold = (t: number) =>
      m.latchAt !== null && m.latchAt >= snapTime ? Math.min(t, m.latchAt) : t;
    const at = hold(times.craneTime);
    const bodyT = hold(times.moverTime);
    const first = m.keys[0]!;
    const last = m.keys[m.keys.length - 1]!;
    const held = m.latchAt !== null;
    // The body: on the motion while it runs by the mover time, else where the movers put it.
    let body = { x, z };
    let bodyHeading = heading;
    if (bodyT >= first.t && (bodyT <= last.t || held)) {
      const k = yardPoseAt(m, bodyT, easeSegment);
      body = bodyAt(m, k);
      bodyHeading = k.heading;
    }
    // The spreader, relative to the machine; after the motion it stays put
    // relative to the machine, which may drive and turn.
    const k = at <= last.t || held ? yardPoseAt(m, at, easeSegment) : last;
    const key: YardKey = { ...k, heading: bodyHeading, yaw: bodyHeading + (k.yaw - k.heading) };
    return { key, body };
  };

  return {
    setModels(items) {
      for (const id of [...drawn.keys()]) drop(id);
      rtgModels.clear();
      rtgItems = new Map(items.filter(hasRtgModel).map((i) => [i.id, i]));
      rsItems = new Map(
        items
          .filter(hasReachStackerModel)
          .map((i) => [i.id, { item: i, lods: buildReachStackerModel(i) }]),
      );
    },

    has(kind) {
      if (kind === MoverKind.rtg) return rtgItems.size > 0;
      if (kind === MoverKind.reachStacker) return rsItems.size > 0;
      return false;
    },

    setViews(list) {
      views = new Map(list.map((v) => [v.id, v]));
    },

    begin(cam, design) {
      frameNo++;
      camPos = cam;
      designView = design;
    },

    add(id, kind, x, z, heading, times, snapTime) {
      const view = views.get(id);
      if (!view) return null;
      const { key, body } = poseOf(view, x, z, heading, times, snapTime);
      const m = view.motion;
      const groundY = surface.topAt(body.x, body.z); // the yard slab, a road, or the land
      let d: Drawn;
      let hook: YardHook;
      let reachM: number; // for the LOD box
      let heightM: number;
      if (kind === MoverKind.rtg) {
        const item = rtgItems.get(view.equipmentId) ?? [...rtgItems.values()][0];
        if (!item) return null;
        const model = rtgModel(item, view.spanM ?? item.footprint.widthM);
        const old = drawn.get(id);
        if (old && old.model !== model.key) drop(id);
        d = drawn.get(id) ?? copy(id, model.key, model.lods);
        // The sim's left is the model's -z.
        poseRtg(d.parts, item, model.layout, {
          trolleyZ: -key.z,
          hookY: key.y - groundY,
          yaw: key.yaw - key.heading,
          size: m.spreader,
        });
        const at = spreaderAt(body, { heading: key.heading, x: 0, z: key.z });
        hook = { x: at.x, y: key.y, z: at.z, yaw: key.yaw };
        reachM = Math.max(model.layout.lengthM, model.layout.spanM) / 2 + 1;
        heightM = model.layout.heightM;
      } else if (kind === MoverKind.reachStacker) {
        const rs = rsItems.get(view.equipmentId) ?? [...rsItems.values()][0];
        if (!rs) return null;
        d = drawn.get(id) ?? copy(id, rs.item.id, rs.lods);
        const pose = {
          reach: key.x,
          hookY: key.y - groundY,
          yaw: key.yaw - key.heading,
          size: m.spreader,
        };
        const b = poseReachStacker(d.parts, rs.item, pose);
        // The spreader hangs under the boom tip (the same spot, unless the boom is all in).
        const s = rs.item.reachStackerModel;
        const at = spreaderAt(body, { heading: key.heading, x: b.tipX, z: 0 });
        const y = b.tipY - s.head.dropM - s.spreader.heightM + groundY;
        hook = { x: at.x, y, z: at.z, yaw: key.yaw };
        reachM = Math.max(s.chassis.rearM, b.tipX + 7);
        heightM = Math.max(b.tipY + 1, 5);
      } else {
        return null;
      }
      d.seen = frameNo;
      d.root.position.set(body.x, groundY, body.z);
      d.root.rotation.y = key.heading;
      const lod: Lod = designView
        ? 1
        : camPos
          ? chooseLod(
              distanceToBox(camPos.x, camPos.y, camPos.z, {
                minX: body.x - reachM,
                maxX: body.x + reachM,
                minY: 0,
                maxY: heightM,
                minZ: body.z - reachM,
                maxZ: body.z + reachM,
              }),
              d.lod,
            )
          : d.lod;
      if (lod !== d.lod) setLod(d, lod);
      return hook;
    },

    end() {
      for (const [id, d] of drawn) if (d.seen !== frameNo) drop(id);
    },

    pick(raycaster) {
      let best: { id: number; distance: number } | null = null;
      for (const [id, d] of drawn) {
        const [hit] = raycaster.intersectObject(d.root, true);
        if (hit && (!best || hit.distance < best.distance)) best = { id, distance: hit.distance };
      }
      return best;
    },
  };
}
