// The top that vehicles and machines stand on at a point (GDD 7.1): the
// built structure there (quay, trestle, yard block, road, gate, truck
// pool; shared/levels.ts driveTopY), the highest one where they overlap,
// or the flattened land beside them. Without it, wheels sank into the quay
// deck and the yard slab. No Three.js: tested in Node.
import { STRUCTURE_LEVELS, driveTopY } from '../shared/levels';
import { shapePieces } from '../shared/plan';
import type { Structure, Vec2 } from '../shared/types';

const CELL_M = 64;
const CELL_SPAN = 1024; // cells per side in the key: +-32 km around the origin

interface Piece {
  poly: Vec2[]; // convex, in order (either way round)
  top: number;
}

function cellKey(cx: number, cz: number): number {
  return (cx + CELL_SPAN / 2) * CELL_SPAN + (cz + CELL_SPAN / 2);
}

/** True when p lies inside (or on the edge of) the convex polygon. */
function insideConvex(poly: readonly Vec2[], x: number, z: number): boolean {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const cross = (b.x - a.x) * (z - a.z) - (b.z - a.z) * (x - a.x);
    if (Math.abs(cross) < 1e-9) continue;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

export class SurfaceIndex {
  private cells = new Map<number, Piece[]>();

  /** Replaces the structures (from the full state or a snapshot). */
  setStructures(list: readonly Structure[]): void {
    this.cells.clear();
    for (const s of list) {
      const top = driveTopY(s.type);
      if (top === null) continue;
      for (const poly of shapePieces(s)) {
        const piece = { poly, top };
        let minX = Infinity;
        let maxX = -Infinity;
        let minZ = Infinity;
        let maxZ = -Infinity;
        for (const p of poly) {
          minX = Math.min(minX, p.x);
          maxX = Math.max(maxX, p.x);
          minZ = Math.min(minZ, p.z);
          maxZ = Math.max(maxZ, p.z);
        }
        for (let cx = Math.floor(minX / CELL_M); cx <= Math.floor(maxX / CELL_M); cx++) {
          for (let cz = Math.floor(minZ / CELL_M); cz <= Math.floor(maxZ / CELL_M); cz++) {
            const key = cellKey(cx, cz);
            const cell = this.cells.get(key);
            if (cell) cell.push(piece);
            else this.cells.set(key, [piece]);
          }
        }
      }
    }
  }

  /** World height of what stands at (x, z): the top of the highest structure there, or the land. */
  topAt(x: number, z: number): number {
    let top: number = STRUCTURE_LEVELS.landY;
    const cell = this.cells.get(cellKey(Math.floor(x / CELL_M), Math.floor(z / CELL_M)));
    if (!cell) return top;
    for (const piece of cell) {
      if (piece.top > top && insideConvex(piece.poly, x, z)) top = piece.top;
    }
    return top;
  }
}
