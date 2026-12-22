// Draws the detailed trucks (models/truck.ts) for the movers layer: the
// terminal's own trucks and the cargo owners' trucks, all of them with
// instancing. Per kind and LOD one InstancedMesh per piece (paint, fixed,
// chassis), filled again every frame; in LOD0 also one per wheel size.
// The paint takes an instance color: the terminal color, or a dull color
// picked by the truck's id for the cargo owners' trucks.
//
// The sim gives each truck one position and heading (the middle of the
// line from its rear to its front, both on the path it drives). The
// chassis is drawn there; the tractor turns about the kingpin by the
// articulation of the curve the truck is driving, and its front wheels
// steer with it. The curvature comes from how the heading changes over the
// distance driven, smoothed over a few meters, so the bend grows and eases
// with the turn whatever the game speed. The wheels roll by the distance
// driven. A truck that jumps (a load, a new truck) starts straight.
import * as THREE from 'three';
import { MoverKind } from '../../shared/protocol';
import type { TruckModelSpec } from '../../shared/types';
import { chooseLod, type Lod } from '../lod';
import { modelMaterial } from '../models/build';
import { buildTruckGeometry, type TruckGeometry } from '../models/truck';
import { TRUCK } from '../palette';
import { SurfaceIndex } from '../surface';

/** The curvature is averaged over about this much driving. */
const SMOOTH_M = 4;
/** Moving farther than this between two frames is a jump, not driving. */
const JUMP_M = 40;
/** Tighter than this (1 / m) is noise from a tiny step, not a turn. */
const MAX_CURVATURE = 0.5;

/** One truck model to draw, for a mover kind. */
export interface TruckModelInput {
  kind: number; // MoverKind.truck or MoverKind.externalTruck
  spec: TruckModelSpec;
  deckM: number;
}

/** What the layer keeps of one truck between frames. */
export interface TruckState {
  kind: number;
  x: number;
  z: number;
  heading: number;
  y: number; // the top it stands on (render/surface.ts)
  odoM: number; // distance driven (backwards counts down): the wheels' roll
  curvature: number; // 1 / m, + turning left (counter-clockwise from above)
  articulation: number; // the tractor's turn against the chassis, radians
  steer: number; // the front wheels' turn against the tractor, radians
  lod: Lod;
  seen: number; // the frame it was last drawn in
}

export interface TruckDrawer {
  setModels(models: TruckModelInput[]): void;
  /** True if trucks of this mover kind are drawn here. */
  has(kind: number): boolean;
  /** Starts a frame. camPos null: keep each truck's LOD. */
  begin(camPos: THREE.Vector3 | null, designView: boolean): void;
  add(id: number, kind: number, x: number, z: number, heading: number): void;
  end(): void;
  /** Where truck id holds a container this frame: on the deck, alongM from its middle. */
  carryMatrix(id: number, out: THREE.Matrix4, alongM: number): boolean;
  pick(raycaster: THREE.Raycaster): { id: number; distance: number } | null;
  /** The state of a truck this frame (tests, debugging). */
  stateOf(id: number): Readonly<TruckState> | undefined;
}

/** Instances filled again every frame, growing when full. */
class Batch {
  mesh: THREE.InstancedMesh;
  ids: number[] = [];

  constructor(
    private parent: THREE.Object3D,
    private geometry: THREE.BufferGeometry,
    private material: THREE.Material,
    private tinted: boolean,
  ) {
    this.mesh = this.make(16);
  }

  private make(capacity: number): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(this.geometry, this.material, capacity);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (this.tinted) {
      mesh.setColorAt(0, new THREE.Color(TRUCK.terminal)); // creates the color buffer
      mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    }
    mesh.count = 0;
    mesh.frustumCulled = false; // they move every frame
    this.parent.add(mesh);
    return mesh;
  }

  begin(): void {
    this.ids.length = 0;
  }

  add(id: number, matrix: THREE.Matrix4, color?: THREE.Color): void {
    const i = this.ids.length;
    if (i >= this.mesh.instanceMatrix.count) {
      const old = this.mesh;
      this.mesh = this.make(i * 2);
      (this.mesh.instanceMatrix.array as Float32Array).set(old.instanceMatrix.array);
      if (this.tinted) {
        (this.mesh.instanceColor!.array as Float32Array).set(old.instanceColor!.array);
      }
      this.parent.remove(old);
      old.dispose();
    }
    this.ids.push(id);
    this.mesh.setMatrixAt(i, matrix);
    if (color && this.tinted) this.mesh.setColorAt(i, color);
  }

  end(): void {
    this.mesh.count = this.ids.length;
    this.mesh.boundingSphere = null;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  dispose(): void {
    this.parent.remove(this.mesh);
    this.mesh.dispose();
  }
}

