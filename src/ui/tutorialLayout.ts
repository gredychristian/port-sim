// The tutorial's example terminal (GDD 7.5.7.2, src/data/tutorial.json):
// the clicks of each object turned into the shapes the design mode's own
// drawing functions make from them (drawRect.ts, drawRoad.ts), so a player
// who clicks the numbered points gets exactly the example.
//
// The design mode shows, for the active build step, the example objects
// still to draw as dashed shapes with numbered click points (the next one
// pulses), and arrows on a one-way road. Roads are guided one stretch at a
// time (A to D). An example that overlaps something built or planned is
// hidden: the example is only a suggestion, the steps finish on their own
// conditions (ui/tutorial.ts).
//
// Pure: no React, no store, so it runs in the Node tests.
import { angleToDir } from '../shared/geometry';
import { shapePolygon, shapesClash } from '../shared/plan';
import { centerLine } from '../shared/roadGraph';
import { yardShapeSize } from '../shared/yard';
import type {
  BuildRules,
  CompassDir,
  MapPoint,
  StructureShape,
  TutorialLayout,
  Vec2,
} from '../shared/types';
import { rectFromPoints, rectFromSide, sideOf, snapYardWidth } from './drawRect';
import { fitRoadEnds, roadFromPoints } from './drawRoad';

/** The build steps with an example (ids of ui/tutorial.ts TUTORIAL_STEPS). */
export type ExampleStep = 'quay' | 'yards' | 'gate' | 'roads' | 'pool';

/** The design tool that draws an example object. */
export type ExampleTool = 'quay' | 'yardBlock' | 'gate' | 'road' | 'truckPool';

/** One example object: what to click, and what that draws. */
export interface ExampleObject {
  key: string; // quay, yard:0, yard:1, gate, road:A ... road:D, pool
  step: ExampleStep;
  tool: ExampleTool;
  clicks: Vec2[];
  /** One shape; a road stretch has one per two clicks in a row. */
  shapes: StructureShape[];
  road: { id: string; oneWay: boolean; widthM: number } | null;
  gateAngleDeg: number | null;
}

/** What each road stretch of the example does, for the step text. */
export const ROAD_STRETCH_TEXT: Record<string, string> = {
  A: 'Jalan dari dermaga ke persimpangan',
  B: 'Jalan satu arah memutari container yard',
  C: 'Jalan dari persimpangan ke gate',
  D: 'Jalan dari gate ke jalan kota',
};

/** A click this many screen pixels from a numbered point lands on it (GDD 7.5.7.2). */
export const EXAMPLE_SNAP_PX = 20;

/** Built or planned objects this close to an example (meters, every corner or end) are that example. */
const SAME_M = 2;

const COMPASS: Record<CompassDir, Vec2> = {
  east: { x: 1, z: 0 },
  west: { x: -1, z: 0 },
  north: { x: 0, z: -1 },
  south: { x: 0, z: 1 },
};

const pt = ([x, z]: MapPoint): Vec2 => ({ x, z });
const along = (p: Vec2, d: Vec2, k: number): Vec2 => ({ x: p.x + d.x * k, z: p.z + d.z * k });

/**
 * The example objects of a map, in drawing order. Rectangles are drawn as
 * the design mode draws them (drawRect.ts rectFromPoints; a container yard
 * through snapYardWidth, its size from yardShapeSize), the gate as one
 * placed away from any road end (drawRoad.ts gateAt), and the roads with
 * their ends fitted to the example's quay, yards, and pool (fitRoadEnds).
 */
