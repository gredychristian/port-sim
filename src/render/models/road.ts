// Model: a road (GDD 4.3.4 and 7.1, Task 38), straight or curved, as the
// player drew it. Sizes of the markings from structure-models.json,
// heights from structureLevels.ts. Built in world coordinates (a curved
// road is not a box that can be turned).
// - LOD0: dark grey asphalt; faded white paint: a dashed center line on a
//   two-way road, arrows pointing the way on a one-way road, a solid
//   double line in the middle of a four-lane road (RoadShape.lanes) with
//   dashes between the two lanes of each side, and a solid line along both
//   edges. No paint inside a junction (where three or more
//   road pieces meet, shared/roadGraph.ts junctionsOf): the junction stays
//   plain asphalt;
// - LOD1: the asphalt.
import * as THREE from 'three';
import { cumulative, pathOutline, pointAlong, roadPath } from '../../shared/road';
import type { Junction } from '../../shared/roadGraph';
import type { RoadShape, StructureModelsData, Vec2 } from '../../shared/types';
import { STRUCTURE_MODEL as C } from '../palette';
import { merge, painted, Surface } from './build';
import { PAINT_LIFT_M } from './quay';
import type { StructureModel } from './structureDetails';
import type { StructureLevels } from './structureLevels';

/** Markings stop this far past a junction's edge. */
const JUNCTION_MARGIN_M = 1;
/** Edge lines are cut in pieces this long, to leave out the ones in a junction. */
const EDGE_PIECE_M = 2;

/** A painted strip along the road: from t0 to t1 meters along it, u0 to u1 meters to its left. */
export interface RoadStrip {
  t0: number;
  t1: number;
  u0: number;
  u1: number;
}

/** A painted arrow: its tip t meters along the road (pointing the way to drive). */
export interface RoadArrow {
  tip: number;
}

/** Where the paint of a road goes (in meters along and across it). */
export interface RoadPaint {
  lengthM: number;
  strips: RoadStrip[];
  arrows: RoadArrow[];
}

/**
 * The paint of a road: its center dashes (two-way) or arrows (one-way),
 * and its edge lines, none inside a junction.
 */
export function roadPaint(
  s: RoadShape,
  spec: StructureModelsData['road'],
  junctions: readonly Junction[] = [],
): RoadPaint {
  const path = roadPath(s);
  const cum = cumulative(path);
  const length = cum[cum.length - 1]!;
  const clear = (...ts: number[]) =>
    ts.every((t) => {
      const p = pointAlong(path, cum, t).point;
      return junctions.every(
        (j) => Math.hypot(p.x - j.at.x, p.z - j.at.z) > j.radiusM + JUNCTION_MARGIN_M,
      );
    });
  const w = spec.markWidthM / 2;
  const strips: RoadStrip[] = [];
  const arrows: RoadArrow[] = [];
  /** The stretches outside the junctions, [from, to] meters along. */
  const runs = (): [number, number][] => {
    const out: [number, number][] = [];
    const pieces = Math.max(1, Math.ceil(length / EDGE_PIECE_M));
    const step = length / pieces;
    let start: number | null = null;
    for (let i = 0; i <= pieces; i++) {
      const ok = i < pieces && clear(i * step, (i + 0.5) * step, (i + 1) * step);
      if (ok && start === null) start = i * step;
      if (!ok && start !== null) {
        out.push([start, i * step]);
        start = null;
      }
    }
    return out;
  };
  const dashes = (u: number) => {
    for (let t = spec.gapM / 2; t < length; t += spec.dashM + spec.gapM) {
      const end = Math.min(t + spec.dashM, length);
      if (!clear(t, (t + end) / 2, end)) continue;
      strips.push({ t0: t, t1: end, u0: u - w, u1: u + w });
    }
  };
  if (s.lanes === 2 && !s.oneWay) {
    // The solid double line in the middle, and the lane dashes of each side.
    const { widthM, gapM } = spec.middle;
    for (const [t0, t1] of runs()) {
      strips.push({ t0, t1, u0: gapM / 2, u1: gapM / 2 + widthM });
      strips.push({ t0, t1, u0: -gapM / 2 - widthM, u1: -gapM / 2 });
    }
    for (const u of [-s.widthM / 4, s.widthM / 4]) dashes(u);
  } else if (s.oneWay) {
    const count = Math.max(1, Math.floor(length / spec.arrow.spacingM));
    const step = length / count;
    for (let i = 0; i < count; i++) {
      const tip = step * (i + 0.5) + spec.arrow.lengthM / 2;
      const tail = tip - spec.arrow.lengthM;
      if (tip > length || tail < 0 || !clear(tip, tail)) continue;
      arrows.push({ tip });
    }
  } else {
    dashes(0);
  }
  // Edge lines, in runs of pieces outside the junctions.
  const edge = s.widthM / 2 - spec.edgeInsetM - w;
  if (edge > 2 * w) {
    for (const [t0, t1] of runs()) {
      for (const u of [-edge, edge]) strips.push({ t0, t1, u0: u - w, u1: u + w });
    }
  }
  return { lengthM: length, strips, arrows };
}