/** One kind of truck: its geometry and the batches that draw it. */
interface Rig {
  geo: TruckGeometry;
  spec: TruckModelSpec;
  paint: [Batch, Batch];
  fixed: [Batch, Batch];
  chassis: [Batch, Batch];
  wheels: Map<string, Batch>;
  colors: THREE.Color[]; // the paint: one color, or the dull ones picked by id
}

/** Shortest turn from a to b, in -PI..PI. */
function turn(a: number, b: number): number {
  let d = (b - a) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

const clamp = (v: number, limit: number) => Math.max(-limit, Math.min(limit, v));

/** A stable pick from n for an id (Knuth's multiplicative hash). */
export function colorIndex(id: number, n: number): number {
  return (Math.imul(id, 2654435761) >>> 0) % n;
}

export function createTruckDrawer(
  parent: THREE.Object3D,
  surface: SurfaceIndex = new SurfaceIndex(),
): TruckDrawer {
  const material = modelMaterial();
  const rigs = new Map<number, Rig>();
  const states = new Map<number, TruckState>();
  let frameNo = 0;
  let camPos: THREE.Vector3 | null = null;
  let designView = false;

  // Reused every frame.
  const base = new THREE.Matrix4();
  const tractor = new THREE.Matrix4();
  const art = new THREE.Matrix4();
  const local = new THREE.Matrix4();
  const out = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const rot = new THREE.Quaternion();
  const spin = new THREE.Quaternion();
  const one = new THREE.Vector3(1, 1, 1);
  const up = new THREE.Vector3(0, 1, 0);
  const axle = new THREE.Vector3(0, 0, 1);

  const disposeRig = (r: Rig) => {
    for (const b of [...r.paint, ...r.fixed, ...r.chassis, ...r.wheels.values()]) b.dispose();
    for (const g of [...r.geo.paint, ...r.geo.fixed, ...r.geo.chassis, ...r.geo.wheels.values()]) {
      g.dispose();
    }
  };

  const pair = (geometries: [THREE.BufferGeometry, THREE.BufferGeometry], tinted: boolean) =>
    geometries.map((g) => new Batch(parent, g, material, tinted)) as [Batch, Batch];

  /** The state of truck id after it moved to x, z, heading. */
  const advance = (
    id: number,
    kind: number,
    x: number,
    z: number,
    heading: number,
    rig: Rig,
  ): TruckState => {
    const s = states.get(id);
    const fresh: TruckState = {
      kind,
      x,
      z,
      heading,
      y: surface.topAt(x, z),
      odoM: 0,
      curvature: 0,
      articulation: 0,
      steer: 0,
      lod: 1,
      seen: frameNo,
    };
    if (!s || s.kind !== kind) {
      states.set(id, fresh);
      return fresh;
    }
    const dx = x - s.x;
    const dz = z - s.z;
    const dist = Math.hypot(dx, dz);
    if (dist > JUMP_M) {
      fresh.lod = s.lod;
      fresh.odoM = s.odoM;
      states.set(id, fresh);
      return fresh;
    }
    // Forward on the ground is (cos h, -sin h).
    const ds = dx * Math.cos(heading) - dz * Math.sin(heading);
    const dh = turn(s.heading, heading);
    if (Math.abs(ds) > 1e-4) {
      const k = clamp(dh / ds, MAX_CURVATURE);
      s.curvature += (k - s.curvature) * Math.min(1, Math.abs(ds) / SMOOTH_M);
      const l = rig.geo.layout;
      s.articulation = clamp(
        Math.atan(s.curvature * l.trailerArmM),
        THREE.MathUtils.degToRad(rig.spec.maxArticulationDeg),
      );
      s.steer = clamp(
        Math.atan(s.curvature * l.wheelbaseM),
        THREE.MathUtils.degToRad(rig.spec.maxSteerDeg),
      );
    }
    s.odoM += ds;
    s.x = x;
    s.z = z;
    s.heading = heading;
    s.seen = frameNo;
    return s;
  };

  return {
    setModels(models) {
      for (const r of rigs.values()) disposeRig(r);
      rigs.clear();
      states.clear();
      for (const m of models) {
        const geo = buildTruckGeometry(m.spec, m.deckM);
        const wheels = new Map<string, Batch>();
        for (const [type, g] of geo.wheels) wheels.set(type, new Batch(parent, g, material, false));
        const external = m.kind === MoverKind.externalTruck;
        rigs.set(m.kind, {
          geo,
          spec: m.spec,
          paint: pair(geo.paint, true),
          fixed: pair(geo.fixed, false),
          chassis: pair(geo.chassis, false),
          wheels,
          colors: (external ? TRUCK.external : [TRUCK.terminal]).map((c) => new THREE.Color(c)),
        });
      }
    },

    has(kind) {
      return rigs.has(kind);
    },

    begin(cam, design) {
      frameNo++;
      camPos = cam;
      designView = design;
      for (const r of rigs.values()) {
        for (const b of [...r.paint, ...r.fixed, ...r.chassis, ...r.wheels.values()]) b.begin();
      }
    },

    add(id, kind, x, z, heading) {
      const rig = rigs.get(kind);
      if (!rig) return;
      const s = advance(id, kind, x, z, heading, rig);
      s.y = surface.topAt(x, z);
      const l = rig.geo.layout;
      if (designView) s.lod = 1;
      else if (camPos) {
        const d = Math.hypot(camPos.x - x, camPos.y - s.y, camPos.z - z);
        s.lod = chooseLod(Math.max(0, d - l.lengthM / 2), s.lod);
      }
      // The chassis at the sim's pose; the tractor turned about the kingpin.
      rot.setFromAxisAngle(up, heading);
      base.compose(pos.set(x, s.y, z), rot, one);
      const a = s.articulation;
      art.makeRotationY(a).setPosition(l.kingpin * (1 - Math.cos(a)), 0, l.kingpin * Math.sin(a));
      tractor.multiplyMatrices(base, art);
      const color = rig.colors[colorIndex(id, rig.colors.length)]!;
      rig.paint[s.lod].add(id, tractor, color);
      rig.fixed[s.lod].add(id, tractor);
      rig.chassis[s.lod].add(id, base);
      if (s.lod !== 0) return;
      for (const w of l.wheels) {
        const frame = w.frame === 'tractor' ? tractor : base;
        rot.setFromAxisAngle(up, w.steer ? s.steer : 0);
        // Rolling forward turns the wheel clockwise seen from its +z side.
        rot.multiply(spin.setFromAxisAngle(axle, -s.odoM / w.radius));
        local.compose(pos.set(w.x, w.radius, w.z), rot, one);
        out.multiplyMatrices(frame, local);
        rig.wheels.get(w.type)!.add(id, out);
      }
    },

    end() {
      for (const r of rigs.values()) {
        for (const b of [...r.paint, ...r.fixed, ...r.chassis, ...r.wheels.values()]) b.end();
      }
      for (const [id, s] of states) if (s.seen !== frameNo) states.delete(id);
    },

    carryMatrix(id, m, alongM) {
      const s = states.get(id);
      if (!s || s.seen !== frameNo) return false;
      const rig = rigs.get(s.kind);
      if (!rig) return false;
      const l = rig.geo.layout;
      const f = l.load + alongM;
      rot.setFromAxisAngle(up, s.heading);
      m.compose(
        pos.set(s.x + Math.cos(s.heading) * f, s.y + l.deckM, s.z - Math.sin(s.heading) * f),
        rot,
        one,
      );
      return true;
    },

    pick(raycaster) {
      let best: { id: number; distance: number } | null = null;
      for (const r of rigs.values()) {
        for (const b of [...r.paint, ...r.fixed, ...r.chassis]) {
          if (b.mesh.count === 0) continue;
          b.mesh.computeBoundingSphere();
          const hit = raycaster.intersectObject(b.mesh, false)[0];
          const id = hit?.instanceId === undefined ? undefined : b.ids[hit.instanceId];
          if (hit && id !== undefined && (!best || hit.distance < best.distance)) {
            best = { id, distance: hit.distance };
          }
        }
      }
      return best;
    },

    stateOf(id) {
      return states.get(id);
    },
  };
}
