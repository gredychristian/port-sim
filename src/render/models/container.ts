// Model: ISO container, 20 ft and 40 ft (GDD 3.1 and 7.1).
//
// Built along +x (length), y up from 0 at the bottom, z across, centered
// on x and z: the pivot is the middle of the bottom. The doors are at the
// -x end, the blind front wall at +x. Every size comes from
// src/data/containers.json (ContainerSpec), none is written here.
//
// LOD0 (near): corner castings, corner posts, side and end rails, the roof,
// corrugated side walls and front wall, two doors with a dark seam, four
// vertical lock bars with handles. Faces nobody sees (undersides, ends
// hidden in castings) are left out. About 540 triangles for 20 ft, 800 for
// 40 ft. LOD1 (far): a box with bevelled edges, 44 triangles.
//
// The vertex colors are brightness factors (palette CONTAINER_SHADE); the
// line color comes as the instance color and is multiplied with them.
// High cubes use the same geometry, scaled up in y by the layer.
import type * as THREE from 'three';
import type { ContainerSize, ContainerSpec, CorrugationSpec } from '../../shared/types';
import { CONTAINER_SHADE } from '../palette';
import {
  bevelBox,
  merge,
  Surface,
  uprightCylinder,
  type BoxFace,
  type ModelLods,
  type Vec3,
} from './build';

/** One corrugated wall: ribs repeating along one axis, facing out along the other. */
interface Wall {
  along: 'x' | 'z'; // the axis the ribs repeat along
  from: number; // start and end along that axis
  to: number;
  y0: number;
  y1: number;
  plane: number; // distance of the rib tops from the middle, along the outward axis
  sign: 1 | -1; // which side: outward is +plane or -plane
  spec: CorrugationSpec;
}

/**
 * Adds a corrugated wall: a flat back sheet at the rib roots, and per rib
 * a slope out, the flat top, and a slope back (6 triangles a rib).
 */
function corrugated(s: Surface, w: Wall): void {
  const { pitchM, outerFlatM, depthM } = w.spec;
  const point = (t: number, y: number, depth: number): Vec3 => {
    const n = w.sign * (w.plane - depth);
    return w.along === 'x' ? [t, y, n] : [n, y, t];
  };
  const out: Vec3 = w.along === 'x' ? [0, 0, w.sign] : [w.sign, 0, 0];
  const quad = (t0: number, d0: number, t1: number, d1: number) =>
    s.quad(point(t0, w.y0, d0), point(t1, w.y0, d1), point(t1, w.y1, d1), point(t0, w.y1, d0), out);

  quad(w.from, depthM, w.to, depthM); // back sheet
  const length = w.to - w.from;
  const ribs = Math.floor(length / pitchM);
  const start = w.from + (length - ribs * pitchM) / 2;
  const slope = (pitchM - outerFlatM) / 3; // a third each: slope, flat root, slope
  for (let i = 0; i < ribs; i++) {
    const a = start + i * pitchM + slope / 2; // half the root flat on each side of the rib
    const b = a + slope;
    const c = b + outerFlatM;
    const d = c + slope;
    quad(a, depthM, b, 0);
    quad(b, 0, c, 0);
    quad(c, 0, d, depthM);
  }
}

