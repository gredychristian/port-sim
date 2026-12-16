// Render layer: the plan of the design mode (GDD 4.5), drawn flat over the
// design view. Each object to build is a see-through blue area with an
// outline; red when it has a problem; orange outline when selected.
// Structures to demolish are marked by the structures layer instead.
//
// The plan comes from ui/ through bridge/design.ts (setPlanPreview). The
// plan is small, so everything is rebuilt on each change.
import * as THREE from 'three';
import type { PlanPreview } from '../../bridge/design';
import { shapePolygon } from '../../shared/plan';
import { LAND_HEIGHT_M } from './terrain';

const PREVIEW_Y_M = LAND_HEIGHT_M + 20; // above the structures and container stacks
const OK_COLOR = 0x2f7de1;
const PROBLEM_COLOR = 0xd64541;
const SELECTED_OUTLINE_COLOR = 0xe08a00;
const FILL_OPACITY = 0.35;

export interface BuildPreviewLayer {
  object: THREE.Group;
  setPreview(preview: PlanPreview): void;
  dispose(): void;
}

export function createBuildPreviewLayer(): BuildPreviewLayer {
  const group = new THREE.Group();
  group.name = 'build-preview';

  const fill = (color: number) =>
    new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: FILL_OPACITY,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
  const okFill = fill(OK_COLOR);
  const problemFill = fill(PROBLEM_COLOR);
  const okLine = new THREE.LineBasicMaterial({ color: OK_COLOR });
  const problemLine = new THREE.LineBasicMaterial({ color: PROBLEM_COLOR });
  const selectedLine = new THREE.LineBasicMaterial({ color: SELECTED_OUTLINE_COLOR });

  let parts: (THREE.Mesh | THREE.LineLoop)[] = [];

  const clear = () => {
    for (const p of parts) {
      group.remove(p);
      p.geometry.dispose();
    }
    parts = [];
  };

  return {
    object: group,
    setPreview(preview) {
      clear();
      const problems = new Set(preview.problemKeys);
      for (const item of preview.items) {
        if (item.action !== 'build') continue;
        const poly = shapePolygon(item.shape);
        const bad = problems.has(item.key);

        // ShapeGeometry lies in the XY plane: use (x, -z), then lay it flat.
        const shapeGeo = new THREE.ShapeGeometry(
          new THREE.Shape(poly.map((p) => new THREE.Vector2(p.x, -p.z))),
        );
        shapeGeo.rotateX(-Math.PI / 2);
        shapeGeo.translate(0, PREVIEW_Y_M, 0);
        const area = new THREE.Mesh(shapeGeo, bad ? problemFill : okFill);
        area.renderOrder = 1; // after the opaque world

        const lineGeo = new THREE.BufferGeometry();
        lineGeo.setAttribute(
          'position',
          new THREE.Float32BufferAttribute(
            poly.flatMap((p) => [p.x, PREVIEW_Y_M + 0.05, p.z]),
            3,
          ),
        );
        const lineMat =
          item.key === preview.selectedKey ? selectedLine : bad ? problemLine : okLine;
        const outline = new THREE.LineLoop(lineGeo, lineMat);
        outline.renderOrder = 2;

        group.add(area, outline);
        parts.push(area, outline);
      }
    },
    dispose() {
      clear();
      okFill.dispose();
      problemFill.dispose();
      okLine.dispose();
      problemLine.dispose();
      selectedLine.dispose();
    },
  };
}
