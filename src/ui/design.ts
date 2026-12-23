// Design mode actions (GDD 4.5, docs/architecture.md section 4).
//
// The plan lives in the Zustand store. This file changes it (draw, place,
// select, remove, demolish, cancel, approve), checks it with the pure
// functions of shared/plan.ts for an instant preview, and hands render/
// what to draw through bridge/design.ts. Only Setujui (approvePlan) talks
// to the sim.
//
// Quays, trestles, and yard blocks are drawn as rectangles with three
// clicks (drawRect.ts). The rectangle being drawn (the draft) follows the
// cursor and is checked like a plan object, under the key DRAFT_KEY.
// A new yard block (container yard) is for import (NEW_YARD_USE); the
// player sets its use later in the 3D view (ui/panels/YardPanel.tsx).
//
// Roads are drawn end to end with two clicks each (straight), or three
// (curved: start, bend point, end), and gates placed with one click
// (drawRoad.ts). The road or gate under the cursor is the draft too.
// Places no road reaches after the plan are warned about (path warnings,
// shared/roadGraph.ts): they do not stop the plan.
//
// Resize: with the select tool, a selected quay or container yard (built
// or planned) shows a handle in the middle of each side. Click a handle,
// move the cursor, click again: that side moves (whole meters), the
// opposite side stays. A built one gets a resize item on the plan (cost
// or refund, shared/plan.ts); a planned one simply changes. While a side
// moves, and while the sides of a new rectangle are drawn, the side snaps
// onto the line of a parallel side nearby, shown dashed (edgeSnap.ts).
// Before the first click, the corner under the cursor snaps onto the line
// of a side nearby (or where two such lines cross), shown the same way.
//
// Tutorial (GDD 7.5.12, ./tutorialLayout.ts): while the active build step
// shows its example (store exampleStep), a click or the cursor within
// EXAMPLE_SNAP_PX of a numbered point lands exactly on it, before every
// other snap, and drawExampleForMe puts the example on the plan.
import { useEffect } from 'react';
import {
  isDesignMode,
  onDesignPointer,
  setDesignMode,
  setPlanPreview,
  type DesignPointer,
} from '../bridge/design';
import { sendCommand } from '../bridge/simClient';
import { pathProblemText } from './flowCheck';
import { quayInfo, type QuayInfo } from '../shared/berth';
import { angleToDir, pointInPolygon } from '../shared/geometry';
import { KIND_LABEL } from '../shared/naming';
import {
  RESIZABLE,
  checkPlan,
  resizeCost,
  resizedShape,
  shapeCost,
  shapePolygon,
  type Plan,
  type PlanCheck,
  type PlanItem,
} from '../shared/plan';
import {
  buildRoadNetwork,
  junctionsOf,
  yardLane,
  mapHasCityRoads,
  centerLine,
  pathProblems,
  type PathProblem,
  type PathProblemReason,
  type RoadGraph,
} from '../shared/roadGraph';
import type {
  ContainerFlow,
  RectShape,
  Structure,
  StructureShape,
  StructureType,
  Vec2,
} from '../shared/types';
import { isLegacyYard, yardLayout, type YardLayout } from '../shared/yard';
import {
  MIN_SIDE_M,
  leftOf,
  normalizeAngle,
  rectFromPoints,
  rectFromSide,
  snapYardLength,
  snapYardWidth,
  sideOf,
  snapDirection,
  snapEnd,
  snapPoint,
  type AngleSnap,
} from './drawRect';
import {
  fitRoadEnds,
  gateAt,
  rayToSnap,
  roadEndsOf,
  roadFromPoints,
  roadPathsOf,
  snapRadiusM,
  snapRoadPoint,
  type MoreSnapTargets,
} from './drawRoad';
import { segmentsOf, snapEdgeOffset, snapPointToEdges, type SnapSegment } from './edgeSnap';
import {
  exampleGuide,
  exampleObjectsFor,
  exampleShapesToAdd,
  snapToExample,
  type ExampleGuide,
  type ExampleObject,
} from './tutorialLayout';
import {
  useGameStore,
  type AngleMode,
  type GameState,
  type PlanTool,
  type Resizing,
} from './store';

/** Size of the test box placed with one click. A UI default, not a game rule. */
export const TEST_BOX_SIZE = { lengthM: 100, widthM: 60 } as const;

/** Plan key of the rectangle being drawn. Real plan keys start at 1. */
export const DRAFT_KEY = -1;

export { pathProblemText };

/** Rotation step of the gate (key R), degrees. */
export const GATE_TURN_DEG = 15;

const FLOW_LABELS: Record<ContainerFlow, string> = { import: 'Impor', export: 'Ekspor' };

/** Name of a yard block use for the player. */
export function flowLabel(use: ContainerFlow): string {
  return FLOW_LABELS[use];
}

/** Name of a shape (or shape type) for the player. */
export function shapeLabel(shape: StructureShape | StructureType): string {
  return KIND_LABEL[typeof shape === 'string' ? shape : shape.type];
}

type DrawTool = 'quay' | 'trestle' | 'yardBlock' | 'truckPool';

/** Tools that draw a rectangle with three clicks. */
export function isDrawTool(tool: PlanTool): tool is DrawTool {
  return tool === 'quay' || tool === 'trestle' || tool === 'yardBlock' || tool === 'truckPool';
}

/** Use of a new container yard; the player changes it in the 3D view. */
export const NEW_YARD_USE: ContainerFlow = 'import';

function shapeOf(tool: DrawTool, rect: RectShape): StructureShape {
  return tool === 'yardBlock'
    ? { type: tool, ...rect, use: NEW_YARD_USE }
    : { type: tool, ...rect };
}

/** Tools that follow the cursor with a draft. */
function hasDraft(tool: PlanTool): boolean {
  return isDrawTool(tool) || tool === 'road' || tool === 'gate';
}

/** The structures that stand after the plan: built ones not demolished, with their new size. */
function keptStructures(s: GameState): Structure[] {
  return s.structures
    .filter((x) => !isMarkedForDemolish(s, x.id))
    .map((x) => {
      const item = resizeItemOf(s, x.id);
      return item ? ({ ...resizedShape(x, item.rect), id: x.id } as Structure) : x;
    });
}

/** The resize item of a built structure on the plan, if any. */
function resizeItemOf(s: GameState, structureId: number) {
  return s.plan.items.find(
    (i): i is Extract<PlanItem, { action: 'resize' }> =>
      i.action === 'resize' && i.structureId === structureId,
  );
}

