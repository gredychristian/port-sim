// The container model (render/models/container.ts) against its data
// (src/data/containers.json) and the yard placement (shared/geometry.ts).
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import containersJson from '../src/data/containers.json';
import linesJson from '../src/data/shipping-lines.json';
import {
  CONTAINER_HEIGHT_M,
  CONTAINER_LENGTH_M,
  CONTAINER_WIDTH_M,
  HIGH_CUBE_HEIGHT_M,
} from '../src/shared/geometry';
import type { ContainerSize, ContainerSpec, ShippingLinesData } from '../src/shared/types';
import { triangleCount } from '../src/render/models/build';
import { buildContainerModel } from '../src/render/models/container';

const spec: ContainerSpec = containersJson;
const lines: ShippingLinesData = linesJson;
const CM = 0.01;

/** Sizes requested in the asset brief: length x width x height in meters. */
const EXPECTED: Record<ContainerSize, [number, number, number]> = {
  20: [6.058, 2.438, 2.591],
  40: [12.192, 2.438, 2.591],
};

function size(geometry: THREE.BufferGeometry): THREE.Vector3 {
  geometry.computeBoundingBox();
  return geometry.boundingBox!.getSize(new THREE.Vector3());
}

describe('container model', () => {
  for (const s of [20, 40] as const) {
    const model = buildContainerModel(spec, s);
    const [l, w, h] = EXPECTED[s];

    for (const lod of ['lod0', 'lod1'] as const) {
      it(`${s} ft ${lod}: bounding box ${l} x ${w} x ${h} m, within 1 cm`, () => {
        const box = size(model[lod]);
        expect(Math.abs(box.x - l)).toBeLessThan(CM);
        expect(Math.abs(box.z - w)).toBeLessThan(CM);
        expect(Math.abs(box.y - h)).toBeLessThan(CM);
      });

      it(`${s} ft ${lod}: pivot in the middle of the bottom`, () => {
        const b = model[lod].boundingBox!;
        expect(b.min.y).toBeCloseTo(0, 6);
        expect(b.min.x + b.max.x).toBeCloseTo(0, 6);
        expect(b.min.z + b.max.z).toBeCloseTo(0, 6);
      });
    }

    it(`${s} ft: vertex colors and flat normals, no uv`, () => {
      for (const g of [model.lod0, model.lod1]) {
        expect(g.getAttribute('color')).toBeDefined();
        expect(g.getAttribute('normal')).toBeDefined();
        expect(g.getAttribute('uv')).toBeUndefined();
      }
    });

    it(`${s} ft: the near model has details, the far one is a low box`, () => {
      expect(triangleCount(model.lod1)).toBe(44);
      expect(triangleCount(model.lod0)).toBeGreaterThan(300);
      expect(triangleCount(model.lod0)).toBeLessThan(1000); // 20 000 in a yard (GDD 8.2)
    });
  }

  it('the data matches the sizes the yard places containers with', () => {
    expect(spec.lengthM[20]).toBe(CONTAINER_LENGTH_M[20]);
    expect(spec.lengthM[40]).toBe(CONTAINER_LENGTH_M[40]);
    expect(spec.widthM).toBe(CONTAINER_WIDTH_M);
    expect(spec.heightM).toBe(CONTAINER_HEIGHT_M);
    expect(spec.highCubeHeightM).toBe(HIGH_CUBE_HEIGHT_M);
  });

  it('6 to 8 shipping lines, each with its own muted color', () => {
    expect(lines.lines.length).toBeGreaterThanOrEqual(6);
    expect(lines.lines.length).toBeLessThanOrEqual(8);
    const colors = new Set(lines.lines.map((l) => l.color));
    expect(colors.size).toBe(lines.lines.length);
    for (const line of lines.lines) {
      const hsl = new THREE.Color(line.color).getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace);
      expect(hsl.s, line.id).toBeLessThan(0.45); // dull, not colorful (GDD 7.1)
    }
  });
});
