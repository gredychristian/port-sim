// Helpers for the procedural low-poly models (docs/architecture.md,
// "Model 3D prosedural"): simple shapes with one vertex color each,
// merged into one geometry per LOD with mergeGeometries, so a model is one
// draw call and fits in an InstancedMesh.
//
// Every part is made non-indexed with flat normals (one normal per
// triangle), position + normal + color only: no uv, there are no textures.
// The colors are brightness factors from palette.ts; the instance color
// (for a container: its line color) is multiplied with them.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { NO_TINT } from '../palette';

/** What every model file returns: a near and a far geometry, and the moving parts if any. */
export interface ModelLods {
  lod0: THREE.BufferGeometry; // near: the details that show at normal camera distance
  lod1: THREE.BufferGeometry; // far: the silhouette only
  parts?: Record<string, THREE.Object3D>;
}

export type Vec3 = readonly [number, number, number];

/** Number of triangles of a geometry. */
export function triangleCount(geometry: THREE.BufferGeometry): number {
  const n = geometry.index ? geometry.index.count : geometry.getAttribute('position').count;
  return n / 3;
}

/** The six faces of a box, to leave out the ones nobody sees. */
export type BoxFace = 'px' | 'nx' | 'py' | 'ny' | 'pz' | 'nz';

/**
 * Collects flat-shaded triangles of one color. Each face is given with a
 * direction that points out of the model: the triangle is turned to face
 * it, so the winding never has to be worked out by hand.
 */
export class Surface {
  private positions: number[] = [];

  constructor(private readonly color: number) {}

  tri(a: Vec3, b: Vec3, c: Vec3, out: Vec3): this {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const facing = nx * out[0] + ny * out[1] + nz * out[2] >= 0;
    this.positions.push(...a, ...(facing ? b : c), ...(facing ? c : b));
    return this;
  }

  /** A flat quad, corners in order around it. */
  quad(a: Vec3, b: Vec3, c: Vec3, d: Vec3, out: Vec3): this {
    return this.tri(a, b, c, out).tri(a, c, d, out);
  }