/** Everything that stands after the plan: kept structures and the planned objects. */
function standingShapes(s: GameState): StructureShape[] {
  const planned = s.plan.items.flatMap((i) => (i.action === 'build' ? [i.shape] : []));
  return [...keptStructures(s), ...planned];
}

/** Ends that a road or gate may snap to: of the kept roads and gates, and those on the plan. */
function snapEnds(s: GameState) {
  return roadEndsOf(standingShapes(s));
}

/** Kept and planned roads, outlines of container yards and quays, and trestles: road snap targets. */
function moreSnapTargets(s: GameState): MoreSnapTargets & { outlines: Vec2[][] } {
  const shapes = standingShapes(s);
  return {
    roads: roadPathsOf(shapes),
    outlines: shapes
      .filter((x) => x.type === 'yardBlock' || x.type === 'quay' || x.type === 'truckPool')
      .map((x) => shapePolygon(x)),
    trestles: shapes.flatMap((x) => {
      if (x.type !== 'trestle') return [];
      const [a, b] = centerLine(x);
      return [{ a, b, widthM: x.widthM }];
    }),
  };
}

/** The road from a to b (curved toward bend), its ends fitted to the yards and quays they touch. */
function roadBetween(s: GameState, a: Vec2, b: Vec2, bend?: Vec2) {
  const [fa, fb] = fitRoadEnds(a, b, s.roadWidthM, moreSnapTargets(s).outlines, bend);
  return roadFromPoints(fa, fb, s.roadWidthM, s.roadOneWay, bend, s.roadLanes);
}

/** Sides of everything that stands after the plan, but `skip` (what is being resized). */
function edgeSegments(s: GameState, skip?: Resizing['target']): SnapSegment[] {
  const kept = keptStructures(s).filter((x) => !(skip?.kind === 'structure' && skip.id === x.id));
  const planned = s.plan.items.flatMap((i) =>
    i.action === 'build' && !(skip?.kind === 'item' && skip.key === i.key) ? [i.shape] : [],
  );
  return segmentsOf([...kept, ...planned].map((x) => shapePolygon(x)));
}

/** Where the side of a rectangle being drawn snaps (edgeSnap.ts), with its dashed guide. */
function edgeSnapFor(
  s: GameState,
  origin: Vec2,
  dir: Vec2,
  normal: Vec2,
  offset: number,
  span: [number, number],
  skip?: Resizing['target'],
) {
  return snapEdgeOffset(
    origin,
    dir,
    normal,
    offset,
    span,
    edgeSegments(s, skip),
    snapRadiusM(s.hoverMpp),
  );
}

/**
 * Corner A of a rectangle for a cursor at p, before the first click:
 * lined up with the line (or the corner of two lines) of the sides
 * nearby, else whole meters.
 */
function rectStartPoint(
  s: GameState,
  p: Vec2,
): { at: Vec2; guides: [Vec2, Vec2][]; example?: boolean } {
  const example = exampleSnapOf(s, p);
  if (example) return { at: example, guides: [], example: true };
  const snap = snapPointToEdges(p, edgeSegments(s), snapRadiusM(s.hoverMpp));
  return snap.guides.length > 0 ? snap : { at: snapPoint(p), guides: [] };
}

/**
 * End B of a rectangle's first side for a cursor at p: the angle snap,
 * then its length snapped to line up with a side across it nearby.
 */
function rectEndPoint(s: GameState, a: Vec2, p: Vec2): { at: Vec2; guide: [Vec2, Vec2] | null } {
  const example = exampleSnapOf(s, p);
  if (example && Math.hypot(example.x - a.x, example.z - a.z) >= MIN_SIDE_M)
    return { at: example, guide: null };
  const b = snapEnd(a, p, angleSnapOf(s));
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  if (len < MIN_SIDE_M) return { at: b, guide: null };
  const dir = { x: (b.x - a.x) / len, z: (b.z - a.z) / len };
  if (s.planTool === 'yardBlock' && s.buildRules) {
    // Whole slots, at least one, and the end buffers (GDD 4.3.3): no lining up with other sides.
    const slotted = snapYardLength(len, s.buildRules.yard);
    return { at: { x: a.x + dir.x * slotted, z: a.z + dir.z * slotted }, guide: null };
  }
  const across = leftOf(a, b);
  const snap = edgeSnapFor(s, a, across, dir, len, [0, 0]);
  if (!snap.guide) return { at: b, guide: null };
  return { at: { x: a.x + dir.x * snap.offset, z: a.z + dir.z * snap.offset }, guide: snap.guide };
}

/**
 * The rectangle on side A-B for a cursor at p: its width in whole meters,
 * or snapped to line up with a parallel side nearby.
 */
function rectAt(s: GameState, a: Vec2, b: Vec2, cursor: Vec2) {
  // On a numbered point of the tutorial's example: that point, and its width as it is.
  const example = exampleSnapOf(s, cursor);
  const p = example ?? cursor;
  const lengthM = Math.hypot(b.x - a.x, b.z - a.z);
  const raw = sideOf(a, b, p);
  const sign = raw < 0 ? -1 : 1;
  if (s.planTool === 'yardBlock' && s.buildRules) {
    // Whole rows plus the truck lane, held to minRows..maxRows (GDD 4.3.3).
    const width = snapYardWidth(Math.abs(raw), s.buildRules.yard);
    return { rect: rectFromSide(a, b, lengthM, sign * width), guide: null };
  }
  if (example) return { rect: rectFromPoints(a, b, example), guide: null };
  const left = leftOf(a, b);
  const normal = { x: left.x * sign, z: left.z * sign };
  const dir = { x: (b.x - a.x) / lengthM, z: (b.z - a.z) / lengthM };
  const snap = edgeSnapFor(s, a, dir, normal, Math.abs(raw), [0, lengthM]);
  if (!snap.guide) return { rect: rectFromPoints(a, b, p), guide: null };
  return { rect: rectFromSide(a, b, lengthM, sign * snap.offset), guide: snap.guide };
}

/**
 * Where a road end goes for a cursor at `at`: snapped to a road end, a
 * container yard or quay outline, a trestle, or a city road, or else
 * whole meters (and, for end B, the angle snap from A).
 */
