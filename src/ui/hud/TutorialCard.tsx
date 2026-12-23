// Tutorial card (GDD 7.5, ../tutorial.ts): the chapter and progress, the
// title, a few short sentences, and the buttons (Lanjut for an info card,
// Kembali, Ciutkan, Lewati tutorial with its confirmation in the card).
// On the left in the 3D view. In the design mode and while a full screen is
// open it moves to the right column (App.tsx puts it at the top of
// .hud-right, above the inspector and the dim layer), so it never covers the
// design panel, the tool bar, the inspector, or the notifications.
// The buttons to click now get a pulsing ring: one <style> element that
// matches their data-tutorial attribute (still with prefers-reduced-motion).
// The ? button in the top bar opens the card again once folded.
// Session 2 (GDD 7.5.12, 7.5.13): "Lihat lokasi" slides the view to the
// card's place again, "Gambarkan untuk saya" puts the active build step's
// example on the plan. The card carries data-tutorial-card: the pointer's
// line starts at its edge (TutorialPointer.tsx).
import { useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { sendCommand } from '../../bridge/simClient';
import { drawExampleForMe, exampleGuideOf, planPathProblemCountOf } from '../design';
import { Icon } from '../icons';
import { useGameStore, type GameState } from '../store';
import {
  TUTORIAL_STEPS,
  activeCardId,
  activeStepIndex,
  tutorialCard,
  tutorialTip,
  waitingTips,
  type ChecklistRow,
  type TutorialCardView,
  type TutorialInput,
} from '../tutorial';
import { hasPlace, lookAgain } from '../tutorialGuide';

/** The store fields the tutorial reads. */
function pickInput(s: GameState): TutorialInput {
  return {
    structures: s.structures,
    plan: s.plan,
    pathWarnings: s.pathWarnings,
    equipment: s.equipment,
    fleet: s.fleet,
    contracts: s.contracts,
    ships: s.ships,
    designMode: s.designMode,
    screen: s.screen,
    selectedId: s.selectedId,
    buildRules: s.buildRules,
    shipClasses: s.shipClasses,
    carrierClass: s.carrierClass,
    weather: s.weather,
    weatherRules: s.weatherRules,
    prices: s.prices,
    finance: s.finance,
    gameTime: s.gameTime,
    speed: s.speed,
    roadWidthM: s.roadWidthM,
    planMessage: s.planMessage,
    assignRejection: s.assignRejection,
    tutorialLayout: s.tutorialLayout,
    planPathProblems: s.tutorial.active ? planPathProblemCountOf(s) : 0,
  };
}

/** The tutorial's input from the store, re-rendering only when one of its fields changes. */
export function useTutorialInput(): TutorialInput {
  return useGameStore(useShallow(pickInput));
}

const WAITING_TIP_MS = 12000; // real time each waiting tip stays

/** "**bold** text" as React: every other part between ** is bold. */
function Rich({ text }: { text: string }) {
  return (
    <>{text.split('**').map((part, i) => (i % 2 === 1 ? <strong key={i}>{part}</strong> : part))}</>
  );
}

/** The two flows as rows of icons (step "Dua arah barang"). */
function Flows({ flows }: { flows: NonNullable<TutorialCardView['flows']> }) {
  return (
    <div className="tutorial-flows">
      {flows.map((row) => (
        <div key={row.label} className="tutorial-flow">
          <span className="tutorial-flow-label">{row.label}</span>
          <ol>
            {row.nodes.map((n, i) => (
              <li key={i}>
                {i > 0 && <Icon name="chevronRight" />}
                <span className="tutorial-flow-node">
                  <Icon name={n.icon} />
                  <span>{n.label}</span>
                </span>
              </li>
            ))}
          </ol>
        </div>
      ))}
    </div>
  );
}

function Mark({ ok, children }: { ok: boolean; children: string }) {
  return <span className={ok ? 'tutorial-mark ok' : 'tutorial-mark'}>{children}</span>;
}

/** Per kind of unit: ordered, arrived, posted, and when the rest comes. */
function Checklist({ rows }: { rows: ChecklistRow[] }) {
  return (
    <ul className="tutorial-checklist">
      {rows.map((r) => (
        <li key={r.key} className={r.done ? 'done' : undefined}>
          <span className="tutorial-check" aria-hidden>
            {r.done ? '✓' : ''}
          </span>
          <div>
            <div className="tutorial-check-head">
              <strong>{r.label}</strong>
              <span className="tutorial-marks">
                <Mark
                  ok={r.ordered >= r.need}
                >{`Dikirim ${Math.min(r.ordered, r.need)}/${r.need}`}</Mark>
                <Mark
                  ok={r.ordered > 0 && r.arrived >= r.ordered}
                >{`Tiba ${r.arrived}/${r.ordered}`}</Mark>
                {r.posted !== null && (
                  <Mark
                    ok={r.arrived > 0 && r.posted >= r.arrived}
                  >{`Tugas ${r.posted}/${r.arrived}`}</Mark>
                )}
              </span>
            </div>
            {r.note && <div className="muted">{r.note}</div>}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Info cards in turn below the checklist while the equipment comes; ‹ › move by hand. */
function WaitingTips({ input }: { input: TutorialInput }) {
  const tips = waitingTips(input);
  const [index, setIndex] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setIndex((i) => i + 1), WAITING_TIP_MS);
    return () => clearInterval(timer);
  }, [index]);
  const tip = tips[index % tips.length]!;
  const move = (d: number) => setIndex((i) => (i + d + tips.length) % tips.length);
  return (
    <div className="tutorial-aside">
      <div className="tutorial-aside-head">
        <strong>{tip.title}</strong>
        <span className="tutorial-aside-nav">
          <button
            type="button"
            className="close-button"
            title="Sebelumnya"
            onClick={() => move(-1)}
          >
            <Icon name="chevronLeft" />
          </button>
          <button type="button" className="close-button" title="Berikutnya" onClick={() => move(1)}>
            <Icon name="chevronRight" />
          </button>
        </span>
      </div>
      <p>{tip.text}</p>
    </div>
  );
}

/** The pulsing ring on the buttons to click now. */
function Highlight({ targets }: { targets: string[] }) {
  if (targets.length === 0) return null;
  const sel = targets.map((t) => `#root [data-tutorial="${t}"]`).join(', ');
  return (
    <style>{`${sel} { outline: 2px solid var(--accent); outline-offset: 2px; animation: tutorial-pulse 1.6s ease-out infinite; }
@media (prefers-reduced-motion: reduce) { ${sel} { animation: none; box-shadow: 0 0 0 4px var(--accent-ring); } }`}</style>
  );
}

function setTutorial(update: (t: GameState['tutorial']) => Partial<GameState['tutorial']>) {
  useGameStore.setState((s) => ({ tutorial: { ...s.tutorial, ...update(s.tutorial) } }));
}

const markSeen = (id: string) =>
  setTutorial((t) => ({ seen: t.seen.includes(id) ? t.seen : [...t.seen, id] }));

/** Every terminal truck that can go to the pool now goes there (after the first one). */
async function poolAllTrucks(): Promise<void> {
  const trucks = useGameStore
    .getState()
    .fleet.units.filter(
      (u) =>
        u.kind === 'terminalTruck' &&
        u.post?.at !== 'pool' &&
        u.state !== 'delivering' &&
        u.state !== 'broken' &&
        u.state !== 'inService',
    );
  for (const u of trucks) {
    const result = await sendCommand({ type: 'assignUnit', unitId: u.id, post: { at: 'pool' } });
    if (!result.ok) {
      useGameStore.setState({ assignRejection: `${u.name}: ${result.reason}` });
      return;
    }
  }
  useGameStore.setState({ assignRejection: null });
}

export function TutorialCard({ side }: { side: 'left' | 'right' }) {
  const state = useGameStore((s) => s.tutorial);
  const open = useGameStore((s) => s.guideOpen);
  const input = useTutorialInput();
  // Steps read again with Kembali, counted back from the active card (reset when it changes).
  const [back, setBack] = useState({ from: '', steps: 0 });
  const [confirmSkip, setConfirmSkip] = useState(false);
  const guide = useGameStore(exampleGuideOf);
  if (!state.active) return null;
  if ((side === 'right') !== (input.designMode || input.screen !== null)) return null;

  const activeId = activeCardId(input, state);
  const active = tutorialCard(activeId, input, state);
  const steps = back.from === activeId ? back.steps : 0;
  const activeIndex = activeStepIndex(input, state);
  const viewIndex = activeIndex - steps;
  const view = steps === 0 ? active : tutorialCard(TUTORIAL_STEPS[viewIndex]!.id, input, state);
  const tip = steps === 0 ? tutorialTip(input, state) : null;
  const sideClass = side === 'left' ? 'tutorial-left' : 'tutorial-right';

  if (!open) {
    return (
      <>
        <Highlight targets={active.targets} />
        <button
          type="button"
          className={`card tutorial-mini ${sideClass}`}
          title="Buka kartu tutorial"
          onClick={() => useGameStore.setState({ guideOpen: true })}
        >
          <span className="eyebrow">
            {active.chapter}, {active.index} dari {active.count}
          </span>
          <span className="tutorial-mini-title">{active.title}</span>
          <Icon name="chevronDown" />
        </button>
      </>
    );
  }

  const goBack = () => setBack({ from: activeId, steps: steps + 1 });
  const goForward = () => setBack({ from: activeId, steps: steps - 1 });
  const next = () => {
    if (view.next === 'finish') {
      useGameStore.setState((s) => ({
        tutorial: { ...s.tutorial, active: false },
        guideOpen: false,
      }));
    } else markSeen(view.id);
  };
  const skip = () => {
    setConfirmSkip(false);
    // The first steps card takes over (the ? button opens it, with "Mulai tutorial").
    useGameStore.setState((s) => ({ tutorial: { ...s.tutorial, active: false }, guideOpen: true }));
  };

  return (
    <section className={`card tutorial-card ${sideClass}`} aria-label="Tutorial" data-tutorial-card>
      <Highlight targets={active.targets} />
      <div className="tutorial-head">
        <span className="eyebrow">
          {view.chapter}, {view.index} dari {view.count}
        </span>
        <button
          type="button"
          className="close-button"
          title="Ciutkan (buka lagi dengan tombol ? di bar atas)"
          aria-label="Ciutkan"
          onClick={() => useGameStore.setState({ guideOpen: false })}
        >
          <Icon name="chevronUp" />
        </button>
      </div>

      {tip && (
        <div className="tutorial-aside tutorial-tip" role="status">
          <div className="tutorial-aside-head">
            <strong>{tip.title}</strong>
          </div>
          <p>{tip.text}</p>
          <button type="button" onClick={() => markSeen(tip.id)}>
            Mengerti
          </button>
        </div>
      )}

      <h2 className="tutorial-title">
        {steps > 0 && view.done && (
          <span className="tutorial-done" aria-label="Selesai">
            ✓
          </span>
        )}
        {view.title}
      </h2>
      {view.text.map((p, i) => (
        <p key={i} className="tutorial-text">
          <Rich text={p} />
        </p>
      ))}
      {view.flows && <Flows flows={view.flows} />}
      {view.warning && <p className="text-warning tutorial-warning">{view.warning}</p>}
      {view.lines.length > 0 && (
        <ul className="tutorial-lines">
          {view.lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {view.list && (
        <ol className="tutorial-list">
          {view.list.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ol>
      )}
      {view.checklist && <Checklist rows={view.checklist} />}
      {steps === 0 && view.poolAll && (
        <button type="button" className="tutorial-wide" onClick={() => void poolAllTrucks()}>
          Masukkan semua truk ke pool
        </button>
      )}
      {steps === 0 && (hasPlace(view) || (view.example && guide)) && (
        <div className="tutorial-place">
          {hasPlace(view) && (
            <button type="button" onClick={() => lookAgain(view)}>
              <Icon name="target" />
              Lihat lokasi
            </button>
          )}
          {input.designMode && view.example && guide && (
            <button
              type="button"
              title="Objek contoh masuk ke rencana. Kamu tetap menekan Setujui sendiri."
              onClick={drawExampleForMe}
            >
              <Icon name="pencil" />
              Gambarkan untuk saya
            </button>
          )}
        </div>
      )}
      {steps === 0 && view.checklist && !view.done && <WaitingTips input={input} />}
      {steps === 0 && view.speedUp !== null && (
        <button
          type="button"
          className="tutorial-wide"
          title="Kecepatan kembali ke 60x setiap ada kejadian"
          onClick={() => void sendCommand({ type: 'setSpeed', speed: view.speedUp! })}
        >
          <Icon name="play" />
          Percepat {view.speedUp}x
        </button>
      )}

      <div className="tutorial-actions">
        <button type="button" disabled={viewIndex <= 0} onClick={goBack}>
          <Icon name="chevronLeft" />
          Kembali
        </button>
        {steps > 0 ? (
          <button type="button" className="primary" onClick={goForward}>
            Lanjut
            <Icon name="chevronRight" />
          </button>
        ) : (
          view.next && (
            <button type="button" className="primary" onClick={next}>
              {view.next === 'finish' ? 'Lanjut bermain' : 'Lanjut'}
              {view.next === 'next' && <Icon name="chevronRight" />}
            </button>
          )
        )}
      </div>

      <div className="tutorial-foot">
        {confirmSkip ? (
          <div className="tutorial-confirm" role="alert">
            <span>Lewati tutorial? Kartu Langkah awal tetap bisa dibuka dengan tombol ?.</span>
            <div className="tutorial-confirm-buttons">
              <button type="button" className="primary" onClick={skip}>
                Ya, lewati
              </button>
              <button type="button" onClick={() => setConfirmSkip(false)}>
                Batal
              </button>
            </div>
          </div>
        ) : (
          <button type="button" className="link-button" onClick={() => setConfirmSkip(true)}>
            Lewati tutorial
          </button>
        )}
      </div>
    </section>
  );
}
