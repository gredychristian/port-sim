// Design mode actions (GDD 4.5, docs/architecture.md section 4).
//
// The plan lives in the Zustand store. This file changes it (place, select,
// remove, demolish, cancel, approve), checks it with the pure functions of
// shared/plan.ts for an instant preview, and hands render/ what to draw
// through bridge/design.ts. Only Setujui (approvePlan) talks to the sim.
import { useEffect } from 'react';
import {
  isDesignMode,
  onDesignPointer,
  setDesignMode,
  setPlanPreview,
  type DesignPointer,
} from '../bridge/design';
import { sendCommand } from '../bridge/simClient';
import { pointInPolygon } from '../shared/geometry';
import { checkPlan, shapePolygon, type PlanCheck, type PlanItem } from '../shared/plan';
import type { StructureShape, Vec2 } from '../shared/types';
import { useGameStore, type GameState, type PlanTool } from './store';

/** Size of the test box placed with one click. A UI default, not a game rule. */
export const TEST_BOX_SIZE = { lengthM: 100, widthM: 60 } as const;

/** Name of a shape for the player. */
export function shapeLabel(shape: StructureShape): string {
  switch (shape.type) {
    case 'testBox':
      return 'Kotak uji';
  }
}

// ---- Plan check (memoized: same inputs, same answer object) ----

let lastInputs: unknown[] = [];
let lastCheck: PlanCheck | null = null;

/** The plan checked against the world as the UI knows it. null before the sim has started. */
export function planCheckOf(s: GameState): PlanCheck | null {
  const inputs = [s.plan, s.money, s.structures, s.map, s.buildCosts];
  if (inputs.every((v, i) => v === lastInputs[i])) return lastCheck;
  lastInputs = inputs;
  lastCheck = s.buildCosts
    ? checkPlan(s.plan, {
        money: s.money,
        structures: s.structures,
        map: s.map,
        costs: s.buildCosts,
      })
    : null;
  return lastCheck;
}

/** React hook: the current plan check. */
export function usePlanCheck(): PlanCheck | null {
  return useGameStore(planCheckOf);
}

// ---- Actions ----

let nextKey = 1;

const set = useGameStore.setState;
const get = useGameStore.getState;

export function toggleDesignMode(): void {
  setDesignMode(!isDesignMode());
}

export function setPlanTool(planTool: PlanTool): void {
  set({ planTool });
}

export function selectPlanItem(key: number): void {
  set({ planSelection: { kind: 'item', key }, planTool: 'select' });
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
  const hit = structures.find((s) => pointInPolygon(at, shapePolygon(s)));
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
  set({ plan: { items: [] }, planSelection: null, planMessage: null });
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

/** Left click or right click on the design view. */
function onPointer(e: DesignPointer): void {
  const { planTool, planSelection } = get();
  if (e.type === 'cancel') {
    // Right click: first back to the select tool, then drop the selection.
    if (planTool !== 'select') set({ planTool: 'select' });
    else if (planSelection) set({ planSelection: null });
    return;
  }
  if (planTool === 'testBox') placeTestBox(e.at);
  else selectAt(e.at);
}

onDesignPointer(onPointer);

// ---- Preview for render/ ----

useGameStore.subscribe((s, prev) => {
  // A selected structure that is gone (demolished, or a new world) is no longer selected.
  const sel = s.planSelection;
  if (sel?.kind === 'structure' && !s.structures.some((x) => x.id === sel.id)) {
    set({ planSelection: null });
    return; // this set() calls the listener again
  }
  const check = planCheckOf(s);
  if (
    s.plan === prev.plan &&
    s.planSelection === prev.planSelection &&
    check === planCheckOf(prev)
  ) {
    return;
  }
  setPlanPreview({
    items: s.plan.items,
    problemKeys: (check?.issues ?? []).flatMap((i) => (i.key === null ? [] : [i.key])),
    selectedKey: sel?.kind === 'item' ? sel.key : null,
    selectedStructureId: sel?.kind === 'structure' ? sel.id : null,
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
