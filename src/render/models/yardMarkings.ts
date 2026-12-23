// The paint on a container yard (GDD 7.1.10), in the block's own frame:
// x along its length (its center at 0), z across, the game's "left" of the
// block on -z, so the truck lane (the right side, drawn first) is on +z.
// Used by the 3D model (yardBlock.ts, both LODs), the design view and the
// plan preview (layers/structures.ts yardParts), so they all show the same
// marks.
//
// - plus: a white plus at every corner of the slot grid (shared/yard.ts,
//   the grid the sim stacks on), structure-models.json yard.plus;
// - wheel tracks (a new yard only): where an RTG's wheels run on either
//   side (shared/yardMachines.ts wheelTracks, from the RTG's size), a bold
//   orange box with diagonal hatching along the yard;
// - arrows (a new yard only): one-way arrows in the truck lane the way its
//   trucks drive (dir, from shared/roadGraph.ts yardLane), about every
//   yard.arrow.spacingM;
// - IMP and EXP: big letters in the truck lane, between the arrows (both
//   are made; the layer shows the one of the yard's use). Letters are a
//   few strokes each: no font, no texture;
// - lane (an old yard only): its 15 m drive lane, darker, with the faded
//   yellow line along the slots;
// - buffer (a yard with end buffers, GDD 4.3.3): a yellow hatched box over
//   the rows' width in the empty buffer at each end, never stacked on (the
//   wheel track's line and hatch sizes).
// A mark is a flat convex polygon (3 or 4 points, counterclockwise or
// not: the layer lays it face up).
import * as THREE from 'three';
import { YARD_ROW_WIDTH_M, YARD_SLOT_LENGTH_M } from '../../shared/geometry';
import type {
  RtgModelSpec,
  StructureModelsData,
  YardBlockShape,
  YardRules,
} from '../../shared/types';
import { isLegacyYard, yardEndBufferM, yardLayout } from '../../shared/yard';
import { wheelTracks } from '../../shared/yardMachines';
import { painted } from './build';

/** A flat polygon in the block's frame: [x, z] points. */
export type MarkPoly = [number, number][];

export interface YardMarkings {
  lane: MarkPoly[]; // an old yard's darker drive lane
  laneLine: MarkPoly[]; // and its yellow line
  plus: MarkPoly[];
  wheelTrack: MarkPoly[];
  buffer: MarkPoly[]; // the end buffers
  arrow: MarkPoly[];
  imp: MarkPoly[];
  exp: MarkPoly[];
}

type MarkSpec = StructureModelsData['yard'];

/** A rectangle x0..x1 by z0..z1. */
const rect = (x0: number, x1: number, z0: number, z1: number): MarkPoly => [
  [x0, z0],
  [x1, z0],
  [x1, z1],
  [x0, z1],
];

// ---- Letters ----

/** A stroke of a letter: from (u0, v0) to (u1, v1) in its box (u right, v up), `t` wide. */
type Stroke = [number, number, number, number];

/** The strokes of a letter in a box w wide and h high, strokes t wide (their middle lines). */
function letterStrokes(ch: 'I' | 'M' | 'P' | 'E' | 'X', w: number, h: number, t: number): Stroke[] {
  const l = t / 2;
  const r = w - t / 2;
  const b = t / 2;
  const top = h - t / 2;
  const mid = h / 2;
  switch (ch) {
    case 'I':
      return [
        [w / 2, 0, w / 2, h],
        [0, b, w, b],
        [0, top, w, top],
      ];
    case 'M':
      return [
        [l, 0, l, h],
        [r, 0, r, h],
        [l, top, w / 2, h * 0.35],
        [r, top, w / 2, h * 0.35],
      ];
    case 'P':
      return [
        [l, 0, l, h],
        [0, top, r, top],
        [0, mid, r, mid],
        [r, mid, r, top],
      ];
    case 'E':
      return [
        [l, 0, l, h],
        [0, top, w, top],
        [0, mid, w * 0.85, mid],
        [0, b, w, b],
      ];
    case 'X':
      return [
        [l, b, r, top],
        [l, top, r, b],
      ];
  }
}