function roadPoint(s: GameState, at: Vec2, from?: Vec2): { at: Vec2; snapped: boolean } {
  const example = exampleSnapOf(s, at);
  if (example) return { at: example, snapped: true };
  const snap = snapRoadPoint(
    at,
    snapEnds(s),
    s.map?.roads ?? [],
    snapRadiusM(s.hoverMpp),
    moreSnapTargets(s),
  );
  if (!from) return snap ? { at: snap.at, snapped: true } : { at: snapPoint(at), snapped: false };
  const angleSnap = angleSnapOf(s, from);
  // A road or gate end is joined exactly; free angles take the snap point as it is.
  if (snap && (snap.kind === 'end' || angleSnap.kind === 'free'))
    return { at: snap.at, snapped: true };
  if (snap) {
    // Keep the snapped direction up to where it meets the yard, quay, trestle, or city road.
    const hit = rayToSnap(from, snapDirection(from, at, angleSnap), snap);
    if (hit) return { at: hit, snapped: true };
  }
  return { at: snapEnd(from, at, angleSnap), snapped: false };
}

function gateShapeAt(s: GameState, at: Vec2) {
  if (!s.buildRules) return null;
  const angle = (s.gateAngleDeg * Math.PI) / 180;
  const example = exampleSnapOf(s, at);
  if (example) {
    const { lengthM, widthM } = s.buildRules.gate;
    return {
      type: 'gate' as const,
      center: example,
      rotation: normalizeAngle(angle),
      lengthM,
      widthM,
    };
  }
  return gateAt(at, angle, s.buildRules.gate, snapEnds(s), snapRadiusM(s.hoverMpp));
}

/**
 * How a side or road from `from` snaps its direction. A road starting on a
 * road or gate end also snaps to going straight on from it (15 degree steps).
 */
function angleSnapOf(s: GameState, from?: Vec2): AngleSnap {
  if (s.angleMode === 'fixed') return { kind: 'fixed', angle: (s.fixedAngleDeg * Math.PI) / 180 };
  if (s.angleMode === 'free') return { kind: 'free' };
  const end = from
    ? snapEnds(s).find((e) => Math.hypot(e.at.x - from.x, e.at.z - from.z) < 1e-6)
    : undefined;
  return end ? { kind: 'step', prefer: end.outward } : { kind: 'step' };
}

// ---- Resize (moving a side of a quay or container yard) ----

/** Unit vectors along a rectangle (its rotation) and to its left. */
function axesOf(r: RectShape): { along: Vec2; left: Vec2 } {
  return { along: angleToDir(r.rotation), left: angleToDir(r.rotation + Math.PI / 2) };
}

/** Direction out of a rectangle through one of its sides (Resizing.edge), and that side's half size. */
function edgeFrame(r: RectShape, edge: Resizing['edge']) {
  const { along, left } = axesOf(r);
  const axis = edge < 2 ? along : left;
  const sign = edge % 2 === 0 ? 1 : -1;
  return {
    out: { x: axis.x * sign, z: axis.z * sign }, // out of the rectangle through the side
    side: edge < 2 ? left : along, // along the side
    half: edge < 2 ? r.lengthM / 2 : r.widthM / 2, // center to the side
    other: edge < 2 ? r.widthM : r.lengthM, // length of the side
  };
}

/** Middles of the four sides, in Resizing.edge order: where the handles are. */
export function sideHandles(r: RectShape): Vec2[] {
  return ([0, 1, 2, 3] as const).map((edge) => {
    const f = edgeFrame(r, edge);
    return { x: r.center.x + f.out.x * f.half, z: r.center.z + f.out.z * f.half };
  });
}

/**
 * The shape a resize target has now: a planned quay or yard, or a built
 * one (with the size the plan already gives it). undefined when it cannot
 * be resized (another type, gone, or to be demolished).
 */
function resizableShape(s: GameState, target: Resizing['target']): StructureShape | undefined {
  if (target.kind === 'item') {
    const item = s.plan.items.find((i) => i.key === target.key);
    return item?.action === 'build' && RESIZABLE.includes(item.shape.type) ? item.shape : undefined;
  }
  const built = keptStructures(s).find((x) => x.id === target.id);
  // An old container yard, or one without end buffers, keeps its size (shared/plan.ts
  // LEGACY_YARD_RESIZE, NO_BUFFER_YARD_RESIZE).
  if (built?.type === 'yardBlock' && (isLegacyYard(built) || built.noEndBuffer)) return undefined;
  return built && RESIZABLE.includes(built.type) ? built : undefined;
}

/** The selected thing as a resize target, when it can be resized. */
function selectedResizable(
  s: GameState,
): { target: Resizing['target']; shape: StructureShape } | null {
  const sel = s.planSelection;
  if (!sel || s.planTool !== 'select') return null;
  const target: Resizing['target'] =
    sel.kind === 'item' ? { kind: 'item', key: sel.key } : { kind: 'structure', id: sel.id };
  const shape = resizableShape(s, target);
  return shape ? { target, shape } : null;
}

/**
 * The new rectangle while a side follows the cursor: the opposite side
 * stays, the moving side goes to the cursor (whole meters), or lines up
 * with a parallel side nearby (with a dashed guide). null when the target
 * is gone.
 */
function resizeAt(
  s: GameState,
  r: Resizing,
  cursor: Vec2,
): { rect: RectShape; guides: [Vec2, Vec2][] } | null {
  const shape = resizableShape(s, r.target);
  if (!shape) return null;
  const f = edgeFrame(shape, r.edge);
  // The middle of the side that stays.
  const origin = { x: shape.center.x - f.out.x * f.half, z: shape.center.z - f.out.z * f.half };
  const raw = (cursor.x - origin.x) * f.out.x + (cursor.z - origin.z) * f.out.z;
  if (shape.type === 'yardBlock' && s.buildRules) {
    // A container yard: whole slots along, whole rows across (GDD 4.5.5).
    const size =
      r.edge < 2 ? snapYardLength(raw, s.buildRules.yard) : snapYardWidth(raw, s.buildRules.yard);
    return {
      rect: {
        center: { x: origin.x + (f.out.x * size) / 2, z: origin.z + (f.out.z * size) / 2 },
        rotation: shape.rotation,
        lengthM: r.edge < 2 ? size : shape.lengthM,
        widthM: r.edge < 2 ? shape.widthM : size,
      },
      guides: [],
    };
  }
  const snap = edgeSnapFor(s, origin, f.side, f.out, raw, [-f.other / 2, f.other / 2], r.target);
  const size = Math.max(MIN_SIDE_M, snap.guide ? snap.offset : Math.round(raw));
  const rect: RectShape = {
    center: { x: origin.x + (f.out.x * size) / 2, z: origin.z + (f.out.z * size) / 2 },
    rotation: shape.rotation,
    lengthM: r.edge < 2 ? size : shape.lengthM,
    widthM: r.edge < 2 ? shape.widthM : size,
  };
  return { rect, guides: snap.guide && size === snap.offset ? [snap.guide] : [] };
}

