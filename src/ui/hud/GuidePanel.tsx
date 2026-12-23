// First steps card on the left (Task 29): build, connect, buy, post,
// contract, tugboat, serve. Each step ticks itself off (../guide.ts); only
// the current one shows what to do. Hidden in the design mode (its panel
// sits there and has its own hints). The player can close it; the ? button
// in the top bar opens it again. Hidden while the tutorial runs (GDD 7.5.11:
// its card guides then); "Mulai tutorial" starts it.
import { Icon } from '../icons';
import { currentStep, guideSteps } from '../guide';
import { useGameStore } from '../store';
import { TUTORIAL_NEW } from '../tutorial';

export function GuidePanel() {
  const open = useGameStore((s) => s.guideOpen);
  const designMode = useGameStore((s) => s.designMode);
  const structures = useGameStore((s) => s.structures);
  const pathWarnings = useGameStore((s) => s.pathWarnings);
  const equipment = useGameStore((s) => s.equipment);
  const fleet = useGameStore((s) => s.fleet);
  const contracts = useGameStore((s) => s.contracts);
  const ships = useGameStore((s) => s.ships);
  const tutorial = useGameStore((s) => s.tutorial.active);
  if (!open || designMode || tutorial) return null;

  const steps = guideSteps({ structures, pathWarnings, equipment, fleet, contracts, ships });
  const now = currentStep(steps);

  return (
    <section className="card guide" aria-label="Langkah awal">
      <div className="card-head">
        <h2>Langkah awal</h2>
        <button
          type="button"
          className="close-button"
          title="Tutup petunjuk (buka lagi dengan tombol ? di bar atas)"
          onClick={() => useGameStore.setState({ guideOpen: false })}
        >
          <Icon name="close" />
        </button>
      </div>
      <ol className="guide-steps">
        {steps.map((step, i) => {
          const current = step === now;
          const state = step.done ? 'done' : current ? 'current' : 'todo';
          return (
            <li key={step.id} className={`guide-step ${state}`}>
              <span className="guide-mark" aria-hidden>
                {step.done ? '✓' : i + 1}
              </span>
              <div>
                <span className="guide-title">{step.title}</span>
                {current && <p className="guide-hint">{step.hint}</p>}
              </div>
            </li>
          );
        })}
      </ol>
      <p className="guide-foot muted">
        {now === null
          ? 'Terminal pertama sudah melayani kapal. Terima kontrak lain, rawat alat di layar Perawatan, dan beli upgrade dari panel alat.'
          : 'Spasi: pause. 1 sampai 4: kecepatan 1x (waktu nyata), 60x, 300x, 1200x. B: mode desain. Geser peta: seret klik kiri. Putar: seret klik tengah.'}
      </p>
      <button
        type="button"
        className="action-button guide-tutorial"
        title="Dipandu langkah demi langkah sampai kapal pertama selesai dilayani"
        onClick={() => useGameStore.setState({ tutorial: TUTORIAL_NEW, guideOpen: true })}
      >
        Mulai tutorial
      </button>
    </section>
  );
}
