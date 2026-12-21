// Model: truck (GDD 3.5 and 7.1, Task 36): a tractor head pulling a 40 ft
// container chassis. The terminal's own trucks (equipment.json
// terminal-truck truckModel: a short terminal tractor with an offset cab
// beside its hood) and the cargo owners' trucks (rules.json gateTrucks: a
// cab-over road tractor with a tandem, a tri-axle chassis with landing
// legs). Every size comes from that data; none is written here.
//
// Truck space: x along the heading (+x forward), y up from the ground, z
// across (+z the right side). The origin is the vehicle's middle (its sim
// position); the middle of the chassis deck is spec.loadForwardM ahead of
// it (0 for the terminal truck: where the HMC puts a container).
//
// A truck is drawn in pieces (layers/trucks.ts), so it can bend and roll:
// - paint: the cab, its roof, and the hood, white: the instance color (the
//   truck's paint) is multiplied with it;
// - fixed: the rest of the tractor in vertex colors (frame, bumper, grille,
//   lamps, windows, mirrors, steps, fenders, fuel tank, exhaust, fifth wheel);
// - chassis: the skeletal chassis (main beams, bolsters, twistlocks, axles,
//   landing legs, mudflaps, underride bar, tail lamps);
// - wheels: one geometry per wheel size, a tyre with a hexagonal rim and a
//   hub bar so it shows turning. LOD0 only: in LOD1 the wheels are blocks
//   in the fixed and chassis geometry.
// The tractor turns about the kingpin (articulation), its front wheels
// steer, all wheels roll: layers/trucks.ts sets that per frame.
import * as THREE from 'three';
import { chassisTwistlocksM } from '../../shared/chassis';
import { CONTAINER_LENGTH_M, CONTAINER_WIDTH_M } from '../../shared/geometry';
import type { TruckModelSpec } from '../../shared/types';
import { TRUCK } from '../palette';
import {
  merge,
  painted,
  Surface,
  uprightCylinder,
  type BoxFace,
  type ModelLods,
  type Vec3,
} from './build';

/** A wheel of the truck: where it is, and which geometry draws it. */
export interface WheelSpot {
  frame: 'tractor' | 'chassis'; // the tractor's wheels bend with it
  x: number; // its middle (the axle is at y = radius)
  z: number;
  radius: number;
  widthM: number;
  type: string; // key into TruckGeometry.wheels
  steer: boolean; // a front wheel
}

/** Where the pieces of a truck are, along x in truck space. */
export interface TruckLayout {
  deckM: number; // top of the chassis, where a container stands
  load: number; // middle of the deck (a 40 ft container's middle)
  chassisFront: number;
  chassisRear: number;
  kingpin: number; // the tractor turns about it
  tractorFront: number;
  tractorRear: number;
  lengthM: number; // tractor front to chassis rear
  widthM: number;
  heightM: number; // the exhaust top or the cab roof
  wheelbaseM: number; // front axle to the middle of the rear axles
  trailerArmM: number; // kingpin to the middle of the chassis axles
  wheels: WheelSpot[];
}

/** The geometries of one truck model, [LOD0, LOD1] each. */
export interface TruckGeometry {
  layout: TruckLayout;
  paint: [THREE.BufferGeometry, THREE.BufferGeometry];
  fixed: [THREE.BufferGeometry, THREE.BufferGeometry];
  chassis: [THREE.BufferGeometry, THREE.BufferGeometry];
  wheels: Map<string, THREE.BufferGeometry>; // LOD0 only
}

/** The tyre width of a twin wheel: two tyres and a little gap. */
const twin = (tyreM: number) => 2 * tyreM + 0.04;