/** True when two rectangles are the same (to float rounding). */
function sameRect(a: RectShape, b: RectShape): boolean {
  const eq = (x: number, y: number) => Math.abs(x - y) < 1e-6;
  return (
    eq(a.center.x, b.center.x) &&
    eq(a.center.z, b.center.z) &&
    eq(a.rotation, b.rotation) &&
    eq(a.lengthM, b.lengthM) &&
    eq(a.widthM, b.widthM)
  );
}

// ---- Derived values (memoized: same inputs, same answer object) ----

/** Remembers the last answer of f for the same inputs (compared with ===). */
function memo<T>(inputsOf: (s: GameState) => unknown[], f: (s: GameState) => T) {
  let last: unknown[] | null = null;
  let value: T;
  return (s: GameState): T => {
    const inputs = inputsOf(s);
    if (last && inputs.every((v, i) => v === last![i])) return value;
    last = inputs;
    value = f(s);
    return value;
  };
}

function check(s: GameState, plan: Plan): PlanCheck | null {
  if (!s.buildRules) return null;
  return checkPlan(plan, {
    money: s.mode === 'sandbox' ? Number.POSITIVE_INFINITY : s.money,
    structures: s.structures,
    map: s.map,
    rules: s.buildRules,
  });
}

/** The plan checked against the world as the UI knows it. null before the sim has started. */
export const planCheckOf = memo(
  (s) => [s.plan, s.money, s.mode, s.structures, s.map, s.buildRules],
  (s) => check(s, s.plan),
);

/** React hook: the current plan check. */
export function usePlanCheck(): PlanCheck | null {
  return useGameStore(planCheckOf);
}

/**
 * What is being drawn: the rectangle (once two corners are set) or the
 * first side as a line; the road from its first end (and bend) to the
 * cursor; the gate under the cursor; or the new size of a quay or yard
 * whose side is being moved (resize). guide = thin line of the drawing
 * (a first side, or a road's bend); guides = dashed lines a side lined
 * up with; snap = where a road end snapped to.
 */
export interface Draft {
  shape: StructureShape | null;
  guide: Vec2[] | null;
  guides: [Vec2, Vec2][];
  snap: Vec2 | null;
  resize: { target: Resizing['target']; rect: RectShape } | null;
}

const NO_DRAFT: Draft = { shape: null, guide: null, guides: [], snap: null, resize: null };

/** A draft with only these fields set. */
function draft(fields: Partial<Draft>): Draft {
  return { ...NO_DRAFT, ...fields };
}

export const draftOf = memo(
  (s) => [
    s.planTool,
    s.draftPoints,
    s.resizing,
    s.hover,
    s.hoverMpp,
    s.angleMode,
    s.fixedAngleDeg,
    s.roadWidthM,
    s.roadOneWay,
    s.roadLanes,
    s.roadCurve,
    s.gateAngleDeg,
    s.plan,
    s.structures,
    s.map,
    s.buildRules,
    s.exampleStep,
    s.tutorialLayout,
  ],
  (s): Draft => {
    const tool = s.planTool;
    const [a, b] = s.draftPoints;
    if (!s.hover) return NO_DRAFT;
    if (s.resizing) {
      const r = resizeAt(s, s.resizing, s.hover);
      return r
        ? draft({ resize: { target: s.resizing.target, rect: r.rect }, guides: r.guides })
        : NO_DRAFT;
    }
    if (tool === 'gate') return draft({ shape: gateShapeAt(s, s.hover) });
    if (tool === 'road') {
      if (s.roadCurve && a && !b) {
        // Curved road, second click: the bend point.
        return draft({ guide: [a, snapEnd(a, s.hover, angleSnapOf(s, a))] });
      }
      const from = s.roadCurve ? b : a;
      const end = roadPoint(s, s.hover, from);
      const snap = end.snapped ? end.at : null;
      if (!a) return draft({ snap });
      if (s.roadCurve && b) {
        return draft({ shape: roadBetween(s, a, end.at, b), guide: [a, b, end.at], snap });
      }
      return draft({ shape: roadBetween(s, a, end.at), snap });
    }
    if (!isDrawTool(tool)) return NO_DRAFT;
    if (!a) {
      // Before the first click: where corner A would go, and what it lines up with.
      const start = rectStartPoint(s, s.hover);
      return start.guides.length > 0 || start.example
        ? draft({ snap: start.at, guides: start.guides })
        : NO_DRAFT;
    }
    if (!b) {
      const end = rectEndPoint(s, a, s.hover);
      return draft({ guide: [a, end.at], guides: end.guide ? [end.guide] : [] });
    }
    const { rect, guide } = rectAt(s, a, b, s.hover);
    return rect
      ? draft({ shape: shapeOf(tool, rect), guides: guide ? [guide] : [] })
      : draft({ guide: [a, b] });
  },
);

/** The plan with the draft in it: a new object, or the new size of the one being resized. */
export const previewPlanOf = memo(
  (s) => [s.plan, draftOf(s)],
  (s): Plan => {
    const d = draftOf(s);
    if (d.resize) {
      const { target, rect } = d.resize;
      if (target.kind === 'item') {
        return {
          items: s.plan.items.map((i) =>
            i.key === target.key && i.action === 'build'
              ? { ...i, shape: resizedShape(i.shape, rect) }
              : i,
          ),
        };
      }
      const existing = resizeItemOf(s, target.id);
      const item: PlanItem = {
        key: existing?.key ?? DRAFT_KEY,
        action: 'resize',
        structureId: target.id,
        rect,
      };
      return existing
        ? { items: s.plan.items.map((i) => (i === existing ? item : i)) }
        : { items: [...s.plan.items, item] };
    }
    if (d.shape) {
      return { items: [...s.plan.items, { key: DRAFT_KEY, action: 'build', shape: d.shape }] };
    }
    return s.plan;
  },
);

/** The plan plus the draft, checked together: what the preview shows. */
export const previewCheckOf = memo(
  (s) => [planCheckOf(s), previewPlanOf(s)],
  (s) => {
    const plan = previewPlanOf(s);
    return plan === s.plan ? planCheckOf(s) : check(s, plan);
  },
);

/** Names a path target: a built structure, or a plan object (or the draft, DRAFT_KEY). */
export type PathTag = { kind: 'structure'; id: number } | { kind: 'item'; key: number };

