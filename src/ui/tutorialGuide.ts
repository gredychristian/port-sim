// The tutorial in the view (GDD 7.5.12 and 7.5.13, docs/architecture.md
// section 14 "Tutorial sesi 2"): what the active card shows outside the
// card. Mounted once (ui/hud/TutorialPointer.tsx), whatever side the card
// is on.
// - The build step whose example the design mode draws (store exampleStep,
//   read by ./design.ts).
// - When a step (or a road stretch) starts: in the design mode the right
//   tool and road or gate settings, then the design view slides and zooms
//   to the example; in the 3D view the camera slides to what the card
//   points at. Once per step: then the player moves freely. lookAgain()
//   ("Lihat lokasi") does it again.
// - The pointer's targets (bridge/tutorialGuide.ts), none while a full
//   screen is open.
import { useEffect } from 'react';
import { requestLook, setGuideTargets, type ScreenPads } from '../bridge/tutorialGuide';
import type { StructureShape, Vec2 } from '../shared/types';
import {
  exampleObjectsOf,
  setGateAngleDeg,
  setPlanTool,
  setRoadCurve,
  setRoadOneWay,
  setRoadWidth,
} from './design';
import { useGameStore, type GameState } from './store';
import { activeTutorialCard, type TutorialCardView, type TutorialInput } from './tutorial';
import { shapesBox, stepExamples, type ExampleObject } from './tutorialLayout';

/** The design view shows at least this much ground around an example (meters). */
const MIN_BOX_M = 220;

/** Built and planned shapes (what an example is compared with). */
function standing(s: GameState): StructureShape[] {
  return [...s.structures, ...s.plan.items.flatMap((i) => (i.action === 'build' ? [i.shape] : []))];
}

/** The example objects the card's build step shows now. */
function shownExamples(s: GameState, card: TutorialCardView | null): ExampleObject[] {
  if (!card?.example) return [];
  return stepExamples(card.example, exampleObjectsOf(s), standing(s));
}

/** Screen edges the design panel, the right column, the top bar, and the tool bar cover. */
function hudPads(): ScreenPads {
  const rect = (sel: string) => document.querySelector(sel)?.getBoundingClientRect() ?? null;
  const panel = rect('.design-panel');
  const right = rect('.hud-right');
  const top = rect('.topbar');
  const tools = rect('.toolbar');
  return {
    left: panel ? panel.right : 0,
    right: right && right.width > 0 ? window.innerWidth - right.left : 0,
    top: top ? top.bottom : 0,
    bottom: tools ? window.innerHeight - tools.top : 0,
  };
}

/** The box around some shapes, at least MIN_BOX_M on each side. */
function paddedBox(shapes: StructureShape[]): { min: Vec2; max: Vec2 } | null {
  const box = shapesBox(shapes);
  if (!box) return null;
  const grow = (lo: number, hi: number) => Math.max(0, (MIN_BOX_M - (hi - lo)) / 2);
  const gx = grow(box.min.x, box.max.x);
  const gz = grow(box.min.z, box.max.z);
  return {
    min: { x: box.min.x - gx, z: box.min.z - gz },
    max: { x: box.max.x + gx, z: box.max.z + gz },
  };
}

/** The design tool and its settings for the first example object shown. */
function pickTool(obj: ExampleObject): void {
  setPlanTool(obj.tool);
  if (obj.road) {
    setRoadCurve(false);
    setRoadOneWay(obj.road.oneWay);
    setRoadWidth(obj.road.widthM);
  }
  if (obj.gateAngleDeg !== null) setGateAngleDeg(obj.gateAngleDeg);
}

/** Slides the view to what the card shows: the example (design mode), else its pointers. */
function look(s: GameState, card: TutorialCardView, examples: ExampleObject[]): void {
  if (s.designMode && examples.length > 0) {
    const box = paddedBox(examples.flatMap((o) => o.shapes));
    if (box) requestLook({ kind: 'box', ...box, pads: hudPads() });
    return;
  }
  if (card.pointers.length > 0) requestLook({ kind: 'targets', targets: card.pointers });
}

/** "Lihat lokasi": slides to the active card's place again. */
export function lookAgain(card: TutorialCardView): void {
  const s = useGameStore.getState();
  look(s, card, shownExamples(s, card));
}

/** True when the card has a place to show (the "Lihat lokasi" button). */
export function hasPlace(card: TutorialCardView): boolean {
  const s = useGameStore.getState();
  return (s.designMode && shownExamples(s, card).length > 0) || card.pointers.length > 0;
}

// Steps already started, per view: each happens once.
let startedDesign = '';
let started3D = '';

const targetKey = (card: TutorialCardView) => {
  const t = card.pointers[0];
  if (!t) return '';
  return t.kind === 'object' ? `o${t.id}` : `g${Math.round(t.at.x)},${Math.round(t.at.z)}`;
};

/** The tutorial outside its card: example step, step starts, pointer targets. */
export function useTutorialGuide(input: TutorialInput): TutorialCardView | null {
  const state = useGameStore((s) => s.tutorial);
  const card = activeTutorialCard(input, state);
  const example = card?.example ?? null;
  const stretch = example === 'roads' ? (card?.title ?? '') : '';
  const designKey = card && example ? `${card.id}:${stretch}` : '';
  const pointKey = card ? `${card.id}:${targetKey(card)}` : '';

  useEffect(() => {
    if (useGameStore.getState().exampleStep !== example) {
      useGameStore.setState({ exampleStep: example });
    }
  }, [example]);

  // A step or road stretch starts in the design mode: tool, settings, then the view to the example.
  useEffect(() => {
    if (!card || !designKey || !input.designMode || designKey === startedDesign) return;
    startedDesign = designKey;
    const s = useGameStore.getState();
    const examples = shownExamples(s, card);
    if (examples[0]) pickTool(examples[0]);
    look(s, card, examples);
  }, [designKey, input.designMode, card]);

  // A step starts (or its target changes) in the 3D view: the camera slides there.
  useEffect(() => {
    if (!card || input.designMode || card.pointers.length === 0 || pointKey === started3D) return;
    started3D = pointKey;
    requestLook({ kind: 'targets', targets: card.pointers });
  }, [pointKey, input.designMode, card]);

  // The pointer: none while a full screen covers the view or the tutorial is off.
  const pointers = card && input.screen === null ? card.pointers : null;
  const pointersKey = JSON.stringify(pointers ?? []);
  useEffect(() => {
    setGuideTargets(pointers ?? []);
    // pointersKey stands for pointers (a new array on every render).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pointersKey]);
  useEffect(() => () => setGuideTargets([]), []);

  return card;
}

/** A new world: its steps start again (the camera and the design view go there once more). */
useGameStore.subscribe((s, prev) => {
  if (s.gameId !== prev.gameId) {
    startedDesign = '';
    started3D = '';
  }
});