/** Where everything goes, from the spec and the deck height. */
export function truckLayout(spec: TruckModelSpec, deckM: number): TruckLayout {
  const t = spec.tractor;
  const c = spec.chassis;
  const load = spec.loadForwardM;
  const chassisFront = load + c.lengthM / 2;
  const chassisRear = load - c.lengthM / 2;
  const kingpin = chassisFront - c.kingpinM;
  const tractorFront = kingpin + t.fifthWheelM;
  const tractorRear = tractorFront - t.lengthM;
  const wheels: WheelSpot[] = [];
  const add = (
    frame: WheelSpot['frame'],
    x: number,
    halfWidth: number,
    d: number,
    w: number,
    steer: boolean,
  ) => {
    for (const side of [-1, 1]) {
      wheels.push({
        frame,
        x,
        z: side * (halfWidth - w / 2 - 0.02),
        radius: d / 2,
        widthM: w,
        type: `${d}x${w}`,
        steer,
      });
    }
  };
  const frontAxle = tractorFront - t.frontAxleM;
  add('tractor', frontAxle, t.widthM / 2, t.wheelM, t.tyreM, true);
  const rearAxles: number[] = [];
  for (let i = 0; i < t.rearAxles; i++)
    rearAxles.push(tractorFront - t.rearAxleM - i * t.axleSpacingM);
  for (const x of rearAxles) add('tractor', x, t.widthM / 2, t.wheelM, twin(t.tyreM), false);
  const chassisAxles = chassisAxleXs(spec, chassisRear);
  for (const x of chassisAxles) add('chassis', x, c.widthM / 2, c.wheelM, twin(c.tyreM), false);
  const mid = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  return {
    deckM,
    load,
    chassisFront,
    chassisRear,
    kingpin,
    tractorFront,
    tractorRear,
    lengthM: tractorFront - Math.min(chassisRear, tractorRear),
    widthM: Math.max(t.widthM, c.widthM),
    heightM: Math.max(t.exhaust.topM, t.cab.topM),
    wheelbaseM: frontAxle - mid(rearAxles),
    trailerArmM: kingpin - mid(chassisAxles),
    wheels,
  };
}

/** The chassis axles, front to rear, their group's middle axleM from the chassis rear. */
function chassisAxleXs(spec: TruckModelSpec, chassisRear: number): number[] {
  const c = spec.chassis;
  const middle = chassisRear + c.axleM;
  const out: number[] = [];
  for (let i = 0; i < c.axles; i++) out.push(middle + ((c.axles - 1) / 2 - i) * c.axleSpacingM);
  return out;
}

/** A box without its bottom (nobody looks at the underside of a truck). */
const box = (min: Vec3, max: Vec3, color: number, skip: readonly BoxFace[] = ['ny']) =>
  new Surface(color).box(min, max, skip).geometry();

/** A box from two corners in any order, without its bottom. */
function span(a: Vec3, b: Vec3, color: number): THREE.BufferGeometry {
  return box(
    [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])],
    [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])],
    color,
  );
}

/** A cylinder lying along x, centered on (x, y, z), with its ends. */
function cylinderX(
  length: number,
  radius: number,
  at: Vec3,
  color: number,
  segments = 8,
): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(radius, radius, length, segments, 1, false);
  g.rotateZ(Math.PI / 2);
  g.translate(at[0], at[1], at[2]);
  return painted(g, color);
}

/**
 * One wheel, its axle along z through the origin: a tyre, a hexagonal rim
 * a little proud of it on both sides, and a hub bar across the rim (so a
 * turning wheel shows it turning).
 */
export function wheelGeometry(radius: number, widthM: number): THREE.BufferGeometry {
  const tyre = new THREE.CylinderGeometry(radius, radius, widthM, 10, 1, false);
  tyre.rotateX(Math.PI / 2);
  const rim = new THREE.CylinderGeometry(radius * 0.58, radius * 0.58, widthM + 0.02, 6, 1, false);
  rim.rotateX(Math.PI / 2);
  const hub = radius * 0.42;
  return merge([
    painted(tyre, TRUCK.tyre),
    painted(rim, TRUCK.rim),
    box([-hub, -0.05, -widthM / 2 - 0.02], [hub, 0.05, widthM / 2 + 0.02], TRUCK.exhaust, []),
  ]);
}

