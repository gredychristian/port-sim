// Model: harbour mobile crane, HMC (GDD 3.1 and 7.1, Task 35).
//
// Built along +x (the crane's heading), y up from the ground, z across;
// the pivot is the slewing axis on the ground. Every size comes from
// src/data/equipment.json (the item's footprint, outreach, and modelSpec),
// none is written here; the few shares (like how the lattice tapers) only
// shape the lines.
//
// The geometry (lod0 / lod1) is what never moves on the crane:
// - LOD0: the undercarriage with its wheel lines, four outriggers with
//   their jacks and pads at the corners of the footprint, the slewing ring;
// - LOD1: the undercarriage, the outrigger beams, and the pads as boxes.
//
// The moving parts (docs/architecture.md "Model 3D prosedural" 7), each
// a group with an 'lod0' and an 'lod1' child:
// - slew: turns about the slewing axis (y). The machinery house with the
//   counterweight at its rear, the tower with the cabin near its top.
//   The other parts are its children, so they turn with it:
//   - boom: pivots at its foot (rotation.z = luff). A lattice of four
//     chords and zigzag lacing (LOD0), a tapered solid (LOD1);
//   - stay: the hoist ropes from the tower top to the boom tip (posed
//     between them, scale.x = their length);
//   - hoist: the ropes from the boom tip down to the headblock (scale.y =
//     their length);
//   - spreader: hangs under the tip, its bottom at the hook height, turned
//     to the load's yaw. The headblock, the middle frame, and two end beams
//     that telescope to 20 ft or 40 ft.
// poseHmc() sets them all from one pose: slew angle, hook radius and
// height, spreader yaw and length. The sim plans that pose
// (shared/craneMotion.ts), the movers layer and the gallery draw it.
import * as THREE from 'three';
import { boomFor, boomLengthM } from '../../shared/craneMotion';
import { CONTAINER_LENGTH_M, CONTAINER_WIDTH_M } from '../../shared/geometry';
import type { ContainerSize, EquipmentItem, HmcModelSpec } from '../../shared/types';
import { HMC } from '../palette';
import { merge, modelMaterial, painted, Surface, type ModelLods, type Vec3 } from './build';

/** An item with what the model needs. */
export type HmcItem = EquipmentItem & { modelSpec: HmcModelSpec };

export function hasHmcModel(item: EquipmentItem): item is HmcItem {
  return item.kind === 'hmc' && item.modelSpec !== undefined;
}

const box = (min: Vec3, max: Vec3, color: number) => new Surface(color).box(min, max).geometry();

/** A square beam from a to b (any direction), t thick. */
function strut(a: Vec3, b: Vec3, t: number, color: number): THREE.BufferGeometry {
  const dir = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const len = dir.length();
  const g = new THREE.BoxGeometry(len, t, t);
  g.applyQuaternion(
    new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), dir.normalize()),
  );
  g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  return painted(g, color);
}

/** A wheel (its axle across, along z), on the ground. */
function wheel(x: number, z: number, d: number, w: number): THREE.BufferGeometry[] {
  const tyre = new THREE.CylinderGeometry(d / 2, d / 2, w, 10);
  tyre.rotateX(Math.PI / 2);
  tyre.translate(x, d / 2, z);
  const rim = new THREE.CylinderGeometry(d / 4, d / 4, w + 0.04, 6);
  rim.rotateX(Math.PI / 2);
  rim.translate(x, d / 2, z);
  return [painted(tyre, HMC.tyre), painted(rim, HMC.rim)];
}

/** Ring height: the top of the undercarriage, where the superstructure turns. */
const RING_M = 0.4;

