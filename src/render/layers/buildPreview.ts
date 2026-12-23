// Render layer: the plan of the design mode (GDD 4.5), drawn flat over the
// design view. Each object to build is a see-through blue area with an
// outline; red when it has a problem; orange outline when selected.
// A planned quay also shows its berthing front as a dark blue line; a
// planned yard block its marks (its truck lane, plus marks, wheel tracks,
// arrows the way its trucks will drive, IMP or EXP: its boxes show while it
// is drawn); a
// planned road its center line or one-way arrows (stopping at junctions);
// a planned gate its lanes. The line being drawn (a rectangle's first
// side, a curved road's bend) is a thin blue line, and the lines a side
// lined up with are dashed. Structures to demolish are marked by the
// structures layer instead.
//
// The plan comes from ui/ through bridge/design.ts (setPlanPreview). The
// plan is small, so everything is rebuilt on each change.
import * as THREE from 'three';
import type { PlanPreview } from '../../bridge/design';
import { shapePolygon } from '../../shared/plan';
import type { BuildRules, EquipmentItem, GameMap, StructureModelsData } from '../../shared/types';
import {
  QUAY_FRONT_COLOR,
  createRoadMarkMaterial,
  createYardMaterials,
  disposeYardMaterials,
  flatPolygon,
  gateLaneLines,
  quayFrontLine,
  roadMarkings,
  rtgForRows,
  yardParts,
} from './structures';
import { LAND_HEIGHT_M } from './terrain';
import { MARK } from '../palette';

const PREVIEW_Y_M = LAND_HEIGHT_M + 20; // above the structures and container stacks
const OK_COLOR = MARK.ok;
const PROBLEM_COLOR = MARK.problem;
const SELECTED_OUTLINE_COLOR = MARK.selected;
const SNAP_GUIDE_COLOR = MARK.snapGuide; // dashed lines a side lined up with
const FILL_OPACITY = 0.35;

export interface BuildPreviewLayer {
  object: THREE.Group;
  setPreview(preview: PlanPreview): void;
  /**
   * Map and rules, needed to find a planned quay's front; the structure
   * models and the equipment catalog for a planned yard's marks.
   */
  setWorld(
    map: GameMap | null,
    rules: BuildRules,
    spec?: StructureModelsData | null,
    equipment?: readonly EquipmentItem[],
  ): void;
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
  const dashedLine = new THREE.LineDashedMaterial({
    color: SNAP_GUIDE_COLOR,
    dashSize: 4,
    gapSize: 3,
    depthTest: false,
  });
  const frontLine = new THREE.LineBasicMaterial({ color: QUAY_FRONT_COLOR });
  const yardMats = createYardMaterials({ seeThrough: true });
  const roadMarkMat = createRoadMarkMaterial();

  let parts: THREE.Object3D[] = [];
  let map: GameMap | null = null;
  let rules: BuildRules | null = null;
  let spec: StructureModelsData | null = null;
  let equipment: readonly EquipmentItem[] = [];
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
    setWorld(m, r, sm, e) {
      map = m;
      rules = r;
      spec = sm ?? null;
      equipment = e ?? [];
      if (last) this.setPreview(last);
    },
    setPreview(preview) {
      last = preview;
      clear();
      if (preview.guide && preview.guide.length >= 2) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute(
          'position',
          new THREE.Float32BufferAttribute(
            preview.guide.flatMap((p) => [p.x, PREVIEW_Y_M, p.z]),
            3,
          ),
        );
        const guide = new THREE.Line(geo, okLine);
        guide.renderOrder = 2;
        group.add(guide);
        parts.push(guide);
      }
      dashedLine.dashSize = preview.dashM;
      dashedLine.gapSize = preview.dashM * 0.75;
      for (const [a, b] of preview.guides) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute(
          'position',
          new THREE.Float32BufferAttribute(
            [a.x, PREVIEW_Y_M + 0.2, a.z, b.x, PREVIEW_Y_M + 0.2, b.z],
            3,
          ),
        );
        const line = new THREE.Line(geo, dashedLine);
        line.computeLineDistances();
        line.renderOrder = 4;
        group.add(line);
        parts.push(line);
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
          const dir = preview.yardDirs.find(([k]) => k === item.key)?.[1] ?? 1;
          const rtg = rtgForRows(equipment, item.shape, rules);
          const yard = yardParts(item.shape, rules.yard, PREVIEW_Y_M, yardMats, spec, {
            dir,
            rtg,
          }).object;
          yard.traverse((o) => (o.renderOrder = 2));
          group.add(yard);
          parts.push(yard);
        }
        if (item.shape.type === 'road') {
          const marks = roadMarkings(
            item.shape,
            PREVIEW_Y_M + 0.08,
            roadMarkMat,
            preview.junctions,
          );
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
      dashedLine.dispose();
      frontLine.dispose();
      roadMarkMat.dispose();
      disposeYardMaterials(yardMats);
    },
  };
}