/**
 * A slab along a polyline (a curved road): flat top at topY, slabM thick,
 * with side walls and end caps, faces pointing out (flat shading). Not
 * painted (the design view gives it its material).
 */
export function ribbonGeometry(
  path: readonly Vec2[],
  widthM: number,
  topY: number,
  slabM: number,
): THREE.BufferGeometry {
  const ring = pathOutline(path, widthM);
  const n = path.length;
  const right = ring.slice(0, n);
  const left = ring.slice(n).reverse();
  const bottomY = topY - slabM;
  const pos: number[] = [];
  const v = (p: Vec2, y: number) => new THREE.Vector3(p.x, y, p.z);
  // One triangle, turned so its face points toward `want`.
  const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, want: THREE.Vector3) => {
    const normal = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
    const [p, q] = normal.dot(want) >= 0 ? [b, c] : [c, b];
    pos.push(a.x, a.y, a.z, p.x, p.y, p.z, q.x, q.y, q.z);
  };
  const quad = (
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    d: THREE.Vector3,
    want: THREE.Vector3,
  ) => {
    tri(a, b, c, want);
    tri(a, c, d, want);
  };
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i + 1 < n; i++) {
    const [r0, r1, l0, l1] = [right[i]!, right[i + 1]!, left[i]!, left[i + 1]!];
    quad(v(r0, topY), v(r1, topY), v(l1, topY), v(l0, topY), up);
    const dir = new THREE.Vector3(path[i + 1]!.x - path[i]!.x, 0, path[i + 1]!.z - path[i]!.z);
    const outRight = new THREE.Vector3(-dir.z, 0, dir.x); // right of the direction
    quad(v(r0, bottomY), v(r1, bottomY), v(r1, topY), v(r0, topY), outRight);
    quad(v(l0, bottomY), v(l1, bottomY), v(l1, topY), v(l0, topY), outRight.clone().negate());
  }
  const capOf = (i: number, outward: THREE.Vector3) =>
    quad(
      v(right[i]!, bottomY),
      v(left[i]!, bottomY),
      v(left[i]!, topY),
      v(right[i]!, topY),
      outward,
    );
  const first = new THREE.Vector3(path[0]!.x - path[1]!.x, 0, path[0]!.z - path[1]!.z);
  const last = new THREE.Vector3(
    path[n - 1]!.x - path[n - 2]!.x,
    0,
    path[n - 1]!.z - path[n - 2]!.z,
  );
  capOf(0, first);
  capOf(n - 1, last);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

/** A road in world coordinates, its paint left out inside the junctions. */
export function buildRoadModel(
  s: RoadShape,
  junctions: readonly Junction[],
  spec: StructureModelsData,
  levels: StructureLevels,
): StructureModel {
  const path = roadPath(s);
  const cum = cumulative(path);
  const top = levels.roadTopY;
  const asphalt = () => painted(ribbonGeometry(path, s.widthM, top, levels.roadSlabM), C.asphalt);
  const paint = roadPaint(s, spec.road, junctions);
  const y = top + PAINT_LIFT_M;
  // A point t meters along the center line from A and u meters to its left.
  const at = (t: number, u: number): [number, number, number] => {
    const { point, dir } = pointAlong(path, cum, t);
    // Left of a direction (x, z) seen from above (north = -z) is (z, -x).
    return [point.x + dir.z * u, y, point.z - dir.x * u];
  };
  const surface = new Surface(C.paint);
  const up: [number, number, number] = [0, 1, 0];
  for (const st of paint.strips) {
    // Follow the curve: a quad between each two points on the way.
    const ts = [st.t0, ...cum.filter((c) => c > st.t0 && c < st.t1), st.t1];
    for (let i = 0; i + 1 < ts.length; i++) {
      surface.quad(
        at(ts[i]!, st.u0),
        at(ts[i + 1]!, st.u0),
        at(ts[i + 1]!, st.u1),
        at(ts[i]!, st.u1),
        up,
      );
    }
  }
  const a = spec.road.arrow;
  for (const { tip } of paint.arrows) {
    const neck = tip - a.headM;
    const shaft = spec.road.markWidthM * 1.5;
    surface.tri(at(tip, 0), at(neck, a.widthM / 2), at(neck, -a.widthM / 2), up);
    surface.quad(
      at(neck, shaft),
      at(tip - a.lengthM, shaft),
      at(tip - a.lengthM, -shaft),
      at(neck, -shaft),
      up,
    );
  }
  const parts = [asphalt()];
  if (paint.strips.length + paint.arrows.length > 0) parts.push(surface.geometry());
  return { lod0: merge(parts), lod1: merge([asphalt()]), details: [] };
}