/** The fixed part: undercarriage, wheels, outriggers, slewing ring. */
function base(item: HmcItem, near: boolean): THREE.BufferGeometry {
  const m = item.modelSpec;
  const u = m.undercarriage;
  const o = m.outrigger;
  const parts: THREE.BufferGeometry[] = [];
  const hl = u.lengthM / 2;
  const hw = u.widthM / 2;
  parts.push(box([-hl, u.clearanceM, -hw], [hl, u.heightM, hw], HMC.chassis));
  // Outriggers: a beam out to each corner of the footprint, a jack down to its pad.
  const px = item.footprint.lengthM / 2 - o.padM / 2;
  const pz = item.footprint.widthM / 2 - o.padM / 2;
  const beamTop = u.heightM - 0.2;
  const beamY0 = beamTop - o.beamM;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      // Out of the undercarriage's end, across to over the pad.
      const x0 = sx * (hl - o.beamM);
      parts.push(
        box(
          [Math.min(x0, sx * px) - o.beamM / 2, beamY0, Math.min(0, sz * pz) - o.beamM / 2],
          [Math.max(x0, sx * px) + o.beamM / 2, beamTop, Math.max(0, sz * pz) + o.beamM / 2],
          HMC.chassis,
        ),
      );
      const pad = 0.3;
      parts.push(
        box(
          [sx * px - o.padM / 2, 0, sz * pz - o.padM / 2],
          [sx * px + o.padM / 2, pad, sz * pz + o.padM / 2],
          HMC.pad,
        ),
      );
      if (near) {
        const j = o.beamM * 0.6;
        parts.push(
          box(
            [sx * px - j / 2, pad, sz * pz - j / 2],
            [sx * px + j / 2, beamY0, sz * pz + j / 2],
            HMC.rim,
          ),
        );
      }
    }
  }
  if (near) {
    // Wheel lines along each side.
    const step = u.lengthM / u.axles;
    for (let i = 0; i < u.axles; i++) {
      const x = -hl + step * (i + 0.5);
      for (const sz of [-1, 1]) parts.push(...wheel(x, sz * (hw - 0.6), u.wheelM, 0.9));
    }
    const ring = new THREE.CylinderGeometry(
      m.superstructure.widthM * 0.42,
      m.superstructure.widthM * 0.42,
      RING_M,
      16,
      1,
      true,
    );
    ring.translate(0, u.heightM + RING_M / 2, 0);
    parts.push(painted(ring, HMC.bodyDark));
  }
  return merge(parts);
}

/** The turning part without the boom: machinery house, counterweight, tower, cabin. */
function upper(item: HmcItem, near: boolean): THREE.BufferGeometry {
  const m = item.modelSpec;
  const s = m.superstructure;
  const t = m.tower;
  const c = m.cabin;
  const b = m.boom;
  const y0 = m.undercarriage.heightM + RING_M;
  const y1 = y0 + s.heightM;
  const back = -s.tailM;
  const front = s.lengthM - s.tailM;
  const hw = s.widthM / 2;
  const parts: THREE.BufferGeometry[] = [];
  parts.push(box([back + s.counterweightM, y0, -hw], [front, y1, hw], HMC.body));
  // The counterweight hangs lower at the rear.
  parts.push(
    box([back, y0 - 0.6, -hw], [back + s.counterweightM, y1 - 0.4, hw], HMC.counterweight),
  );
  // The tower, a little narrower at its top.
  const tw = t.widthM / 2;
  const top = t.heightM;
  const tower = new Surface(HMC.body);
  const at = (sx: number, sz: number, y: number, k: number): Vec3 => [
    t.forwardM + sx * tw * k,
    y,
    sz * tw * k,
  ];
  const narrow = 0.75;
  const corners: [number, number][] = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  for (let i = 0; i < 4; i++) {
    const [ax, az] = corners[i]!;
    const [bx, bz] = corners[(i + 1) % 4]!;
    const out: Vec3 = [ax + bx, 0, az + bz];
    tower.quad(
      at(ax, az, y1, 1),
      at(bx, bz, y1, 1),
      at(bx, bz, top, narrow),
      at(ax, az, top, narrow),
      out,
    );
  }
  tower.quad(
    at(-1, -1, top, narrow),
    at(1, -1, top, narrow),
    at(1, 1, top, narrow),
    at(-1, 1, top, narrow),
    [0, 1, 0],
  );
  parts.push(tower.geometry());
  // Brackets of the boom foot on the house's front.
  for (const sz of [-1, 1]) {
    parts.push(
      box(
        [b.pivotForwardM - 0.6, y1, sz * (b.widthM / 2) - (sz > 0 ? 0 : 0.4)],
        [b.pivotForwardM + 0.6, b.pivotHeightM + 0.4, sz * (b.widthM / 2) + (sz > 0 ? 0.4 : 0)],
        HMC.bodyDark,
      ),
    );
  }
  // The cabin at the tower's front, beside the boom.
  const cy1 = top - c.belowTopM;
  const cy0 = cy1 - c.heightM;
  const cx0 = t.forwardM + tw * narrow;
  const cz = b.widthM / 2 + c.widthM / 2 + 0.4;
  parts.push(
    box([cx0 - 0.4, cy0, cz - c.widthM / 2], [cx0 + c.lengthM, cy1, cz + c.widthM / 2], HMC.cabin),
  );
  if (near) {
    // Windows: the front and the sides of the cabin, a band on the house.
    const wy0 = cy0 + c.heightM * 0.4;
    const wy1 = cy1 - 0.25;
    parts.push(
      box(
        [cx0 + c.lengthM, wy0, cz - c.widthM / 2 + 0.15],
        [cx0 + c.lengthM + 0.05, wy1, cz + c.widthM / 2 - 0.15],
        HMC.window,
      ),
    );
    for (const sz of [-1, 1]) {
      const z = cz + (sz * c.widthM) / 2;
      parts.push(
        box(
          [cx0 + 0.3, wy0, Math.min(z, z + sz * 0.05)],
          [cx0 + c.lengthM - 0.2, wy1, Math.max(z, z + sz * 0.05)],
          HMC.window,
        ),
      );
    }
    // A platform round the tower top and the rope sheaves on it.
    parts.push(
      box(
        [t.forwardM - tw - 0.3, top - 0.2, -tw - 0.3],
        [t.forwardM + tw + 0.3, top, tw + 0.3],
        HMC.bodyDark,
      ),
    );
    parts.push(
      box(
        [t.forwardM + tw * narrow - 0.2, top, -0.6],
        [t.forwardM + tw * narrow + 0.6, top + 0.9, 0.6],
        HMC.headblock,
      ),
    );
    // Grilles along the house's sides.
    for (const sz of [-1, 1]) {
      const z = sz * hw;
      parts.push(
        box(
          [back + s.counterweightM + 1, y0 + 1, Math.min(z, z + sz * 0.05)],
          [front - 1, y1 - 1, Math.max(z, z + sz * 0.05)],
          HMC.counterweight,
        ),
      );
    }
  }
  return merge(parts);
}