/**
 * Places no road would reach after the plan, the draft included: the
 * same check the sim makes after Setujui (shared/roadGraph.ts).
 */
/** What stands after the plan with the draft, named for the path warnings. */
const previewTargetsOf = memo(
  (s) => [s.structures, previewPlanOf(s)],
  (s) => targetsAfter(s, previewPlanOf(s)),
);

/** What stands after a plan, named for the path warnings. */
function targetsAfter(s: GameState, plan: Plan): { tag: PathTag; shape: StructureShape }[] {
  const demolished = new Set(
    plan.items.flatMap((i) => (i.action === 'demolish' ? [i.structureId] : [])),
  );
  const targets: { tag: PathTag; shape: StructureShape }[] = [];
  for (const x of s.structures) {
    if (demolished.has(x.id)) continue;
    const item = plan.items.find((i) => i.action === 'resize' && i.structureId === x.id);
    targets.push({
      tag: { kind: 'structure', id: x.id },
      shape: item?.action === 'resize' ? resizedShape(x, item.rect) : x,
    });
  }
  for (const item of plan.items) {
    if (item.action === 'build') {
      targets.push({ tag: { kind: 'item', key: item.key }, shape: item.shape });
    }
  }
  return targets;
}

/**
 * Quays, container yards, and gates no road would reach after the plan
 * (without the draft): the tutorial's road step is done once there are none
 * (GDD 7.5.7.2). A truck pool is left out: it comes in the next step.
 */
export const planPathProblemCountOf = memo(
  (s) => [s.structures, s.plan, s.map, s.buildRules],
  (s): number => {
    const rules = s.buildRules;
    if (!rules) return 0;
    const all = targetsAfter(s, s.plan);
    const targets = all.filter(
      (t) => t.shape.type === 'quay' || t.shape.type === 'yardBlock' || t.shape.type === 'gate',
    );
    const graph = buildRoadNetwork(
      all.map((t) => t.shape),
      s.map,
      rules.road,
    );
    return pathProblems(graph, targets, mapHasCityRoads(s.map), rules.road.joinToleranceM).length;
  },
);

// ---- The tutorial's example (GDD 7.5.12) ----

/** The example terminal of this map, drawn with the design mode's functions (none without data). */
export const exampleObjectsOf = memo(
  (s) => [s.tutorialLayout, s.buildRules],
  (s): ExampleObject[] =>
    s.tutorialLayout && s.buildRules ? exampleObjectsFor(s.tutorialLayout, s.buildRules) : [],
);

/** What the active build step shows of the example, or null (tutorial off, another step, no data). */
export const exampleGuideOf = memo(
  (s) => [s.exampleStep, exampleObjectsOf(s), s.plan, s.structures, s.draftPoints],
  (s): ExampleGuide | null =>
    s.exampleStep
      ? exampleGuide(s.exampleStep, exampleObjectsOf(s), standingShapes(s), s.draftPoints)
      : null,
);

/** A numbered example point within reach of p on screen, or null. */
function exampleSnapOf(s: GameState, p: Vec2): Vec2 | null {
  return snapToExample(exampleGuideOf(s), p, s.hoverMpp);
}

/**
 * "Gambarkan untuk saya": the example objects the active step shows go on
 * the plan, as if drawn. The player still presses Setujui.
 */
export function drawExampleForMe(): void {
  const s = get();
  if (!s.exampleStep) return;
  const shapes = exampleShapesToAdd(s.exampleStep, exampleObjectsOf(s), standingShapes(s));
  if (shapes.length === 0) return;
  const items: PlanItem[] = shapes.map((shape) => ({ key: nextKey++, action: 'build', shape }));
  set((st) => ({
    plan: { items: [...st.plan.items, ...items] },
    planSelection: { kind: 'item', key: items[items.length - 1]!.key },
    draftPoints: [],
    resizing: null,
    planMessage: null,
  }));
}

/** The road graph after the plan with the draft (for the warnings and the junctions). */
const previewGraphOf = memo(
  (s) => [previewTargetsOf(s), s.map, s.buildRules],
  (s): RoadGraph | null => {
    const rules = s.buildRules;
    if (!rules) return null;
    return buildRoadNetwork(
      previewTargetsOf(s).map((t) => t.shape),
      s.map,
      rules.road,
    );
  },
);

const junctionsPreviewOf = memo(
  (s) => [previewGraphOf(s)],
  (s) => {
    const graph = previewGraphOf(s);
    return graph ? junctionsOf(graph) : [];
  },
);

export const previewPathProblemsOf = memo(
  (s) => [previewGraphOf(s), previewTargetsOf(s)],
  (s): PathProblem<PathTag>[] => {
    const rules = s.buildRules;
    const graph = previewGraphOf(s);
    if (!rules || !graph) return [];
    return pathProblems(
      graph,
      previewTargetsOf(s),
      mapHasCityRoads(s.map),
      rules.road.joinToleranceM,
    );
  },
);

/** Why ships cannot reach a built quay (the sim's sea warnings), or null. */
function seaProblemOf(s: GameState, structureId: number): string | null {
  const warning = s.seaWarnings.find((w) => w.quayId === structureId);
  if (!warning) return null;
  if (warning.narrow) {
    const min = s.buildRules?.quayMinWidthM ?? 0;
    return `Dermaga ini lebih sempit dari ${min} m (aturan lama): kapal baru tidak bisa sandar. Lebarkan dengan menarik sisi daratnya.`;
  }
  return 'Kapal tidak bisa mencapai dermaga ini dari laut lepas: jalur airnya tertutup daratan atau terlalu sempit.';
}

/** The path problem of one target after the plan, if any. */
function pathProblemOf(s: GameState, tag: PathTag): PathProblemReason | null {
  const found = previewPathProblemsOf(s).find((p) =>
    p.tag.kind === 'structure'
      ? tag.kind === 'structure' && p.tag.id === tag.id
      : tag.kind === 'item' && p.tag.key === tag.key,
  );
  return found?.reason ?? null;
}

/** What the panel tells about one object: the draft, or the selected one. */
export interface FocusInfo {
  title: string;
  shape: StructureShape;
  cost: number;
  problem: string | null;
  pathProblem: string | null; // no road reaches it after the plan (a warning)
  seaProblem: string | null; // a built quay ships cannot reach from the map edge (from the sim)
  quay: QuayInfo | null; // the front and the largest ship, for a quay on a map
  yard: YardInfo | null;
}