/** A stroke as a polygon: a rectangle t wide round its middle line. */
function strokePoly(s: Stroke, t: number): [number, number][] {
  const [u0, v0, u1, v1] = s;
  const len = Math.hypot(u1 - u0, v1 - v0) || 1;
  const nu = (-(v1 - v0) / len) * (t / 2);
  const nv = ((u1 - u0) / len) * (t / 2);
  return [
    [u0 + nu, v0 + nv],
    [u1 + nu, v1 + nv],
    [u1 - nu, v1 - nv],
    [u0 - nu, v0 - nv],
  ];
}

/**
 * A word painted in the truck lane at x (its middle), its letters' tops
 * toward the way the trucks drive (dir) and read left to right by their
 * drivers.
 */
function word(
  text: readonly ('I' | 'M' | 'P' | 'E' | 'X')[],
  x: number,
  zc: number,
  dir: 1 | -1,
  laneM: number,
  spec: MarkSpec['letter'],
): MarkPoly[] {
  const h = spec.heightM;
  const n = text.length;
  const w = Math.max(spec.strokeM * 2, Math.min(h * 0.55, (laneM - 2 * spec.gapM) / n - spec.gapM));
  const total = n * w + (n - 1) * spec.gapM;
  const out: MarkPoly[] = [];
  text.forEach((ch, i) => {
    const u0 = -total / 2 + i * (w + spec.gapM);
    for (const s of letterStrokes(ch, w, h, spec.strokeM)) {
      // u right of the driver, v ahead of him: facing +x (dir 1) his right is +z.
      out.push(
        strokePoly(s, spec.strokeM).map(([u, v]) => [x + dir * (v - h / 2), zc + dir * (u0 + u)]),
      );
    }
  });
  return out;
}

/** An arrow pointing the way dir (along x) with its middle at x. */
function arrow(x: number, zc: number, dir: 1 | -1, spec: MarkSpec['arrow']): MarkPoly[] {
  const tail = x - (dir * spec.lengthM) / 2;
  const neck = x + dir * (spec.lengthM / 2 - spec.headM);
  const tip = x + (dir * spec.lengthM) / 2;
  const shaft = spec.widthM / 3 / 2;
  const head = spec.widthM / 2;
  return [
    rect(Math.min(tail, neck), Math.max(tail, neck), zc - shaft, zc + shaft),
    [
      [neck, zc - head],
      [tip, zc],
      [neck, zc + head],
    ],
  ];
}

/** A wheel track: a box from a0 to a1 along, z0..z1 across, its border and its hatching. */
function wheelTrack(
  a0: number,
  a1: number,
  z0: number,
  z1: number,
  spec: MarkSpec['wheelTrack'],
): MarkPoly[] {
  const out: MarkPoly[] = [];
  const t = spec.lineM;
  out.push(rect(a0, a1, z0, z0 + t), rect(a0, a1, z1 - t, z1));
  out.push(rect(a0, a0 + t, z0, z1), rect(a1 - t, a1, z0, z1));
  // 45 degree stripes inside the border.
  const zi0 = z0 + t;
  const zi1 = z1 - t;
  const run = zi1 - zi0;
  const hw = spec.hatchWidthM;
  for (let x = a0 + t + spec.hatchSpacingM / 2; x + run + hw <= a1 - t; x += spec.hatchSpacingM) {
    out.push([
      [x, zi0],
      [x + hw, zi0],
      [x + hw + run, zi1],
      [x + run, zi1],
    ]);
  }
  return out;
}

/**
 * The marks of a yard block (see the top of this file). `rtg`: the size of
 * an RTG for these rows (its legs), or null: no wheel tracks. `dir`: the
 * way the trucks drive along the truck lane (1 along +x).
 */