/** The cab, its roof, and the hood: white, for the instance color. */
function paint(spec: TruckModelSpec, l: TruckLayout, near: boolean): THREE.BufferGeometry {
  const t = spec.tractor;
  const cab = t.cab;
  const at = (d: number) => l.tractorFront - d; // d back from the front bumper
  const cabFront = at(cab.frontM);
  const cabBack = at(cab.frontM + cab.lengthM);
  const z0 = cab.sideM - cab.widthM / 2;
  const z1 = cab.sideM + cab.widthM / 2;
  const parts: THREE.BufferGeometry[] = [];
  if (near) {
    const roof = 0.1;
    parts.push(box([cabBack, cab.floorM, z0], [cabFront, cab.topM - roof, z1], TRUCK.paint));
    parts.push(
      box(
        [cabBack - 0.03, cab.topM - roof, z0 - 0.04],
        [cabFront + 0.05, cab.topM, z1 + 0.04],
        TRUCK.roof,
      ),
    );
  } else {
    parts.push(box([cabBack, cab.floorM, z0], [cabFront, cab.topM, z1], TRUCK.paint));
  }
  const h = t.hood;
  if (h) {
    parts.push(
      box(
        [at(h.lengthM), t.frameHeightM - 0.05, h.sideM - h.widthM / 2],
        [at(0.15), h.heightM, h.sideM + h.widthM / 2],
        TRUCK.paint,
      ),
    );
  }
  return merge(parts);
}