/** Near model (LOD0) of one container size. */
function nearModel(spec: ContainerSpec, size: ContainerSize): THREE.BufferGeometry {
  const L = spec.lengthM[size];
  const W = spec.widthM;
  const H = spec.heightM;
  const d = spec.detail;
  const hx = L / 2;
  const hz = W / 2;
  const cast = d.cornerCasting;
  const ri = d.railInsetM;
  const rd = d.railDepthM;
  const SIDES = [-1, 1] as const;

  const castings = new Surface(CONTAINER_SHADE.casting);
  const frame = new Surface(CONTAINER_SHADE.frame);
  const panel = new Surface(CONTAINER_SHADE.panel);
  const gap = new Surface(CONTAINER_SHADE.gap);
  const bars = new Surface(CONTAINER_SHADE.lockBar);
  const parts: THREE.BufferGeometry[] = [];

  // Span from the outer face at signed position edge, inward by depth.
  const inward = (sign: number, edge: number, depth: number): [number, number] =>
    sign > 0 ? [edge - depth, edge] : [-edge, -edge + depth];

  for (const sx of SIDES) {
    for (const sz of SIDES) {
      const [cx0, cx1] = inward(sx, hx, cast.lengthM);
      const [cz0, cz1] = inward(sz, hz, cast.widthM);
      // Corner castings, bottom and top. Their undersides are never seen.
      castings.box([cx0, 0, cz0], [cx1, cast.heightM, cz1], ['ny']);
      castings.box([cx0, H - cast.heightM, cz0], [cx1, H, cz1], ['ny']);
      // Corner post between them, a little behind their outer faces.
      const pi = d.cornerPostInsetM;
      const [px0, px1] = inward(sx, hx - pi, cast.lengthM - pi);
      const [pz0, pz1] = inward(sz, hz - pi, cast.widthM - pi);
      frame.box([px0, cast.heightM, pz0], [px1, H - cast.heightM, pz1], ['ny', 'py']);
    }
  }

  // Side rails (along x) and end rails (along z), bottom and top. Seen from
  // outside and above only: no undersides, no ends (inside the castings).
  // Top rails up to the top of the castings: in a stack the container on
  // top rests right on them, without a slit that shows the roof below.
  const topY = H;
  for (const sz of SIDES) {
    const [z0, z1] = inward(sz, hz - ri, rd);
    const inner: BoxFace = sz > 0 ? 'nz' : 'pz';
    const x0 = -hx + cast.lengthM;
    const x1 = hx - cast.lengthM;
    frame.box([x0, 0, z0], [x1, d.bottomSideRailHeightM, z1], ['ny', 'px', 'nx', inner]);
    frame.box([x0, topY - d.topSideRailHeightM, z0], [x1, topY, z1], ['ny', 'px', 'nx']);
  }
  for (const sx of SIDES) {
    const [x0, x1] = inward(sx, hx - ri, rd);
    const inner: BoxFace = sx > 0 ? 'nx' : 'px';
    const z0 = -hz + cast.widthM;
    const z1 = hz - cast.widthM;
    frame.box([x0, 0, z0], [x1, d.bottomEndRailHeightM, z1], ['ny', 'pz', 'nz', inner]);
    frame.box([x0, topY - d.topEndRailHeightM, z0], [x1, topY, z1], ['ny', 'pz', 'nz']);
  }

  // Roof: one sheet between the top rails, a little below them.
  const roofY = H - d.roofInsetM;
  const rx = hx - ri - rd;
  const rz = hz - ri - rd;
  panel.quad([-rx, roofY, -rz], [rx, roofY, -rz], [rx, roofY, rz], [-rx, roofY, rz], [0, 1, 0]);

  // Corrugated side walls, between the corner posts and the side rails.
  for (const sign of SIDES) {
    corrugated(panel, {
      along: 'x',
      from: -hx + cast.lengthM,
      to: hx - cast.lengthM,
      y0: d.bottomSideRailHeightM,
      y1: topY - d.topSideRailHeightM,
      plane: hz - d.sideWall.insetM,
      sign,
      spec: d.sideWall,
    });
  }

  // The blind front wall (+x), between the corner posts and the end rails.
  const endY0 = d.bottomEndRailHeightM;
  const endY1 = topY - d.topEndRailHeightM;
  const openZ = hz - cast.widthM; // the door opening and the front wall reach the posts
  corrugated(panel, {
    along: 'z',
    from: -openZ,
    to: openZ,
    y0: endY0,
    y1: endY1,
    plane: hx - d.frontWall.insetM,
    sign: 1,
    spec: d.frontWall,
  });

  // Doors (-x): two flat leaves, behind them a dark sheet that shows in the
  // seam between them. Each leaf has its lock bars standing off the face,
  // with a handle pointing to the hinge side.
  const door = d.door;
  const doorX = -hx + door.insetM;
  const backX = -hx + ri + rd; // behind the door, at the back of the end rails
  gap.quad(
    [backX, endY0, -openZ],
    [backX, endY1, -openZ],
    [backX, endY1, openZ],
    [backX, endY0, openZ],
    [-1, 0, 0],
  );
  const barX = doorX - door.lockBarStandoffM;
  const hs = door.handleSectionM / 2;
  for (const sz of SIDES) {
    const [z0, z1] = sz > 0 ? [door.seamM / 2, openZ] : [-openZ, -door.seamM / 2];
    panel.quad(
      [doorX, endY0, z0],
      [doorX, endY1, z0],
      [doorX, endY1, z1],
      [doorX, endY0, z1],
      [-1, 0, 0],
    );
    for (const offset of door.lockBarOffsetsM) {
      const z = sz * (door.seamM / 2 + offset);
      parts.push(
        uprightCylinder(door.lockBarDiameterM / 2, endY0, endY1, barX, z, CONTAINER_SHADE.lockBar),
      );
      const zEnd = z + sz * door.handleLengthM;
      bars.box(
        [barX - hs, door.handleHeightM - hs, Math.min(z, zEnd)],
        [barX + hs, door.handleHeightM + hs, Math.max(z, zEnd)],
        ['px'],
      );
    }
  }

  return merge([
    castings.geometry(),
    frame.geometry(),
    panel.geometry(),
    gap.geometry(),
    bars.geometry(),
    ...parts,
  ]);
}

/** Both LODs of one container size, from containers.json. */
export function buildContainerModel(spec: ContainerSpec, size: ContainerSize): ModelLods {
  return {
    lod0: nearModel(spec, size),
    lod1: bevelBox(
      spec.lengthM[size],
      spec.heightM,
      spec.widthM,
      spec.lod1.bevelM,
      CONTAINER_SHADE.far,
    ),
  };
}