/** Half the boom's depth and width at u (0 foot .. 1 tip): narrow at the pin, full a quarter up, tapering to the tip. */
function boomSection(b: HmcModelSpec['boom'], u: number): { d: number; w: number } {
  const full = 0.25;
  const d =
    u < full
      ? b.depthM * (0.4 + (0.6 * u) / full)
      : b.depthM + ((b.tipDepthM - b.depthM) * (u - full)) / (1 - full);
  const w = u < full ? b.widthM : b.widthM * (1 - (0.4 * (u - full)) / (1 - full));
  return { d: d / 2, w: w / 2 };
}

/** The boom along +x from its foot (0) to its tip (len), y up in its own frame. */
function boom(item: HmcItem, near: boolean): THREE.BufferGeometry {
  const b = item.modelSpec.boom;
  const len = boomLengthM(item.modelSpec, item.specs.outreachM ?? 0);
  const marks = [0, 0.25, 1];
  const corner = (u: number, sy: number, sz: number): Vec3 => {
    const s = boomSection(b, u);
    return [u * len, sy * s.d, sz * s.w];
  };
  const parts: THREE.BufferGeometry[] = [];
  if (!near) {
    // A tapered solid through the three sections.
    const solid = new Surface(HMC.body);
    for (let i = 0; i < marks.length - 1; i++) {
      const u0 = marks[i]!;
      const u1 = marks[i + 1]!;
      const sides: [number, number, number, number, Vec3][] = [
        [1, -1, 1, 1, [0, 1, 0]],
        [-1, -1, -1, 1, [0, -1, 0]],
        [-1, 1, 1, 1, [0, 0, 1]],
        [-1, -1, 1, -1, [0, 0, -1]],
      ];
      for (const [ay, az, by, bz, out] of sides) {
        solid.quad(
          corner(u0, ay, az),
          corner(u0, by, bz),
          corner(u1, by, bz),
          corner(u1, ay, az),
          out,
        );
      }
    }
    parts.push(solid.geometry());
  } else {
    // Four chords.
    const chord = 0.32;
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        for (let i = 0; i < marks.length - 1; i++) {
          parts.push(
            strut(corner(marks[i]!, sy, sz), corner(marks[i + 1]!, sy, sz), chord, HMC.body),
          );
        }
      }
    }
    // Lacing: zigzag on the four faces, panels about twice the full depth long.
    const lace = 0.12;
    const n = Math.max(4, Math.round(len / (b.depthM * 1.4)));
    for (let i = 0; i < n; i++) {
      const u0 = i / n;
      const u1 = (i + 1) / n;
      const flip = i % 2 === 0 ? 1 : -1;
      for (const sz of [-1, 1])
        parts.push(strut(corner(u0, -flip, sz), corner(u1, flip, sz), lace, HMC.bodyDark));
      for (const sy of [-1, 1])
        parts.push(strut(corner(u0, sy, -flip), corner(u1, sy, flip), lace, HMC.bodyDark));
    }
    // Foot pin.
    parts.push(
      box([-0.25, -0.25, -b.widthM / 2 - 0.3], [0.25, 0.25, b.widthM / 2 + 0.3], HMC.headblock),
    );
  }
  // The head with its sheaves, over the tip.
  const tip = boomSection(b, 1);
  parts.push(
    box([len - 1, -tip.d - 0.2, -tip.w - 0.1], [len + 0.5, tip.d + 0.3, tip.w + 0.1], HMC.body),
  );
  return merge(parts);
}