/** Slot grid and use of a yard block. */
export interface YardInfo {
  layout: YardLayout;
  use: ContainerFlow; // set in the 3D view (YardPanel)
  legacy: boolean; // an old yard with the 15 m drive lane: it cannot be resized
}

export const focusInfoOf = memo(
  (s) => [
    draftOf(s),
    previewPlanOf(s),
    previewCheckOf(s),
    previewPathProblemsOf(s),
    s.planSelection,
    s.plan,
    s.structures,
    s.shipClasses,
    s.seaWarnings,
    s.map,
  ],
  (s): FocusInfo | null => {
    const draft = draftOf(s).shape;
    const sel = s.planSelection;
    let title: string;
    let shape: StructureShape | undefined;
    let key: number | null = null;
    let tag: PathTag;
    const rules = s.buildRules;
    // A built structure with a new size on the plan (or being resized now).
    const sid = sel?.kind === 'structure' ? sel.id : null;
    const resize =
      sid === null
        ? undefined
        : previewPlanOf(s).items.find(
            (i): i is Extract<PlanItem, { action: 'resize' }> =>
              i.action === 'resize' && i.structureId === sid,
          );
    if (resize) {
      const built = s.structures.find((x) => x.id === resize.structureId);
      if (!built) return null;
      shape = resizedShape(built, resize.rect);
      title = `${built.name} (ubah ukuran)`;
      const tagged: PathTag = { kind: 'structure', id: built.id };
      const path = pathProblemOf(s, tagged);
      return {
        title,
        shape,
        cost: rules ? resizeCost(built, resize.rect, rules.buildCost) : 0,
        problem: previewCheckOf(s)?.issues.find((i) => i.key === resize.key)?.reason ?? null,
        pathProblem: path ? pathProblemText(path) : null,
        seaProblem: seaProblemOf(s, built.id),
        quay:
          shape.type === 'quay' && s.map && rules
            ? quayInfo(shape, s.map, rules.berth, s.shipClasses)
            : null,
        yard:
          shape.type === 'yardBlock' && rules
            ? { layout: yardLayout(shape, rules.yard), use: shape.use, legacy: isLegacyYard(shape) }
            : null,
      };
    }
    if (draft) {
      title = `${shapeLabel(draft)} (sedang digambar)`;
      shape = draft;
      key = DRAFT_KEY;
      tag = { kind: 'item', key };
    } else if (sel?.kind === 'item') {
      const item = previewPlanOf(s).items.find((i) => i.key === sel.key);
      if (item?.action !== 'build') return null;
      title = `${shapeLabel(item.shape)} (rencana)`;
      shape = item.shape;
      key = item.key;
      tag = sel;
    } else if (sel?.kind === 'structure') {
      const standing = s.structures.find((x) => x.id === sel.id);
      if (!standing) return null;
      shape = standing;
      title = `${standing.name} (sudah dibangun)`;
      tag = sel;
    } else {
      return null;
    }
    const path = pathProblemOf(s, tag);
    return {
      title,
      shape,
      cost: rules && key !== null ? shapeCost(shape, rules.buildCost) : 0,
      problem:
        key === null
          ? null
          : (previewCheckOf(s)?.issues.find((i) => i.key === key)?.reason ?? null),
      pathProblem: path ? pathProblemText(path) : null,
      seaProblem: sel?.kind === 'structure' && !draft ? seaProblemOf(s, sel.id) : null,
      quay:
        shape.type === 'quay' && s.map && rules
          ? quayInfo(shape, s.map, rules.berth, s.shipClasses)
          : null,
      yard:
        shape.type === 'yardBlock' && rules
          ? {
              layout: yardLayout(shape, rules.yard),
              use: shape.use,
              legacy: isLegacyYard(shape),
            }
          : null,
    };
  },
);

// ---- Actions ----

let nextKey = 1;

const set = useGameStore.setState;
const get = useGameStore.getState;

export function toggleDesignMode(): void {
  // No design mode on the new game screen, or after a lost game.
  const { newGameOpen, gameOver } = useGameStore.getState();
  if (!isDesignMode() && (newGameOpen || gameOver)) return;
  setDesignMode(!isDesignMode());
}

export function setPlanTool(planTool: PlanTool): void {
  set({ planTool, draftPoints: [], resizing: null });
}

/** Straight (two clicks) or curved (three clicks) roads. */
export function setRoadCurve(roadCurve: boolean): void {
  set({ roadCurve, draftPoints: [] });
}

export function setAngleMode(angleMode: AngleMode): void {
  set({ angleMode });
}

export function setFixedAngleDeg(fixedAngleDeg: number): void {
  if (Number.isFinite(fixedAngleDeg)) set({ fixedAngleDeg });
}

/** Width of the next road drawn (whole meters). */
export function setRoadWidth(widthM: number): void {
  if (Number.isFinite(widthM)) set({ roadWidthM: Math.round(widthM) });
}

/** One lane each way (false) or one-way (true) for the next road drawn. */
export function setRoadOneWay(roadOneWay: boolean): void {
  set({ roadOneWay, roadLanes: 1 });
}

/** The next road drawn has four lanes, two each way: at least as wide as that needs. */
export function setRoadFourLane(): void {
  const s = get();
  const min = s.buildRules?.road.fourLaneMinWidthM ?? 0;
  set({ roadOneWay: false, roadLanes: 2, roadWidthM: Math.max(s.roadWidthM, min) });
}

/** Turn of the next gate placed, in degrees. */
export function setGateAngleDeg(deg: number): void {
  if (!Number.isFinite(deg)) return;
  const turned = (normalizeAngle((deg * Math.PI) / 180) * 180) / Math.PI;
  set({ gateAngleDeg: Math.round(turned * 1000) / 1000 });
}

/** R: turns the next gate by GATE_TURN_DEG. */
export function turnGate(): void {
  setGateAngleDeg(get().gateAngleDeg + GATE_TURN_DEG);
}

/**
 * Selects a plan item from the list. Demolishing a structure or changing
 * its use selects the structure itself, so the panel shows its numbers.
 */
export function selectPlanItem(key: number): void {
  const item = get().plan.items.find((i) => i.key === key);
  set({
    planSelection:
      item && item.action !== 'build'
        ? { kind: 'structure', id: item.structureId }
        : { kind: 'item', key },
    planTool: 'select',
    draftPoints: [],
  });
}

function addItem(item: PlanItem): void {
  set((s) => ({ plan: { items: [...s.plan.items, item] }, planMessage: null }));
}

