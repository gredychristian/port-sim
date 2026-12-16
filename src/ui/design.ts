// Design mode actions (GDD 4.5, docs/architecture.md section 4).
//
// The plan lives in the Zustand store. This file changes it (draw, place,
// select, remove, demolish, cancel, approve), checks it with the pure
// functions of shared/plan.ts for an instant preview, and hands render/
// what to draw through bridge/design.ts. Only Setujui (approvePlan) talks
// to the sim.
//
// Quays and trestles are drawn as rectangles with three clicks
// (drawRect.ts). The rectangle being drawn (the draft) follows the cursor
// and is checked like a plan object, under the key DRAFT_KEY.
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
import type { StructureShape, StructureType, Vec2 } from '../shared/types';
import { MIN_SIDE_M, rectFromPoints, snapEnd, snapPoint } from './drawRect';
import { useGameStore, type GameState, type PlanTool } from './store';

/** Size of the test box placed with one click. A UI default, not a game rule. */
export const TEST_BOX_SIZE = { lengthM: 100, widthM: 60 } as const;

/** Plan key of the rectangle being drawn. Real plan keys start at 1. */
export const DRAFT_KEY = -1;

const LABELS: Record<StructureType, string> = {
  testBox: 'Kotak uji',
  quay: 'Dermaga',
  trestle: 'Trestle',
};

/** Name of a shape (or shape type) for the player. */
export function shapeLabel(shape: StructureShape | StructureType): string {
  return LABELS[typeof shape === 'string' ? shape : shape.type];
}

/** Tools that draw a rectangle with three clicks. */
export function isDrawTool(tool: PlanTool): tool is 'quay' | 'trestle' {
  return tool === 'quay' || tool === 'trestle';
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
    money: s.money,
    structures: s.structures,
    map: s.map,
    rules: s.buildRules,
  });
}

/** The plan checked against the world as the UI knows it. null before the sim has started. */
export const planCheckOf = memo(
  (s) => [s.plan, s.money, s.structures, s.map, s.buildRules],
  (s) => check(s, s.plan),
);

/** React hook: the current plan check. */
export function usePlanCheck(): PlanCheck | null {
  return useGameStore(planCheckOf);
}

/** What is being drawn: the rectangle (once two corners are set) or the first side as a line. */
export interface Draft {
  shape: StructureShape | null;
  guide: [Vec2, Vec2] | null;
}

const NO_DRAFT: Draft = { shape: null, guide: null };