export function exampleObjects(layout: TutorialLayout, rules: BuildRules): ExampleObject[] {
  const out: ExampleObject[] = [];
  const rect = (
    key: string,
    step: ExampleStep,
    tool: 'quay' | 'truckPool',
    clicks: [MapPoint, MapPoint, MapPoint],
  ) => {
    const [a, b, c] = clicks.map(pt) as [Vec2, Vec2, Vec2];
    const r = rectFromPoints(a, b, c);
    if (!r) return;
    out.push({
      key,
      step,
      tool,
      clicks: [a, b, c],
      shapes: [{ type: tool, ...r }],
      road: null,
      gateAngleDeg: null,
    });
  };

  rect('quay', 'quay', 'quay', layout.quay);

  const size = yardShapeSize(layout.yardSlots, layout.yardRows, rules.yard);
  layout.yards.forEach((y, i) => {
    const a = pt(y.start);
    const b = along(a, COMPASS[y.lengthDir], size.lengthM);
    const c = along(b, COMPASS[y.widthDir], size.widthM);
    // As ui/design.ts rectAt draws a container yard: whole rows and the truck lane.
    const raw = sideOf(a, b, c);
    const width = snapYardWidth(Math.abs(raw), rules.yard);
    const r = rectFromSide(a, b, Math.hypot(b.x - a.x, b.z - a.z), (raw < 0 ? -1 : 1) * width);
    if (!r) return;
    out.push({
      key: `yard:${i}`,
      step: 'yards',
      tool: 'yardBlock',
      clicks: [a, b, c],
      // A new container yard is for import (ui/design.ts NEW_YARD_USE); the player sets its use later.
      shapes: [{ type: 'yardBlock', ...r, use: 'import' }],
      road: null,
      gateAngleDeg: null,
    });
  });

  const gateCenter = pt(layout.gate.center);
  const gateRotation = normalize((layout.gate.angleDeg * Math.PI) / 180);
  out.push({
    key: 'gate',
    step: 'gate',
    tool: 'gate',
    clicks: [gateCenter],
    shapes: [
      {
        type: 'gate',
        center: gateCenter,
        rotation: gateRotation,
        lengthM: rules.gate.lengthM,
        widthM: rules.gate.widthM,
      },
    ],
    road: null,
    gateAngleDeg: layout.gate.angleDeg,
  });

  const pool = rectFromPoints(pt(layout.pool[0]), pt(layout.pool[1]), pt(layout.pool[2]));
  const outlines = out
    .flatMap((o) => o.shapes)
    .filter((s) => s.type === 'quay' || s.type === 'yardBlock')
    .map((s) => shapePolygon(s));
  if (pool) outlines.push(shapePolygon({ type: 'truckPool', ...pool }));

  for (const r of layout.roads) {
    const clicks = r.points.map(pt);
    const shapes: StructureShape[] = [];
    for (let i = 1; i < clicks.length; i++) {
      const [a, b] = fitRoadEnds(clicks[i - 1]!, clicks[i]!, layout.roadWidthM, outlines);
      const road = roadFromPoints(a, b, layout.roadWidthM, r.oneWay);
      if (road) shapes.push(road);
    }
    out.push({
      key: `road:${r.id}`,
      step: 'roads',
      tool: 'road',
      clicks,
      shapes,
      road: { id: r.id, oneWay: r.oneWay, widthM: layout.roadWidthM },
      gateAngleDeg: null,
    });
  }

  rect('pool', 'pool', 'truckPool', layout.pool);
  return out;
}

let cache: { layout: TutorialLayout; rules: BuildRules; objects: ExampleObject[] } | null = null;

/** exampleObjects, remembered for the last layout and rules (the cards ask on every render). */
export function exampleObjectsFor(layout: TutorialLayout, rules: BuildRules): ExampleObject[] {
  if (cache?.layout !== layout || cache.rules !== rules) {
    cache = { layout, rules, objects: exampleObjects(layout, rules) };
  }
  return cache.objects;
}

function normalize(angle: number): number {
  const a = angle % (2 * Math.PI);
  return a < 0 ? a + 2 * Math.PI : a + 0;
}

const near = (a: Vec2, b: Vec2, tol = SAME_M) => Math.hypot(a.x - b.x, a.z - b.z) <= tol;

/**
 * True when a built or planned shape is this example shape: the same type,
 * every corner near one of its corners (a rectangle drawn from the other
 * side counts too); a road by its ends, in its direction when one-way.
 */
export function sameAsExample(example: StructureShape, shape: StructureShape): boolean {
  if (example.type !== shape.type) return false;
  if (example.type === 'road' && shape.type === 'road') {
    if (example.oneWay !== shape.oneWay) return false;
    const [a, b] = centerLine(example);
    const [c, d] = centerLine(shape);
    return (near(a, c) && near(b, d)) || (!example.oneWay && near(a, d) && near(b, c));
  }
  const mine = shapePolygon(example);
  const theirs = shapePolygon(shape);
  return mine.every((p) => theirs.some((q) => near(p, q)));
}

const matched = (example: StructureShape, standing: readonly StructureShape[]) =>
  standing.some((s) => sameAsExample(example, s));

/** True when every shape of an example object is built or planned already. */
export function exampleDone(obj: ExampleObject, standing: readonly StructureShape[]): boolean {
  return obj.shapes.every((x) => matched(x, standing));
}

/**
 * True when an example object (its shapes still to draw) overlaps
 * something built or planned where the plan rules allow no overlap
 * (shared/plan.ts): it is hidden then.
 */
export function exampleBlocked(obj: ExampleObject, standing: readonly StructureShape[]): boolean {
  const others = standing.filter((s) => !obj.shapes.some((x) => sameAsExample(x, s)));
  return obj.shapes.some((x) => !matched(x, standing) && others.some((s) => shapesClash(x, s)));
}

/**
 * The example objects a build step shows now: those not drawn yet and not
 * blocked. Roads one stretch at a time, the first such stretch.
 */
export function stepExamples(
  step: string,
  objects: readonly ExampleObject[],
  standing: readonly StructureShape[],
): ExampleObject[] {
  const open = objects.filter(
    (o) => o.step === step && !exampleDone(o, standing) && !exampleBlocked(o, standing),
  );
  return step === 'roads' ? open.slice(0, 1) : open;
}

/** One numbered click point of the example on screen. */
export interface ExamplePoint {
  at: Vec2;
  n: number; // 1-based
  next: boolean; // the one to click now: it pulses
}

