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
// Roads are drawn end to end with two clicks each, and gates placed with
// one click (drawRoad.ts). The road or gate under the cursor is the draft
// too. Places no road reaches after the plan are warned about (path
// warnings, shared/roadGraph.ts): they do not stop the plan.
import { useEffect } from 'react';
import {
  isDesignMode,
  onDesignPointer,
  setDesignMode,
  setPlanPreview,
  type DesignPointer,
} from '../bridge/design';
import { sendCommand } from '../bridge/simClient';
import { quayInfo, type QuayInfo } from '../shared/berth';
import { pointInPolygon } from '../shared/geometry';
import {
  checkPlan,
  shapeCost,
  shapePolygon,
  type Plan,
  type PlanCheck,
  type PlanItem,
} from '../shared/plan';
import {
  buildRoadNetwork,
  mapHasCityRoads,
  centerLine,
  pathProblems,
  type PathProblem,
  type PathProblemReason,
} from '../shared/roadGraph';
import type {
  ContainerFlow,
  RectShape,
  StructureShape,
  StructureType,
  Vec2,
} from '../shared/types';
import { yardLayout, type YardLayout } from '../shared/yard';
import {
  MIN_SIDE_M,
  normalizeAngle,
  rectFromPoints,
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
  snapRadiusM,
  snapRoadPoint,
  type MoreSnapTargets,
} from './drawRoad';
import { useGameStore, type AngleMode, type GameState, type PlanTool } from './store';

/** Size of the test box placed with one click. A UI default, not a game rule. */
export const TEST_BOX_SIZE = { lengthM: 100, widthM: 60 } as const;

/** Plan key of the rectangle being drawn. Real plan keys start at 1. */
export const DRAFT_KEY = -1;

const LABELS: Record<StructureType, string> = {
  testBox: 'Kotak uji',
  quay: 'Dermaga',
  trestle: 'Trestle',
  yardBlock: 'Container yard',
  road: 'Jalan',
  gate: 'Gate',
};

const PATH_TEXT: Record<PathProblemReason, string> = {
  noRoad: 'Belum ada jalan yang menyentuhnya.',
  noGate: 'Belum tersambung jalan ke gate (pergi dan kembali).',
  noCity: 'Belum tersambung jalan ke jalan kota (masuk dan keluar).',
};

/** Why trucks cannot use a place, for the player. */
export function pathProblemText(reason: PathProblemReason): string {
  return PATH_TEXT[reason];
}

/** Rotation step of the gate (key R), degrees. */
export const GATE_TURN_DEG = 15;

const FLOW_LABELS: Record<ContainerFlow, string> = { import: 'Impor', export: 'Ekspor' };

/** Name of a yard block use for the player. */
export function flowLabel(use: ContainerFlow): string {
  return FLOW_LABELS[use];
}

/** Name of a shape (or shape type) for the player. */
export function shapeLabel(shape: StructureShape | StructureType): string {
  return LABELS[typeof shape === 'string' ? shape : shape.type];
}

type DrawTool = 'quay' | 'trestle' | 'yardBlock';