  /** An axis-aligned box from min to max corner, without the faces in skip. */
  box(min: Vec3, max: Vec3, skip: readonly BoxFace[] = []): this {
    const [x0, y0, z0] = min;
    const [x1, y1, z1] = max;
    const faces: [BoxFace, Vec3, Vec3, Vec3, Vec3, Vec3][] = [
      ['px', [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1], [1, 0, 0]],
      ['nx', [x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [-1, 0, 0]],
      ['py', [x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [0, 1, 0]],
      ['ny', [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0]],
      ['pz', [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1]],
      ['nz', [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [0, 0, -1]],
    ];
    for (const [face, a, b, c, d, out] of faces) {
      if (!skip.includes(face)) this.quad(a, b, c, d, out);
    }
    return this;
  }

  geometry(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.computeVertexNormals(); // non-indexed: one flat normal per triangle
    return painted(geometry, this.color);
  }
}

/**
 * Prepares a Three.js shape (BoxGeometry, CylinderGeometry, ...) for
 * merging: non-indexed, no uv, one color on every vertex.
 */
export function painted(geometry: THREE.BufferGeometry, color: number): THREE.BufferGeometry {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  if (g !== geometry) geometry.dispose();
  g.deleteAttribute('uv');
  const c = new THREE.Color(color); // linear, like the shader expects
  const n = g.getAttribute('position').count;
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

/** An upright cylinder (low-poly, no caps) from y0 to y1, centered on (x, z). */
export function uprightCylinder(
  radius: number,
  y0: number,
  y1: number,
  x: number,
  z: number,
  color: number,
  segments = 6,
): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(radius, radius, y1 - y0, segments, 1, true);
  g.translate(x, (y0 + y1) / 2, z);
  return painted(g, color);
}

/** Merges the parts into one geometry (and frees them), with its bounds computed. */
export function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts, false);
  if (!merged) throw new Error('mergeGeometries gagal: atribut bagian model tidak sama.');
  for (const p of parts) p.dispose();
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

/**
 * A box with bevelled edges (a far LOD): the six faces pulled in by bevel,
 * a slanted strip along each edge, and a small triangle at each corner.
 * 44 triangles. Spans x -sx/2..sx/2, y 0..sy, z -sz/2..sz/2.
 */
export function bevelBox(
  sx: number,
  sy: number,
  sz: number,
  bevel: number,
  color: number,
): THREE.BufferGeometry {
  const half = [sx / 2, sy / 2, sz / 2];
  const s = new Surface(color);
  const vec = (v: readonly number[]): Vec3 => [v[0] ?? 0, v[1] ?? 0, v[2] ?? 0];
  // Point on the face of axis k at the corner given by signs (-1 or 1 per
  // axis), pulled in by bevel along the other two axes. y starts at 0.
  const point = (k: number, signs: readonly number[]): Vec3 => {
    const v = signs.map((sign, a) => sign * (a === k ? half[a]! : half[a]! - bevel));
    return [v[0]!, v[1]! + half[1]!, v[2]!];
  };
  // signs with only the given axes kept: the outward direction of a face or edge.
  const only = (signs: readonly number[], axes: number[]): Vec3 =>
    vec(signs.map((sign, a) => (axes.includes(a) ? sign : 0)));
  const SIGNS = [-1, 1];
  const corners: number[][] = [];
  for (const x of SIGNS) for (const y of SIGNS) for (const z of SIGNS) corners.push([x, y, z]);

  // Faces: the four corners of each face, in order around it.
  for (let k = 0; k < 3; k++) {
    const [a, b] = [0, 1, 2].filter((axis) => axis !== k) as [number, number];
    for (const sk of SIGNS) {
      const at = (sa: number, sb: number) => {
        const signs = [0, 0, 0];
        signs[k] = sk;
        signs[a] = sa;
        signs[b] = sb;
        return point(k, signs);
      };
      const out = [0, 0, 0];
      out[k] = sk;
      s.quad(at(-1, -1), at(1, -1), at(1, 1), at(-1, 1), vec(out));
    }
  }
  // Edge strips between the faces of axes k and m, along the third axis.
  for (let k = 0; k < 3; k++) {
    for (let m = k + 1; m < 3; m++) {
      const along = 3 - k - m;
      for (const sk of SIGNS) {
        for (const sm of SIGNS) {
          const at = (sAlong: number, face: number) => {
            const signs = [0, 0, 0];
            signs[k] = sk;
            signs[m] = sm;
            signs[along] = sAlong;
            return point(face, signs);
          };
          const out = [0, 0, 0];
          out[k] = sk;
          out[m] = sm;
          s.quad(at(-1, k), at(1, k), at(1, m), at(-1, m), vec(out));
        }
      }
    }
  }
  // Corner triangles.
  for (const c of corners) s.tri(point(0, c), point(1, c), point(2, c), only(c, [0, 1, 2]));
  const g = s.geometry();
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/** Material for the models: white, so the vertex colors and the instance color show as they are. */
export function modelMaterial(): THREE.MeshLambertMaterial {
  return new THREE.MeshLambertMaterial({ color: NO_TINT, vertexColors: true });
}

/** A group holding a near and a far object, named for the LOD switch (lod0, lod1). */
export function lodPair(name: string, near: THREE.Object3D, far: THREE.Object3D): THREE.Group {
  const g = new THREE.Group();
  g.name = name;
  near.name = 'lod0';
  far.name = 'lod1';
  g.add(near, far);
  return g;
}

/** A box of one color from min to max corner. */
export function colorBox(min: Vec3, max: Vec3, color: number): THREE.BufferGeometry {
  return new Surface(color).box(min, max).geometry();
}

/** A square beam from a to b (any direction), t thick. */
export function beam(a: Vec3, b: Vec3, t: number, color: number): THREE.BufferGeometry {
  const dir = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const len = dir.length();
  const g = new THREE.BoxGeometry(len, t, t);
  g.applyQuaternion(
    new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), dir.normalize()),
  );
  g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  return painted(g, color);
}

/** A tyre with its rim (axle across, along z), standing on the ground at x, z. */
export function tyre(
  x: number,
  z: number,
  diameter: number,
  width: number,
  tyreColor: number,
  rimColor: number,
  near: boolean,
): THREE.BufferGeometry[] {
  const t = new THREE.CylinderGeometry(diameter / 2, diameter / 2, width, near ? 10 : 6);
  t.rotateX(Math.PI / 2);
  t.translate(x, diameter / 2, z);
  const parts = [painted(t, tyreColor)];
  if (near) {
    const rim = new THREE.CylinderGeometry(diameter / 4, diameter / 4, width + 0.04, 6);
    rim.rotateX(Math.PI / 2);
    rim.translate(x, diameter / 2, z);
    parts.push(painted(rim, rimColor));
  }
  return parts;
}