/** What the design view draws for the active step (bridge/design.ts ExampleView). */
export interface ExampleGuide {
  objects: ExampleObject[];
  /** Shapes still to draw: dashed, filled with the accent color. */
  shapes: StructureShape[];
  points: ExamplePoint[];
  /** A one-way road's direction: from, to (its center line, roads still to draw). */
  arrows: [Vec2, Vec2][];
}

/**
 * The next click of one example object, 0-based, given the clicks of the
 * drawing so far (draft): the click after the draft when the draft is on
 * the example's points; for a road stretch, after the roads of it drawn
 * already. null when the draft is somewhere else.
 */
export function nextClick(
  obj: ExampleObject,
  draft: readonly Vec2[],
  standing: readonly StructureShape[],
): number | null {
  if (obj.tool !== 'road') {
    const onIt = draft.every((p, i) => obj.clicks[i] && near(p, obj.clicks[i]!, 0.5));
    return onIt && draft.length < obj.clicks.length ? draft.length : null;
  }
  // The first road of the stretch not drawn yet starts at click k.
  const k = obj.shapes.findIndex((x) => !matched(x, standing));
  if (k < 0) return null;
  if (draft.length === 0) return k;
  return near(draft[0]!, centerLine(obj.shapes[k]!)[0], 0.5) ? k + 1 : null;
}

/** The guide of a build step: shapes, numbered points (the next one pulsing), one-way arrows. */
export function exampleGuide(
  step: string,
  objects: readonly ExampleObject[],
  standing: readonly StructureShape[],
  draft: readonly Vec2[],
): ExampleGuide | null {
  const shown = stepExamples(step, objects, standing);
  if (shown.length === 0) return null;
  // The object being drawn: the one the draft is on, else the first one.
  const nexts = shown.map((o) => nextClick(o, draft, standing));
  const current = draft.length > 0 ? nexts.findIndex((n) => n !== null && n > 0) : 0;
  const guide: ExampleGuide = { objects: shown, shapes: [], points: [], arrows: [] };
  shown.forEach((o, i) => {
    const left = o.shapes.filter((x) => !matched(x, standing));
    guide.shapes.push(...left);
    o.clicks.forEach((at, n) =>
      guide.points.push({ at, n: n + 1, next: i === current && nexts[i] === n }),
    );
    if (o.road?.oneWay) for (const x of left) guide.arrows.push(centerLine(x));
  });
  return guide;
}

/**
 * Where a click (or the cursor) at p lands: on a numbered point of the
 * guide within EXAMPLE_SNAP_PX on screen (mpp = meters per CSS pixel), the
 * next one first on a tie; else null (the other snaps apply).
 */
export function snapToExample(guide: ExampleGuide | null, p: Vec2, mpp: number): Vec2 | null {
  if (!guide) return null;
  const reach = EXAMPLE_SNAP_PX * mpp;
  let best: ExamplePoint | null = null;
  let bestD = Infinity;
  for (const q of guide.points) {
    const d = Math.hypot(q.at.x - p.x, q.at.z - p.z);
    if (d > reach) continue;
    if (d < bestD - 1e-9 || (Math.abs(d - bestD) <= 1e-9 && q.next && !best?.next)) {
      best = q;
      bestD = d;
    }
  }
  return best ? { ...best.at } : null;
}

/** The shapes "Gambarkan untuk saya" puts on the plan for a build step: what it shows, not drawn yet. */
export function exampleShapesToAdd(
  step: string,
  objects: readonly ExampleObject[],
  standing: readonly StructureShape[],
): StructureShape[] {
  return stepExamples(step, objects, standing).flatMap((o) =>
    o.shapes.filter((x) => !matched(x, standing)),
  );
}

/** The middle and size of some shapes (for the design view to show them). */
export function shapesBox(shapes: readonly StructureShape[]): { min: Vec2; max: Vec2 } | null {
  const pts = shapes.flatMap((s) => shapePolygon(s));
  if (pts.length === 0) return null;
  return {
    min: { x: Math.min(...pts.map((p) => p.x)), z: Math.min(...pts.map((p) => p.z)) },
    max: { x: Math.max(...pts.map((p) => p.x)), z: Math.max(...pts.map((p) => p.z)) },
  };
}

/** A point in the sea in front of the example quay (the side of its third click). */
export function exampleSeaPoint(layout: TutorialLayout, distanceM = 200): Vec2 {
  const [a, b, c] = layout.quay.map(pt) as [Vec2, Vec2, Vec2];
  const dir = angleToDir(Math.atan2(a.z - b.z, b.x - a.x) + Math.PI / 2); // left of A-B
  const sign = sideOf(a, b, c) < 0 ? -1 : 1;
  const mid = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
  // The far side of the quay, then on into the sea.
  const width = Math.abs(sideOf(a, b, c));
  return along(mid, { x: dir.x * sign, z: dir.z * sign }, width + distanceM);
}

/** Where the example's last road meets the city road. */
export function exampleCityPoint(layout: TutorialLayout): Vec2 | null {
  const last = layout.roads[layout.roads.length - 1];
  const p = last?.points[last.points.length - 1];
  return p ? pt(p) : null;
}