/** Ropes along +x from 0 to 1 (the part is scaled to their length). */
function stayRopes(r: number, near: boolean): THREE.BufferGeometry {
  const t = Math.max(2 * r, 0.06) * 1.6;
  const zs = near ? [-0.35, 0.35] : [0];
  return merge(zs.map((z) => box([0, -t / 2, z - t / 2], [1, t / 2, z + t / 2], HMC.rope)));
}

/** Ropes from 0 down to -1 (the part is scaled to their length). */
function hoistRopes(r: number, near: boolean): THREE.BufferGeometry {
  const t = Math.max(2 * r, 0.06) * 1.6;
  const zs = near ? [-0.3, 0.3] : [0];
  return merge(zs.map((z) => box([-t / 2, -1, z - t / 2], [t / 2, 0, z + t / 2], HMC.rope)));
}

/** The spreader's middle (headblock and frame); its bottom at y = 0. */
function spreaderMiddle(item: HmcItem, near: boolean): THREE.BufferGeometry {
  const s = item.modelSpec.spreader;
  const h = s.heightM;
  const parts = [
    box([-3, 0, -1.1], [3, h, 1.1], HMC.spreader),
    box([-0.8, h, -0.6], [0.8, h + s.headblockM, 0.6], HMC.headblock),
  ];
  if (near) parts.push(box([-1.2, h, -0.9], [1.2, h + 0.2, 0.9], HMC.headblock));
  return merge(parts);
}