/** Everything of the tractor that is not painted. */
function fixed(spec: TruckModelSpec, l: TruckLayout, near: boolean): THREE.BufferGeometry {
  const t = spec.tractor;
  const cab = t.cab;
  const at = (d: number) => l.tractorFront - d;
  const hw = t.widthM / 2;
  const cabFront = at(cab.frontM);
  const cabBack = at(cab.frontM + cab.lengthM);
  const z0 = cab.sideM - cab.widthM / 2;
  const z1 = cab.sideM + cab.widthM / 2;
  const wy0 = cab.floorM + (cab.topM - cab.floorM) * 0.45; // bottom of the windows
  const wy1 = cab.topM - 0.22;
  const parts: THREE.BufferGeometry[] = [];
  // Bumper across the front.
  parts.push(box([at(0.22), 0.42, -hw + 0.05], [l.tractorFront, 0.78, hw - 0.05], TRUCK.bumper));
  // The windscreen.
  parts.push(box([cabFront, wy0, z0 + 0.1], [cabFront + 0.03, wy1, z1 - 0.1], TRUCK.window));
  const tractorWheels = l.wheels.filter((w) => w.frame === 'tractor');
  if (!near) {
    // Silhouette: the frame, the side windows as a band, the wheels as blocks.
    parts.push(box([l.tractorRear, 0.35, -0.5], [at(0.22), t.frameHeightM, 0.5], TRUCK.frame));
    parts.push(
      box([cabBack + 0.15, wy0, z0 - 0.02], [cabFront - 0.15, wy1, z1 + 0.02], TRUCK.window),
    );
    const axles = [...new Set(tractorWheels.map((w) => w.x))];
    const r = tractorWheels[0]?.radius ?? 0.5;
    const front = Math.max(...axles);
    const rear = axles.filter((x) => x !== front);
    parts.push(box([front - r, 0.05, -hw], [front + r, 2 * r, hw], TRUCK.tyre));
    if (rear.length > 0) {
      parts.push(
        box([Math.min(...rear) - r, 0.05, -hw], [Math.max(...rear) + r, 2 * r, hw], TRUCK.tyre),
      );
    }
    return merge(parts);
  }
  // Frame rails, front to rear, and a plate behind the cab.
  for (const s of [-1, 1]) {
    parts.push(
      box(
        [l.tractorRear, t.frameHeightM - 0.28, s * 0.42 - 0.08],
        [at(0.22), t.frameHeightM, s * 0.42 + 0.08],
        TRUCK.frame,
      ),
    );
  }
  parts.push(
    box(
      [l.tractorRear, t.frameHeightM - 0.05, -0.62],
      [cabBack - 0.05, t.frameHeightM, 0.62],
      TRUCK.frame,
    ),
  );
  // Fifth wheel under the kingpin, up to the chassis beams.
  const plateTop = Math.max(t.frameHeightM + 0.05, l.deckM - spec.chassis.beamM);
  parts.push(
    box(
      [l.kingpin - 0.6, t.frameHeightM, -0.65],
      [l.kingpin + 0.6, plateTop, 0.65],
      TRUCK.fifthWheel,
    ),
  );
  // Grille: on the hood's front, or under the cab of a cab-over.
  const h = t.hood;
  if (h) {
    parts.push(
      box(
        [at(0.15), t.frameHeightM, h.sideM - h.widthM / 2 + 0.1],
        [at(0.15) + 0.03, h.heightM - 0.15, h.sideM + h.widthM / 2 - 0.1],
        TRUCK.grille,
      ),
    );
  } else {
    parts.push(
      box(
        [cabFront, cab.floorM + 0.1, z0 + 0.3],
        [cabFront + 0.03, cab.floorM + 0.7, z1 - 0.3],
        TRUCK.grille,
      ),
    );
  }
  // Under the cab, between the bumper and the cab floor.
  parts.push(box([cabFront - 0.3, 0.78, z0 + 0.1], [cabFront, cab.floorM, z1 - 0.1], TRUCK.grille));
  // Headlamps in the bumper.
  for (const s of [-1, 1]) {
    const z = s * (hw - 0.35);
    parts.push(
      box([l.tractorFront, 0.55, z - 0.15], [l.tractorFront + 0.02, 0.7, z + 0.15], TRUCK.lamp),
    );
  }
  // Side windows, the rear window, and the mirrors on arms ahead of the doors.
  for (const [s, z] of [
    [-1, z0],
    [1, z1],
  ] as const) {
    parts.push(span([cabBack + 0.15, wy0, z], [cabFront - 0.15, wy1, z + s * 0.03], TRUCK.window));
    parts.push(
      span(
        [cabFront - 0.05, wy1 - 0.1, z],
        [cabFront + 0.05, wy1 - 0.05, z + s * 0.2],
        TRUCK.frame,
      ),
    );
    parts.push(
      span(
        [cabFront - 0.02, wy0 - 0.05, z + s * 0.17],
        [cabFront + 0.06, wy1 - 0.05, z + s * 0.27],
        TRUCK.frame,
      ),
    );
    // A step behind the front wheel where the cab is at the truck's side.
    const fw = tractorWheels.find((w) => w.steer);
    if (fw && Math.abs(z) > hw - 0.35) {
      const x1 = fw.x - fw.radius - 0.05;
      parts.push(
        span([x1 - 0.4, cab.floorM - 0.32, z], [x1, cab.floorM - 0.25, z - s * 0.3], TRUCK.frame),
      );
    }
  }
  parts.push(
    box([cabBack - 0.03, wy0 + 0.1, z0 + 0.25], [cabBack, wy1 - 0.1, z1 - 0.25], TRUCK.window),
  );
  // Fenders over the wheels, mudflaps behind the last ones.
  const lastX = Math.min(...tractorWheels.map((w) => w.x));
  for (const w of tractorWheels) {
    const fz0 = w.z - w.widthM / 2 - 0.04;
    const fz1 = w.z + w.widthM / 2 + 0.04;
    parts.push(
      box(
        [w.x - w.radius - 0.1, 2 * w.radius + 0.02, fz0],
        [w.x + w.radius + 0.1, 2 * w.radius + 0.08, fz1],
        TRUCK.frame,
      ),
    );
    if (w.x === lastX) {
      parts.push(
        box(
          [w.x - w.radius - 0.14, 0.2, fz0],
          [w.x - w.radius - 0.11, 2 * w.radius, fz1],
          TRUCK.mudflap,
        ),
      );
    }
  }
  // Fuel tank behind the front wheel (and its step), on the cab's side.
  const front = tractorWheels.find((w) => w.steer);
  const side = cab.sideM <= 0 ? -1 : 1;
  if (front) {
    const r = t.tank.diameterM / 2;
    const x = front.x - front.radius - 0.5 - t.tank.lengthM / 2;
    const y = Math.max(r + 0.25, t.frameHeightM - 0.15 - r);
    parts.push(cylinderX(t.tank.lengthM, r, [x, y, side * (hw - r - 0.05)], TRUCK.tank));
  }
  // Exhaust pipe up behind the cab, with a heat shield.
  const ex = cabBack - 0.15;
  const ez = cab.sideM + (cab.widthM / 2 - 0.15) * -side;
  const er = t.exhaust.diameterM / 2;
  parts.push(uprightCylinder(er, t.frameHeightM, t.exhaust.topM, ex, ez, TRUCK.exhaust));
  parts.push(
    uprightCylinder(er * 1.6, t.exhaust.topM * 0.55, t.exhaust.topM * 0.8, ex, ez, TRUCK.rim),
  );
  return merge(parts);
}

