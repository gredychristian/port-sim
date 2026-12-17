// Render layer: the plan of the design mode (GDD 4.5), drawn flat over the
// design view. Each object to build is a see-through blue area with an
// outline; red when it has a problem; orange outline when selected.
// A planned quay also shows its berthing front as a dark blue line; a
// planned yard block its drive lane, use-colored edge, and slot grid; a
// planned road its center line or one-way arrows; a planned gate its lanes.
// Structures to demolish are marked by the structures layer instead.
//
// The plan comes from ui/ through bridge/design.ts (setPlanPreview). The
// plan is small, so everything is rebuilt on each change.
import * as THREE from 'three';
import type { PlanPreview } from '../../bridge/design';
import { shapePolygon } from '../../shared/plan';
import type { BuildRules, MapPreset } from '../../shared/types';
import {
  QUAY_FRONT_COLOR,
  createRoadMarkMaterial,
  createYardMaterials,
  disposeYardMaterials,
  flatPolygon,
  gateLaneLines,
  quayFrontLine,
  roadMarkings,
  yardParts,
} from './structures';
import { LAND_HEIGHT_M } from './terrain';

const PREVIEW_Y_M = LAND_HEIGHT_M + 20; // above the structures and container stacks
const OK_COLOR = 0x2f7de1;
const PROBLEM_COLOR = 0xd64541;
const SELECTED_OUTLINE_COLOR = 0xe08a00;
const FILL_OPACITY = 0.35;

export interface BuildPreviewLayer {
  object: THREE.Group;
  setPreview(preview: PlanPreview): void;
  /** Map and rules, needed to find a planned quay's front. */
  setWorld(map: MapPreset | null, rules: BuildRules): void;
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
  const frontLine = new THREE.LineBasicMaterial({ color: QUAY_FRONT_COLOR });
  const yardMats = createYardMaterials({ seeThrough: true });
  const roadMarkMat = createRoadMarkMaterial();

  let parts: THREE.Object3D[] = [];
  let map: MapPreset | null = null;
  let rules: BuildRules | null = null;
  let last: PlanPreview | null = null;

  const clear = () => {
    for (const p of parts) {
      group.remove(p);
      p.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.Line) o.geometry.dispose();
      });
    }
    parts = [];
  };

  return {
    object: group,
    setWorld(m, r) {
      map = m;
      rules = r;
      if (last) this.setPreview(last);
    },
    setPreview(preview) {
      last = preview;
      clear();
      if (preview.guide) {
        const [a, b] = preview.guide;
        const geo = new THREE.BufferGeometry();
        geo.setAttribute(
          'position',
          new THREE.Float32BufferAttribute([a.x, PREVIEW_Y_M, a.z, b.x, PREVIEW_Y_M, b.z], 3),
        );
        const guide = new THREE.Line(geo, okLine);
        guide.renderOrder = 2;
        group.add(guide);
        parts.push(guide);
      }
      const problems = new Set(preview.problemKeys);
      for (const item of preview.items) {
        if (item.action !== 'build') continue;
        const poly = shapePolygon(item.shape);
        const bad = problems.has(item.key);

        const area = new THREE.Mesh(flatPolygon(poly, PREVIEW_Y_M), bad ? problemFill : okFill);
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

        if (item.shape.type === 'quay' && map && rules && !bad) {
          const front = quayFrontLine(item.shape, map, rules, PREVIEW_Y_M + 0.1, frontLine);
          front.visible = true;
          front.renderOrder = 3;
          group.add(front);
          parts.push(front);
        }
        if (item.shape.type === 'yardBlock' && rules) {
          const yard = yardParts(item.shape, rules.yard, PREVIEW_Y_M, yardMats).object;
          yard.traverse((o) => (o.renderOrder = 2));
          group.add(yard);
          parts.push(yard);
        }
        if (item.shape.type === 'road') {
          const marks = roadMarkings(item.shape, PREVIEW_Y_M + 0.08, roadMarkMat);
          marks.renderOrder = 2;
          group.add(marks);
          parts.push(marks);
        }
        if (item.shape.type === 'gate') {
          const lanes = gateLaneLines(item.shape, PREVIEW_Y_M + 0.08, roadMarkMat);
          lanes.renderOrder = 2;
          group.add(lanes);
          parts.push(lanes);
        }
      }
    },
    dispose() {
      clear();
      okFill.dispose();
      problemFill.dispose();
      okLine.dispose();
      problemLine.dispose();
      selectedLine.dispose();
      frontLine.dispose();
      roadMarkMat.dispose();
      disposeYardMaterials(yardMats);
    },
  };
}