/** One end beam of the spreader at x = 0 (its arm reaching inward along -x), as wide as a container. */
function spreaderEnd(item: HmcItem): THREE.BufferGeometry {
  const h = item.modelSpec.spreader.heightM;
  const w = CONTAINER_WIDTH_M / 2;
  return merge([
    box([-0.5, 0, -w], [0, h, w], HMC.spreader),
    box([-3.6, h * 0.2, -0.75], [-0.5, h * 0.8, -0.35], HMC.spreader),
    box([-3.6, h * 0.2, 0.35], [-0.5, h * 0.8, 0.75], HMC.spreader),
  ]);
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

/**
 * The HMC model of an equipment item. The parts share one material, white
 * like modelMaterial; the root part is `slew`, the others are inside it.
 */
export function buildHmcModel(item: HmcItem): ModelLods {
  const m = item.modelSpec;
  const material = modelMaterial();
  const mesh = (g: THREE.BufferGeometry) => new THREE.Mesh(g, material);
  const boomPart = lodPair('boom', mesh(boom(item, true)), mesh(boom(item, false)));
  boomPart.position.set(m.boom.pivotForwardM, m.boom.pivotHeightM, 0);
  const stay = lodPair(
    'stay',
    mesh(stayRopes(m.spreader.ropeRadiusM, true)),
    mesh(stayRopes(m.spreader.ropeRadiusM, false)),
  );
  const hoist = lodPair(
    'hoist',
    mesh(hoistRopes(m.spreader.ropeRadiusM, true)),
    mesh(hoistRopes(m.spreader.ropeRadiusM, false)),
  );
  // The spreader: the middle and two telescoping ends (near), one box as long as the load (far).
  const near = new THREE.Group();
  near.add(mesh(spreaderMiddle(item, true)));
  const endGeometry = spreaderEnd(item);
  for (const sign of [-1, 1]) {
    const end = mesh(endGeometry);
    end.name = 'spreaderEnd';
    end.userData.sign = sign;
    end.scale.x = sign; // the arm reaches inward from both ends
    near.add(end);
  }
  const farGeometry = merge([
    box(
      [-0.5, 0, -CONTAINER_WIDTH_M / 2],
      [0.5, m.spreader.heightM, CONTAINER_WIDTH_M / 2],
      HMC.spreader,
    ),
  ]);
  const far = new THREE.Group();
  const farFrame = mesh(farGeometry);
  farFrame.name = 'spreaderFrame';
  far.add(farFrame, mesh(spreaderMiddle(item, false)));
  const spreader = lodPair('spreader', near, far);
  const slew = lodPair('slew', mesh(upper(item, true)), mesh(upper(item, false)));
  slew.add(boomPart, stay, hoist, spreader);
  const parts: Record<string, THREE.Object3D> = { slew, boom: boomPart, stay, hoist, spreader };
  const lods = { lod0: base(item, true), lod1: base(item, false), parts };
  poseHmc(lods.parts, item, {
    slew: 0,
    radius: (item.specs.outreachM ?? 0) * 0.5,
    hookY: m.tower.heightM * 0.5,
    yaw: 0,
    size: 40,
  });
  return lods;
}

/** A pose of the crane, relative to its own heading and ground. */
export interface HmcPose {
  slew: number; // radians, counter-clockwise from above, 0 = the crane's heading
  radius: number; // hook out from the slewing axis, m
  hookY: number; // bottom of the spreader above the crane's ground, m
  yaw: number; // the spreader's turn from the slew direction, radians
  size: ContainerSize; // the spreader's length
}

/**
 * Sets the parts (from buildHmcModel, or a clone: looked up by name) to a
 * pose. Returns where the hook is, in the crane's frame: x forward of the
 * axis after the slew (the boom tip, which may stop short of radius at its
 * luff limits).
 */
export function poseHmc(
  parts: Record<string, THREE.Object3D | undefined>,
  item: HmcItem,
  pose: HmcPose,
): { tipX: number } {
  const m = item.modelSpec;
  const outreach = item.specs.outreachM ?? 0;
  const b = boomFor(m, outreach, pose.radius);
  const len = boomLengthM(m, outreach);
  const { slew, boom: boomPart, stay, hoist, spreader } = parts;
  if (slew) slew.rotation.y = pose.slew;
  if (boomPart) boomPart.rotation.z = b.luff;
  const tipX = m.boom.pivotForwardM + len * Math.cos(b.luff);
  const tipY = m.boom.pivotHeightM + len * Math.sin(b.luff);
  const top = Math.min(pose.hookY + m.spreader.heightM + m.spreader.headblockM, tipY - 0.2);
  if (stay) {
    const tx = m.tower.forwardM + (m.tower.widthM / 2) * 0.75 + 0.2;
    const ty = m.tower.heightM + 0.9;
    stay.position.set(tx, ty, 0);
    stay.rotation.z = Math.atan2(tipY - ty, tipX - tx);
    stay.scale.x = Math.hypot(tipX - tx, tipY - ty);
  }
  if (hoist) {
    hoist.position.set(tipX, tipY, 0);
    hoist.scale.y = Math.max(0.05, tipY - top);
  }
  if (spreader) {
    spreader.position.set(tipX, top - m.spreader.heightM - m.spreader.headblockM, 0);
    spreader.rotation.y = pose.yaw;
    const half = CONTAINER_LENGTH_M[pose.size] / 2;
    spreader.traverse((o) => {
      if (o.name === 'spreaderEnd') o.position.x = (o.userData.sign as number) * half;
      if (o.name === 'spreaderFrame') o.scale.x = 2 * half;
    });
  }
  return { tipX };
}

/** Height of the model with the boom at its lowest: the tower top. */
export function hmcHeightM(item: HmcItem): number {
  return item.modelSpec.tower.heightM + 0.9;
}