export const draftOf = memo(
  (s) => [s.planTool, s.draftPoints, s.hover, s.snap],
  (s): Draft => {
    const tool = s.planTool;
    const [a, b] = s.draftPoints;
    if (!isDrawTool(tool) || !a || !s.hover) return NO_DRAFT;
    if (!b) return { shape: null, guide: [a, snapEnd(a, s.hover, s.snap)] };
    const rect = rectFromPoints(a, b, s.hover, s.snap);
    return rect ? { shape: { type: tool, ...rect }, guide: null } : { shape: null, guide: [a, b] };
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

/** What the panel tells about one object: the draft, or the selected one. */
export interface FocusInfo {
  title: string;
  shape: StructureShape;
  cost: number;
  problem: string | null;
  quay: QuayInfo | null; // depth and largest ship, for a quay on a built map
}

export const focusInfoOf = memo(
  (s) => [draftOf(s), previewCheckOf(s), s.planSelection, s.plan, s.structures, s.shipClasses],
  (s): FocusInfo | null => {
    const draft = draftOf(s).shape;
    const sel = s.planSelection;
    let title: string;
    let shape: StructureShape | undefined;
    let key: number | null = null;
    if (draft) {
      title = `${shapeLabel(draft)} (sedang digambar)`;
      shape = draft;
      key = DRAFT_KEY;
    } else if (sel?.kind === 'item') {
      const item = s.plan.items.find((i) => i.key === sel.key);
      if (item?.action !== 'build') return null;
      title = `${shapeLabel(item.shape)} (rencana)`;
      shape = item.shape;
      key = item.key;
    } else if (sel?.kind === 'structure') {
      shape = s.structures.find((x) => x.id === sel.id);
      if (!shape) return null;
      title = `${shapeLabel(shape)} #${sel.id} (sudah dibangun)`;
    } else {
      return null;
    }
    const rules = s.buildRules;
    return {
      title,
      shape,
      cost: rules && key !== null ? shapeCost(shape, rules.buildCost) : 0,
      problem:
        key === null
          ? null
          : (previewCheckOf(s)?.issues.find((i) => i.key === key)?.reason ?? null),
      quay:
        shape.type === 'quay' && s.map && rules
          ? quayInfo(shape, s.map, rules.berth, s.shipClasses)
          : null,
    };
  },
);

// ---- Actions ----

let nextKey = 1;

const set = useGameStore.setState;
const get = useGameStore.getState;

export function toggleDesignMode(): void {
  setDesignMode(!isDesignMode());
}

export function setPlanTool(planTool: PlanTool): void {
  set({ planTool, draftPoints: [] });
}

export function setSnap(snap: boolean): void {
  set({ snap });
}

export function selectPlanItem(key: number): void {
  set({ planSelection: { kind: 'item', key }, planTool: 'select', draftPoints: [] });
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
function drawClick(tool: 'quay' | 'trestle', at: Vec2): void {
  const { draftPoints, snap } = get();
  const [a, b] = draftPoints;
  if (!a) {
    set({ draftPoints: [snapPoint(at, snap)] });
  } else if (!b) {
    const end = snapEnd(a, at, snap);
    if (Math.hypot(end.x - a.x, end.z - a.z) < MIN_SIDE_M) return;
    set({ draftPoints: [a, end] });
  } else {
    const rect = rectFromPoints(a, b, at, snap);
    if (!rect) return;
    const key = nextKey++;
    addItem({ key, action: 'build', shape: { type: tool, ...rect } });
    // Stay in the tool, ready for the next one; show this one's numbers.
    set({ draftPoints: [], planSelection: { kind: 'item', key } });
  }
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

/** The plan item that is selected, or that demolishes the selected structure. */
function selectedItem(s: GameState): PlanItem | undefined {
  const sel = s.planSelection;
  if (!sel) return undefined;
  return s.plan.items.find((i) =>
    sel.kind === 'item' ? i.key === sel.key : i.action === 'demolish' && i.structureId === sel.id,
  );
}

/** Hapus objek: takes the selected object off the plan (or un-marks a demolish). */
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
  if (sel?.kind !== 'structure' || selectedItem(s)) return;
  addItem({ key: nextKey++, action: 'demolish', structureId: sel.id });
}

/** Batal: throws the whole plan away. */
export function cancelPlan(): void {
  set({ plan: { items: [] }, planSelection: null, draftPoints: [], planMessage: null });
}

/**
 * Setujui: sends the plan to the sim. The sim checks it again and builds
 * all of it or nothing. Accepted: the plan is cleared and the player goes
 * back to the 3D view (GDD 4.5.6). Rejected: the plan stays, with the reason.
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
      set({ planTool: 'select' });
      setDesignMode(false);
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
      if (isDrawTool(planTool)) set({ hover: e.at });
      return;
    case 'cancel':
      // Right click: drop the rectangle being drawn, then back to the
      // select tool, then drop the selection.
      if (draftPoints.length > 0) set({ draftPoints: [] });
      else if (planTool !== 'select') set({ planTool: 'select' });
      else if (planSelection) set({ planSelection: null });
      return;
    case 'click':
      if (isDrawTool(planTool)) drawClick(planTool, e.at);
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
  const inputs = [s.plan, sel, draft, checked];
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
  });
});

// ---- Keyboard ----

/**
 * Design mode keys: B = switch between the 3D view and the design mode,
 * Escape = like a right click, Delete = Hapus objek.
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
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