/** Puts a test box on the plan, centered on a ground point. */
function placeTestBox(at: Vec2): void {
  const key = nextKey++;
  addItem({
    key,
    action: 'build',
    shape: { type: 'testBox', center: at, rotation: 0, ...TEST_BOX_SIZE },
  });
  set({ planSelection: { kind: 'item', key } });
}

/** One click of the three-click rectangle (drawRect.ts). */
function drawClick(tool: DrawTool, at: Vec2): void {
  const s = get();
  const [a, b] = s.draftPoints;
  if (!a) {
    set({ draftPoints: [rectStartPoint(s, at).at] });
  } else if (!b) {
    const end = rectEndPoint(s, a, at).at;
    if (Math.hypot(end.x - a.x, end.z - a.z) < MIN_SIDE_M) return;
    set({ draftPoints: [a, end] });
  } else {
    const rect = rectAt(s, a, b, at).rect;
    if (!rect) return;
    const key = nextKey++;
    addItem({ key, action: 'build', shape: shapeOf(tool, rect) });
    // Stay in the tool, ready for the next one; show this one's numbers.
    set({ draftPoints: [], planSelection: { kind: 'item', key } });
  }
}

/**
 * One click of the road tool: sets end A (and, for a curved road, then
 * the bend point), or ends the road at B and puts it on the plan. The
 * next road starts at B (right click stops).
 */
function roadClick(at: Vec2): void {
  const s = get();
  const [a, bend] = s.draftPoints;
  if (!a) {
    set({ draftPoints: [roadPoint(s, at).at] });
    return;
  }
  if (s.roadCurve && !bend) {
    const c = snapEnd(a, at, angleSnapOf(s, a));
    if (Math.hypot(c.x - a.x, c.z - a.z) < MIN_SIDE_M) return;
    set({ draftPoints: [a, c] });
    return;
  }
  const end = roadPoint(s, at, s.roadCurve ? bend : a);
  const shape = roadBetween(s, a, end.at, s.roadCurve ? bend : undefined);
  if (!shape) return;
  const key = nextKey++;
  addItem({ key, action: 'build', shape });
  // The next road starts where this one really ends (pulled back from a yard or quay).
  set({ draftPoints: [centerLine(shape)[1]], planSelection: { kind: 'item', key } });
}

/** One click of the gate tool: puts a gate on the plan. */
function gateClick(at: Vec2): void {
  const shape = gateShapeAt(get(), at);
  if (!shape) return;
  const key = nextKey++;
  addItem({ key, action: 'build', shape });
  set({ planSelection: { kind: 'item', key } });
}

/** Grabs a side of the selected quay or yard when the click is on its handle. True if grabbed. */
function grabHandle(at: Vec2): boolean {
  const s = get();
  const found = selectedResizable(s);
  if (!found) return false;
  const reach = snapRadiusM(s.hoverMpp);
  const edge = sideHandles(found.shape).findIndex(
    (h) => Math.hypot(h.x - at.x, h.z - at.z) <= reach,
  );
  if (edge < 0) return false;
  set({ resizing: { target: found.target, edge: edge as Resizing['edge'] }, hover: at });
  return true;
}

/**
 * The second click of a resize: the new size goes on the plan. A built
 * structure gets (or changes) its resize item, removed again when the size
 * is back to the built one; a planned object simply changes.
 */
function finishResize(at: Vec2): void {
  const s = get();
  const r = s.resizing;
  if (!r) return;
  const next = resizeAt(s, r, at);
  set({ resizing: null });
  if (!next) return;
  const { target } = r;
  if (target.kind === 'item') {
    set((st) => ({
      plan: {
        items: st.plan.items.map((i) =>
          i.key === target.key && i.action === 'build'
            ? { ...i, shape: resizedShape(i.shape, next.rect) }
            : i,
        ),
      },
      planMessage: null,
    }));
    return;
  }
  const built = s.structures.find((x) => x.id === target.id);
  if (!built) return;
  const existing = resizeItemOf(s, target.id);
  const others = s.plan.items.filter((i) => i !== existing);
  if (sameRect(built, next.rect)) {
    set({ plan: { items: others }, planMessage: null });
    return;
  }
  const item: PlanItem = {
    key: existing?.key ?? nextKey++,
    action: 'resize',
    structureId: target.id,
    rect: next.rect,
  };
  set({
    plan: {
      items: existing ? s.plan.items.map((i) => (i === existing ? item : i)) : [...others, item],
    },
    planMessage: null,
  });
}

/** Selects the topmost thing under a ground point: a plan object first, then a structure. */
function selectAt(at: Vec2): void {
  if (grabHandle(at)) return;
  const s = get();
  const builds = s.plan.items.filter((i) => i.action === 'build');
  for (let i = builds.length - 1; i >= 0; i--) {
    const item = builds[i]!;
    if (pointInPolygon(at, shapePolygon(item.shape))) {
      set({ planSelection: { kind: 'item', key: item.key } });
      return;
    }
  }
  // Built structures (with the size the plan gives them): the last built
  // is on top (a quay over its trestle).
  const hit = [...s.structures].reverse().find((x) => {
    const item = resizeItemOf(s, x.id);
    return pointInPolygon(at, shapePolygon(item ? resizedShape(x, item.rect) : x));
  });
  set({ planSelection: hit ? { kind: 'structure', id: hit.id } : null });
}

/** The plan item that is selected, or that demolishes (or changes) the selected structure. */
function selectedItem(s: GameState): PlanItem | undefined {
  const sel = s.planSelection;
  if (!sel) return undefined;
  return s.plan.items.find((i) =>
    sel.kind === 'item' ? i.key === sel.key : i.action !== 'build' && i.structureId === sel.id,
  );
}

/** Selects a built structure (from the path warning list). */
export function selectStructure(id: number): void {
  set({ planSelection: { kind: 'structure', id }, planTool: 'select', draftPoints: [] });
}

/** True when the plan demolishes this structure. */
export function isMarkedForDemolish(s: GameState, structureId: number): boolean {
  return s.plan.items.some((i) => i.action === 'demolish' && i.structureId === structureId);
}

/** Hapus objek: takes the selected object off the plan (or un-marks a demolish or use change). */
export function removeSelected(): void {
  const item = selectedItem(get());
  if (!item) return;
  set((s) => ({
    plan: { items: s.plan.items.filter((i) => i.key !== item.key) },
    planSelection: s.planSelection?.kind === 'structure' ? s.planSelection : null,
    planMessage: null,
  }));
}

/** True when the selected thing can be taken off the plan. */
export function canRemoveSelected(s: GameState): boolean {
  return selectedItem(s) !== undefined;
}