/** The skeletal 40 ft chassis. */
function chassis(spec: TruckModelSpec, l: TruckLayout, near: boolean): THREE.BufferGeometry {
  const c = spec.chassis;
  const hw = c.widthM / 2;
  const deck = l.deckM;
  const under = deck - c.beamM; // underside of the main beams
  const front = l.chassisFront;
  const rear = l.chassisRear;
  const parts: THREE.BufferGeometry[] = [];
  const end = CONTAINER_LENGTH_M[40] / 2;
  const wheels = l.wheels.filter((w) => w.frame === 'chassis');
  const axles = [...new Set(wheels.map((w) => w.x))];
  const r = wheels[0]?.radius ?? 0.5;
  // End bolsters, full width, from the chassis ends in over the 40 ft corners.
  for (const s of [-1, 1]) {
    const outer = s > 0 ? front : rear;
    const inner = l.load + s * (end - 0.15);
    parts.push(span([inner, deck - 0.25, -hw], [outer, deck, hw], TRUCK.chassis));
  }
  if (!near) {
    parts.push(box([rear, under, -0.58], [front, deck - 0.03, 0.58], TRUCK.chassis));
    parts.push(
      box([Math.min(...axles) - r, 0.05, -hw], [Math.max(...axles) + r, 2 * r, hw], TRUCK.tyre),
    );
    return merge(parts);
  }
  // Main beams.
  for (const s of [-1, 1]) {
    parts.push(
      box([rear, under, s * 0.5 - 0.08], [front, deck - 0.03, s * 0.5 + 0.08], TRUCK.chassis),
    );
  }
  // Bolsters under the other twistlocks (the twin pair in the middle shares one).
  const locks = chassisTwistlocksM();
  for (const x of [-locks[4]!, 0, locks[4]!]) {
    const bx = l.load + x;
    parts.push(box([bx - 0.09, deck - 0.22, -hw], [bx + 0.09, deck, hw], TRUCK.chassis));
  }
  // Twistlocks: a small block at each corner, inside a container's castings when loaded.
  const lz = CONTAINER_WIDTH_M / 2 - 0.09;
  for (const x of locks) {
    for (const s of [-1, 1]) {
      const bx = l.load + x;
      parts.push(
        box(
          [bx - 0.05, deck, s * lz - 0.06],
          [bx + 0.05, deck + 0.07, s * lz + 0.06],
          TRUCK.twistlock,
        ),
      );
    }
  }
  // Axles and their hangers.
  const wheelZ = Math.max(...wheels.map((w) => w.z));
  const wheelW = wheels[0]?.widthM ?? 0.6;
  for (const x of axles) {
    parts.push(
      box(
        [x - 0.06, r - 0.06, -(wheelZ - wheelW / 2)],
        [x + 0.06, r + 0.06, wheelZ - wheelW / 2],
        TRUCK.chassisDark,
      ),
    );
    for (const s of [-1, 1]) {
      parts.push(
        box(
          [x - 0.35, r + 0.06, s * 0.5 - 0.07],
          [x + 0.35, under, s * 0.5 + 0.07],
          TRUCK.chassisDark,
        ),
      );
    }
  }
  // Mudflaps behind the last axle.
  const last = Math.min(...axles);
  for (const s of [-1, 1]) {
    const z = s * wheelZ;
    parts.push(
      box(
        [last - r - 0.14, 0.15, z - wheelW / 2],
        [last - r - 0.11, under, z + wheelW / 2],
        TRUCK.mudflap,
      ),
    );
  }
  // Underride bar on two posts, and the tail lamps.
  parts.push(box([rear + 0.05, 0.45, -hw + 0.15], [rear + 0.2, 0.6, hw - 0.15], TRUCK.chassisDark));
  for (const s of [-1, 1]) {
    parts.push(
      box(
        [rear + 0.08, 0.6, s * 0.5 - 0.04],
        [rear + 0.16, under, s * 0.5 + 0.04],
        TRUCK.chassisDark,
      ),
    );
    const z = s * (hw - 0.25);
    parts.push(
      box([rear - 0.02, deck - 0.2, z - 0.12], [rear, deck - 0.08, z + 0.12], TRUCK.tailLamp),
    );
  }
  // Landing legs with their feet.
  if (c.legsM > 0) {
    const x = front - c.legsM;
    for (const s of [-1, 1]) {
      const z = s * 0.55;
      parts.push(box([x - 0.08, 0.25, z - 0.08], [x + 0.08, under, z + 0.08], TRUCK.chassisDark));
      parts.push(box([x - 0.16, 0.18, z - 0.16], [x + 0.16, 0.25, z + 0.16], TRUCK.chassisDark));
    }
  }
  return merge(parts);
}