/** Tools that draw a rectangle with three clicks. */
export function isDrawTool(tool: PlanTool): tool is DrawTool {
  return tool === 'quay' || tool === 'trestle' || tool === 'yardBlock';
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

/** The structures that stand after the plan: built ones not demolished. */
function keptStructures(s: GameState) {
  return s.structures.filter((x) => !isMarkedForDemolish(s, x.id));
}

/** Ends that a road or gate may snap to: of the kept roads and gates, and those on the plan. */
function snapEnds(s: GameState) {
  const planned = s.plan.items.flatMap((i) => (i.action === 'build' ? [i.shape] : []));
  return roadEndsOf([...keptStructures(s), ...planned]);
}

/** Outlines of the kept and planned container yards and quays, and the trestles: road snap targets. */
function moreSnapTargets(s: GameState): MoreSnapTargets & { outlines: Vec2[][] } {
  const planned = s.plan.items.flatMap((i) => (i.action === 'build' ? [i.shape] : []));
  const shapes = [...keptStructures(s), ...planned];
  return {
    outlines: shapes
      .filter((x) => x.type === 'yardBlock' || x.type === 'quay')
      .map((x) => shapePolygon(x)),
    trestles: shapes.flatMap((x) => {
      if (x.type !== 'trestle') return [];
      const [a, b] = centerLine(x);
      return [{ a, b, widthM: x.widthM }];
    }),
  };
}

/** The road from a to b, its ends fitted to the yards and quays they touch. */
function roadBetween(s: GameState, a: Vec2, b: Vec2) {
  const [fa, fb] = fitRoadEnds(a, b, s.roadWidthM, moreSnapTargets(s).outlines);
  return roadFromPoints(fa, fb, s.roadWidthM, s.roadOneWay);
}

/**
 * Where a road end goes for a cursor at `at`: snapped to a road end, a
 * container yard or quay outline, a trestle, or a city road, or else
 * whole meters (and, for end B, the angle snap from A).
 */
function roadPoint(s: GameState, at: Vec2, from?: Vec2): { at: Vec2; snapped: boolean } {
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
 * first side as a line; the road from its first end to the cursor; the
 * gate under the cursor. snap = where a road end snapped to.
 */
export interface Draft {
  shape: StructureShape | null;
  guide: [Vec2, Vec2] | null;
  snap: Vec2 | null;
}

const NO_DRAFT: Draft = { shape: null, guide: null, snap: null };

export const draftOf = memo(
  (s) => [
    s.planTool,
    s.draftPoints,
    s.hover,
    s.hoverMpp,
    s.angleMode,
    s.fixedAngleDeg,
    s.roadWidthM,
    s.roadOneWay,
    s.gateAngleDeg,
    s.plan,
    s.structures,
    s.map,
    s.buildRules,
  ],
  (s): Draft => {
    const tool = s.planTool;
    const [a, b] = s.draftPoints;
    if (!s.hover) return NO_DRAFT;
    if (tool === 'gate') return { shape: gateShapeAt(s, s.hover), guide: null, snap: null };
    if (tool === 'road') {
      const end = roadPoint(s, s.hover, a);
      const snap = end.snapped ? end.at : null;
      if (!a) return { shape: null, guide: null, snap };
      return { shape: roadBetween(s, a, end.at), guide: null, snap };
    }
    if (!isDrawTool(tool) || !a) return NO_DRAFT;
    if (!b) return { shape: null, guide: [a, snapEnd(a, s.hover, angleSnapOf(s))], snap: null };
    const rect = rectFromPoints(a, b, s.hover);
    return rect
      ? { shape: shapeOf(tool, rect), guide: null, snap: null }
      : { shape: null, guide: [a, b], snap: null };
  },
);

/** The plan plus the draft, checked together: what the preview shows. */
export const previewCheckOf = memo(
  (s) => [planCheckOf(s), draftOf(s)],
  (s) => {
    const shape = draftOf(s).shape;
    if (!shape) return planCheckOf(s);
    return check(s, { items: [...s.plan.items, { key: DRAFT_KEY, action: 'build', shape }] });
  },
);

/** Names a path target: a built structure, or a plan object (or the draft, DRAFT_KEY). */
export type PathTag = { kind: 'structure'; id: number } | { kind: 'item'; key: number };

/**
 * Places no road would reach after the plan, the draft included: the
 * same check the sim makes after Setujui (shared/roadGraph.ts).
 */
export const previewPathProblemsOf = memo(
  (s) => [s.structures, s.plan, draftOf(s), s.map, s.buildRules],
  (s): PathProblem<PathTag>[] => {
    const rules = s.buildRules;
    if (!rules) return [];
    const targets: { tag: PathTag; shape: StructureShape }[] = keptStructures(s).map((x) => ({
      tag: { kind: 'structure', id: x.id },
      shape: x,
    }));
    for (const item of s.plan.items) {
      if (item.action === 'build') {
        targets.push({ tag: { kind: 'item', key: item.key }, shape: item.shape });
      }
    }
    const draft = draftOf(s).shape;
    if (draft) targets.push({ tag: { kind: 'item', key: DRAFT_KEY }, shape: draft });
    const graph = buildRoadNetwork(
      targets.map((t) => t.shape),
      s.map,
      rules.road,
    );
    return pathProblems(graph, targets, mapHasCityRoads(s.map), rules.road.joinToleranceM);
  },
);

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
  quay: QuayInfo | null; // depth and largest ship, for a quay on a built map
  yard: YardInfo | null;
}

/** Slot grid and use of a yard block. */
export interface YardInfo {
  layout: YardLayout;
  use: ContainerFlow; // set in the 3D view (YardPanel)
}

export const focusInfoOf = memo(
  (s) => [
    draftOf(s),
    previewCheckOf(s),
    previewPathProblemsOf(s),
    s.planSelection,
    s.plan,
    s.structures,
    s.shipClasses,
  ],
  (s): FocusInfo | null => {
    const draft = draftOf(s).shape;
    const sel = s.planSelection;
    let title: string;
    let shape: StructureShape | undefined;
    let key: number | null = null;
    let tag: PathTag;
    if (draft) {
      title = `${shapeLabel(draft)} (sedang digambar)`;
      shape = draft;
      key = DRAFT_KEY;
      tag = { kind: 'item', key };
    } else if (sel?.kind === 'item') {
      const item = s.plan.items.find((i) => i.key === sel.key);
      if (item?.action !== 'build') return null;
      title = `${shapeLabel(item.shape)} (rencana)`;
      shape = item.shape;
      key = item.key;
      tag = sel;
    } else if (sel?.kind === 'structure') {
      shape = s.structures.find((x) => x.id === sel.id);
      if (!shape) return null;
      title = `${shapeLabel(shape)} #${sel.id} (sudah dibangun)`;
      tag = sel;
    } else {
      return null;
    }
    const rules = s.buildRules;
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
      quay:
        shape.type === 'quay' && s.map && rules
          ? quayInfo(shape, s.map, rules.berth, s.shipClasses)
          : null,
      yard:
        shape.type === 'yardBlock' && rules
          ? {
              layout: yardLayout(shape, rules.yard),
              use: shape.use,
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
  set({ planTool, draftPoints: [] });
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

export function setRoadOneWay(roadOneWay: boolean): void {
  set({ roadOneWay });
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
    set({ draftPoints: [snapPoint(at)] });
  } else if (!b) {
    const end = snapEnd(a, at, angleSnapOf(s));
    if (Math.hypot(end.x - a.x, end.z - a.z) < MIN_SIDE_M) return;
    set({ draftPoints: [a, end] });
  } else {
    const rect = rectFromPoints(a, b, at);
    if (!rect) return;
    const key = nextKey++;
    addItem({ key, action: 'build', shape: shapeOf(tool, rect) });
    // Stay in the tool, ready for the next one; show this one's numbers.
    set({ draftPoints: [], planSelection: { kind: 'item', key } });
  }
}

/**
 * One click of the road tool: sets end A, or ends the road at B and puts
 * it on the plan. The next road starts at B (right click stops).
 */
function roadClick(at: Vec2): void {
  const s = get();
  const [a] = s.draftPoints;
  const end = roadPoint(s, at, a);
  if (!a) {
    set({ draftPoints: [end.at] });
    return;
  }
  const shape = roadBetween(s, a, end.at);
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

/** Selects the topmost thing under a ground point: a plan object first, then a structure. */
function selectAt(at: Vec2): void {
  const { plan, structures } = get();
  const builds = plan.items.filter((i) => i.action === 'build');
  for (let i = builds.length - 1; i >= 0; i--) {
    const item = builds[i]!;
    if (pointInPolygon(at, shapePolygon(item.shape))) {
      set({ planSelection: { kind: 'item', key: item.key } });
      return;
    }
  }
  // Built structures: the last built is on top (a quay over its trestle).
  const hit = [...structures].reverse().find((s) => pointInPolygon(at, shapePolygon(s)));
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

/** Bongkar: marks the selected built structure to be demolished by the plan. */
export function demolishSelected(): void {
  const s = get();
  const sel = s.planSelection;
  if (sel?.kind !== 'structure' || isMarkedForDemolish(s, sel.id)) return;
  addItem({ key: nextKey++, action: 'demolish', structureId: sel.id });
}

/** Batal: throws the whole plan away. */
export function cancelPlan(): void {
  set({ plan: { items: [] }, planSelection: null, draftPoints: [], planMessage: null });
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
  const { planTool, planSelection, draftPoints } = get();
  switch (e.type) {
    case 'move':
      if (hasDraft(planTool)) set({ hover: e.at, hoverMpp: e.mpp });
      return;
    case 'cancel':
      // Right click: drop the rectangle being drawn, then back to the
      // select tool, then drop the selection.
      if (draftPoints.length > 0) set({ draftPoints: [] });
      else if (planTool !== 'select') set({ planTool: 'select' });
      else if (planSelection) set({ planSelection: null });
      return;
    case 'click':
      set({ hoverMpp: e.mpp });
      if (isDrawTool(planTool)) drawClick(planTool, e.at);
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
  const checked = previewCheckOf(s);
  const paths = previewPathProblemsOf(s);
  const inputs = [s.plan, sel, draft, checked, paths];
  if (inputs.every((v, i) => v === shown[i])) return;
  shown = inputs;
  setPlanPreview({
    items: draft.shape
      ? [...s.plan.items, { key: DRAFT_KEY, action: 'build', shape: draft.shape }]
      : s.plan.items,
    problemKeys: (checked?.issues ?? []).flatMap((i) => (i.key === null ? [] : [i.key])),
    selectedKey: sel?.kind === 'item' ? sel.key : null,
    selectedStructureId: sel?.kind === 'structure' ? sel.id : null,
    guide: draft.guide,
    snap: draft.snap,
    pathWarnings: paths.map((p) => p.at),
  });
});

// ---- Keyboard ----

/**
 * Design mode keys: B = switch between the 3D view and the design mode,
 * Escape = like a right click, Delete = Hapus objek, R = turn the gate.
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
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