export function yardMarkings(
  shape: Pick<YardBlockShape, 'lengthM' | 'widthM' | 'legacyLane' | 'noEndBuffer'>,
  rules: YardRules,
  spec: MarkSpec,
  rtg: Pick<RtgModelSpec, 'legClearM' | 'leg'> | null,
  dir: 1 | -1,
): YardMarkings {
  const out: YardMarkings = {
    lane: [],
    laneLine: [],
    plus: [],
    wheelTrack: [],
    buffer: [],
    arrow: [],
    imp: [],
    exp: [],
  };
  const hl = shape.lengthM / 2;
  const hw = shape.widthM / 2;
  // Its own frame: a built yard's shape carries its place in the world too.
  const local = { ...shape, center: { x: 0, z: 0 }, rotation: 0 };
  const layout = yardLayout(local, rules);
  const legacy = isLegacyYard(shape);
  // The first row's outer edge, in z (rows go toward -z from there).
  const rowsZ = layout.origin.z;
  if (legacy) {
    const laneM = Math.min(rules.equipmentLaneM, shape.widthM);
    out.lane.push(rect(-hl, hl, hw - laneM, hw));
    const w = spec.laneLineWidthM / 2;
    out.laneLine.push(rect(-hl, hl, hw - laneM - w, hw - laneM + w));
  }
  // Plus marks at the corners of the slot grid.
  if (layout.slots > 0) {
    const arm = spec.plus.armM;
    const pw = spec.plus.widthM / 2;
    for (let l = 0; l <= layout.lanes; l++) {
      const x = layout.origin.x + l * YARD_SLOT_LENGTH_M;
      for (let r = 0; r <= layout.rows; r++) {
        const z = rowsZ - r * YARD_ROW_WIDTH_M;
        // Cut at the block's edges: the corner pluses do not stick out of it.
        const cut = (x0: number, x1: number, z0: number, z1: number) =>
          rect(Math.max(x0, -hl), Math.min(x1, hl), Math.max(z0, -hw), Math.min(z1, hw));
        out.plus.push(cut(x - arm, x + arm, z - pw, z + pw), cut(x - pw, x + pw, z - arm, z + arm));
      }
    }
  }
  // Across from the rows: the truck line and the lane (truckLaneM wide, from the first row).
  const truckZ = rowsZ + rules.truckLineM;
  if (!legacy) {
    if (rtg) {
      const tracks = wheelTracks(rules, rtg);
      const farZ = rowsZ - layout.rows * YARD_ROW_WIDTH_M;
      out.wheelTrack.push(
        ...wheelTrack(-hl, hl, rowsZ + tracks.near.from, rowsZ + tracks.near.to, spec.wheelTrack),
        ...wheelTrack(-hl, hl, farZ - tracks.far.to, farZ - tracks.far.from, spec.wheelTrack),
      );
    }
    // The end buffers: over the rows' width, from the slots to the block's ends.
    const buffer = yardEndBufferM(shape, rules);
    if (buffer > 0 && layout.rows > 0) {
      const farZ = rowsZ - layout.rows * YARD_ROW_WIDTH_M;
      out.buffer.push(
        ...wheelTrack(-hl, -hl + buffer, farZ, rowsZ, spec.wheelTrack),
        ...wheelTrack(hl - buffer, hl, farZ, rowsZ, spec.wheelTrack),
      );
    }
  }
  // Arrows and letters in turn along the lane, an arrow first at the entry end.
  const laneM = legacy ? Math.min(rules.equipmentLaneM, rules.truckLaneM * 2) : rules.truckLaneM;
  const count = Math.max(2, Math.floor(shape.lengthM / (spec.arrow.spacingM / 2)));
  const step = Math.min(spec.arrow.spacingM / 2, shape.lengthM / count);
  const offset = (shape.lengthM - count * step) / 2;
  for (let i = 0; i < count; i++) {
    const x = -dir * (hl - offset - step * (i + 0.5));
    if (i % 2 === 0) {
      if (!legacy) out.arrow.push(...arrow(x, truckZ, dir, spec.arrow));
    } else {
      out.imp.push(...word(['I', 'M', 'P'], x, truckZ, dir, laneM, spec.letter));
      out.exp.push(...word(['E', 'X', 'P'], x, truckZ, dir, laneM, spec.letter));
    }
  }
  return out;
}

/** Flat polygons at height y as one geometry (face up), in one color when given (vertex colors). */
export function markGeometry(
  polys: readonly MarkPoly[],
  y: number,
  color?: number,
): THREE.BufferGeometry {
  const pos: number[] = [];
  for (const p of polys) {
    for (let i = 1; i + 1 < p.length; i++) {
      const tri = [p[0]!, p[i]!, p[i + 1]!];
      // Face up: counterclockwise seen from above (+y): in x-z that is clockwise in (x, z).
      const cross =
        (tri[1]![0] - tri[0]![0]) * (tri[2]![1] - tri[0]![1]) -
        (tri[1]![1] - tri[0]![1]) * (tri[2]![0] - tri[0]![0]);
      if (cross > 0) [tri[1], tri[2]] = [tri[2]!, tri[1]!];
      for (const [x, z] of tri) pos.push(x, y, z);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const normals = new Float32Array(pos.length);
  for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  return color === undefined ? geo : painted(geo, color);
}