/** All geometries of a truck model, the deck at deckM. */
export function buildTruckGeometry(spec: TruckModelSpec, deckM: number): TruckGeometry {
  const layout = truckLayout(spec, deckM);
  const wheels = new Map<string, THREE.BufferGeometry>();
  for (const w of layout.wheels) {
    if (!wheels.has(w.type)) wheels.set(w.type, wheelGeometry(w.radius, w.widthM));
  }
  return {
    layout,
    paint: [paint(spec, layout, true), paint(spec, layout, false)],
    fixed: [fixed(spec, layout, true), fixed(spec, layout, false)],
    chassis: [chassis(spec, layout, true), chassis(spec, layout, false)],
    wheels,
  };
}

/** A group holding a near and a far object, named for the LOD switch. */
function lodPair(name: string, near: THREE.Object3D, far: THREE.Object3D): THREE.Group {
  const g = new THREE.Group();
  g.name = name;
  near.name = 'lod0';
  far.name = 'lod1';
  g.add(near, far);
  return g;
}

/** Sets a wheel object's turn: steer about y, then roll about its axle. */
export function setWheelTurn(wheel: THREE.Object3D, steer: number, roll: number): void {
  wheel.rotation.order = 'YXZ';
  wheel.rotation.set(0, steer, roll);
}

/**
 * The truck as one model (the gallery): the paint is the geometry (lod0 /
 * lod1, tinted by the instance color); the parts are `tractor` (its fixed
 * pieces), `chassis`, and `wheels` (named `wheel`, each with userData
 * radius and steer), each with an lod0 and an lod1 child.
 */
export function buildTruckModel(
  spec: TruckModelSpec,
  deckM: number,
): ModelLods & { layout: TruckLayout } {
  const g = buildTruckGeometry(spec, deckM);
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  const mesh = (geometry: THREE.BufferGeometry) => new THREE.Mesh(geometry, material);
  const near = new THREE.Group();
  for (const w of g.layout.wheels) {
    const m = mesh(g.wheels.get(w.type)!);
    m.name = 'wheel';
    m.userData = { radius: w.radius, steer: w.steer };
    m.position.set(w.x, w.radius, w.z);
    near.add(m);
  }
  return {
    lod0: g.paint[0],
    lod1: g.paint[1],
    layout: g.layout,
    parts: {
      tractor: lodPair('tractor', mesh(g.fixed[0]), mesh(g.fixed[1])),
      chassis: lodPair('chassis', mesh(g.chassis[0]), mesh(g.chassis[1])),
      wheels: lodPair('wheels', near, new THREE.Group()),
    },
  };
}