/** Bongkar: marks the selected built structure to be demolished by the plan (dropping its resize). */
export function demolishSelected(): void {
  const s = get();
  const sel = s.planSelection;
  if (sel?.kind !== 'structure' || isMarkedForDemolish(s, sel.id)) return;
  set((st) => ({
    plan: {
      items: st.plan.items.filter((i) => !(i.action === 'resize' && i.structureId === sel.id)),
    },
    resizing: null,
  }));
  addItem({ key: nextKey++, action: 'demolish', structureId: sel.id });
}

/** Batal: throws the whole plan away. */
export function cancelPlan(): void {
  set({
    plan: { items: [] },
    planSelection: null,
    draftPoints: [],
    resizing: null,
    planMessage: null,
  });
}

/**
 * Setujui: sends the plan to the sim. The sim checks it again and builds
 * all of it or nothing. Accepted: the plan is cleared and the player stays
 * in the design mode to plan on (GDD 4.5.6); the tool in use stays too.
 * Rejected: the plan stays, with the reason.
 */
export async function approvePlan(): Promise<void> {
  const s = get();
  const check = planCheckOf(s);
  if (s.planBusy || !check || check.issues.length > 0) return;
  set({ planBusy: true, planMessage: null });
  try {
    const result = await sendCommand({ type: 'applyPlan', plan: s.plan });
    if (result.ok) {
      cancelPlan();
    } else {
      set({ planMessage: result.reason });
    }
  } catch (err) {
    set({ planMessage: `Gagal mengirim rencana: ${String(err)}` });
  } finally {
    set({ planBusy: false });
  }
}

/** Mouse on the design view: click, move, or right click. */
function onPointer(e: DesignPointer): void {
  const { planTool, planSelection, draftPoints, resizing } = get();
  switch (e.type) {
    case 'move':
      // The select tool also follows the cursor: for a side being moved,
      // and to know the zoom when a handle is clicked.
      if (hasDraft(planTool) || resizing) set({ hover: e.at, hoverMpp: e.mpp });
      else if (planTool === 'select') set({ hoverMpp: e.mpp });
      return;
    case 'cancel':
      // Right click: stop moving a side, drop the rectangle or road being
      // drawn, then back to the select tool, then drop the selection.
      if (resizing) set({ resizing: null });
      else if (draftPoints.length > 0) set({ draftPoints: [] });
      else if (planTool !== 'select') set({ planTool: 'select' });
      else if (planSelection) set({ planSelection: null });
      return;
    case 'click':
      set({ hoverMpp: e.mpp });
      if (resizing) finishResize(e.at);
      else if (isDrawTool(planTool)) drawClick(planTool, e.at);
      else if (planTool === 'road') roadClick(e.at);
      else if (planTool === 'gate') gateClick(e.at);
      else if (planTool === 'testBox') placeTestBox(e.at);
      else selectAt(e.at);
  }
}

onDesignPointer(onPointer);

// ---- Preview for render/ ----

// What the last preview was made from. (The memoized helpers are only
// ever called with the newest state, so they keep their cache.)
let shown: unknown[] = [];

useGameStore.subscribe((s) => {
  // A selected structure that is gone (demolished, or a new world) is no longer selected.
  const sel = s.planSelection;
  if (sel?.kind === 'structure' && !s.structures.some((x) => x.id === sel.id)) {
    set({ planSelection: null });
    return; // this set() calls the listener again
  }
  const draft = draftOf(s);
  const plan = previewPlanOf(s);
  const checked = previewCheckOf(s);
  const paths = previewPathProblemsOf(s);
  const junctions = junctionsPreviewOf(s);
  const resizable = s.resizing ? null : selectedResizable(s);
  const example = exampleGuideOf(s);
  const inputs = [
    plan,
    sel,
    draft,
    checked,
    paths,
    junctions,
    resizable?.shape,
    s.hoverMpp,
    example,
  ];
  if (inputs.every((v, i) => v === shown[i])) return;
  shown = inputs;
  const resizedIds: number[] = [];
  const items = plan.items.map((item): PlanItem => {
    if (item.action !== 'resize') return item;
    const built = s.structures.find((x) => x.id === item.structureId);
    if (!built) return item;
    resizedIds.push(built.id);
    return { key: item.key, action: 'build', shape: resizedShape(built, item.rect) };
  });
  // A resized structure shows as its new shape: the plan item, or the structure when selected.
  const selectedResize =
    sel?.kind === 'structure'
      ? plan.items.find((i) => i.action === 'resize' && i.structureId === sel.id)
      : undefined;
  setPlanPreview({
    items,
    problemKeys: (checked?.issues ?? []).flatMap((i) => (i.key === null ? [] : [i.key])),
    selectedKey: sel?.kind === 'item' ? sel.key : (selectedResize?.key ?? null),
    selectedStructureId: sel?.kind === 'structure' ? sel.id : null,
    resizedIds,
    guide: draft.guide,
    guides: draft.guides,
    dashM: Math.max(1, s.hoverMpp * 8),
    snap: draft.snap,
    handles: resizable ? sideHandles(resizable.shape) : [],
    junctions,
    pathWarnings: paths.map((p) => p.at),
    yardDirs: yardDirsOf(s, items),
    example, // the same object while it does not change (render rebuilds it only then)
  });
});

/** The way the trucks of each planned yard block drive, on the roads after the plan. */
function yardDirsOf(s: GameState, items: readonly PlanItem[]): [number, 1 | -1][] {
  const graph = previewGraphOf(s);
  const rules = s.buildRules;
  if (!graph || !rules) return [];
  return items.flatMap((item): [number, 1 | -1][] =>
    item.action === 'build' && item.shape.type === 'yardBlock'
      ? [[item.key, yardLane(graph, item.shape, rules.road.joinToleranceM).dir]]
      : [],
  );
}

// ---- Keyboard ----

/**
 * Design mode keys: B = switch between the 3D view and the design mode,
 * Escape = like a right click, Delete = Hapus objek, R = turn the gate,
 * C = straight or curved road.
 */
export function useDesignKeys(): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
      const t = e.target;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) return;
      if (e.code === 'KeyB') toggleDesignMode();
      else if (!isDesignMode()) return;
      else if (e.code === 'Escape') onPointer({ type: 'cancel' });
      else if (e.code === 'Delete' || e.code === 'Backspace') removeSelected();
      else if (e.code === 'KeyR') turnGate();
      else if (e.code === 'KeyC') setRoadCurve(!get().roadCurve);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
