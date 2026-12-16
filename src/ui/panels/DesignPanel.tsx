// Plan panel of the design mode (GDD 4.5): tools, the numbers of the
// object being drawn or selected (size, water depth, largest ship), the
// plan's objects, total cost against the money, and Setujui / Batal /
// Hapus objek.
import { shapeCost } from '../../shared/plan';
import type { BerthRules, ShipClass } from '../../shared/types';
import { formatMoney } from '../../shared/units';
import {
  TEST_BOX_SIZE,
  approvePlan,
  canRemoveSelected,
  cancelPlan,
  demolishSelected,
  focusInfoOf,
  isDrawTool,
  removeSelected,
  selectPlanItem,
  setPlanTool,
  setSnap,
  shapeLabel,
  usePlanCheck,
  type FocusInfo,
} from '../design';
import { useGameStore, type PlanTool } from '../store';

const TOOLS: { tool: PlanTool; label: string }[] = [
  { tool: 'select', label: 'Pilih' },
  { tool: 'quay', label: 'Dermaga' },
  { tool: 'trestle', label: 'Trestle' },
  { tool: 'testBox', label: 'Kotak uji' },
];

/** What to do next, by tool and by how many corners are already clicked. */
function hintFor(tool: PlanTool, clicked: number): string {
  if (tool === 'select') return 'Klik objek untuk memilihnya.';
  if (tool === 'testBox') {
    return `Klik daratan untuk menaruh kotak uji ${TEST_BOX_SIZE.lengthM} × ${TEST_BOX_SIZE.widthM} m.`;
  }
  const start =
    tool === 'quay'
      ? 'Klik titik awal sisi panjang dermaga, sebaiknya di garis pantai atau di ujung trestle.'
      : 'Klik titik awal trestle di daratan.';
  const steps = [
    start,
    'Klik titik akhir sisi itu (panjang dan arah).',
    'Gerakkan kursor ke samping, lalu klik untuk lebarnya. Klik kanan untuk batal.',
  ];
  return steps[Math.min(clicked, 2)]!;
}

/** Meters for the player: "120 m", "12,5 m". */
function meters(v: number): string {
  return `${String(Math.round(v * 10) / 10).replace('.', ',')} m`;
}

function shipText(ship: ShipClass): string {
  return `${ship.name} (${meters(ship.lengthM)}, draft ${meters(ship.draftM)})`;
}

export function DesignPanel() {
  const plan = useGameStore((s) => s.plan);
  const tool = useGameStore((s) => s.planTool);
  const clicked = useGameStore((s) => s.draftPoints.length);
  const snap = useGameStore((s) => s.snap);
  const selection = useGameStore((s) => s.planSelection);
  const money = useGameStore((s) => s.money);
  const rules = useGameStore((s) => s.buildRules);
  const shipClasses = useGameStore((s) => s.shipClasses);
  const busy = useGameStore((s) => s.planBusy);
  const message = useGameStore((s) => s.planMessage);
  const canRemove = useGameStore(canRemoveSelected);
  const focus = useGameStore(focusInfoOf);
  const check = usePlanCheck();

  const cost = check?.cost ?? 0;
  const issues = check?.issues ?? [];
  const reasonOf = (key: number) => issues.find((i) => i.key === key)?.reason;
  // An empty plan is not an error to show; the hint says what to do.
  const planIssues = issues.filter((i) => i.key === null && plan.items.length > 0);
  const canApprove = !busy && check !== null && issues.length === 0;

  const isMarked =
    selection?.kind === 'structure' &&
    plan.items.some((i) => i.action === 'demolish' && i.structureId === selection.id);

  return (
    <div className="design-panel">
      <h2>Mode desain</h2>

      <div className="design-tools" role="group" aria-label="Alat">
        {TOOLS.map((t) => (
          <button
            key={t.tool}
            type="button"
            aria-pressed={tool === t.tool}
            onClick={() => setPlanTool(t.tool)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <p className="design-hint">{hintFor(tool, clicked)}</p>
      {isDrawTool(tool) && (
        <label className="design-check">
          <input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} />
          Snap 1 m dan 15°
        </label>
      )}

      {focus && (
        <FocusBlock
          focus={focus}
          berth={rules?.berth ?? null}
          shipClasses={shipClasses}
          canDemolish={selection?.kind === 'structure' && !isMarked}
        />
      )}

      <div className="design-section">
        <div className="design-section-title">Rencana ({plan.items.length} objek)</div>
        {plan.items.length === 0 && <p className="design-hint">Belum ada objek.</p>}
        <ul className="design-items">
          {plan.items.map((item) => {
            const reason = reasonOf(item.key);
            const selected =
              (selection?.kind === 'item' && selection.key === item.key) ||
              (selection?.kind === 'structure' &&
                item.action === 'demolish' &&
                item.structureId === selection.id);
            const label =
              item.action === 'build'
                ? `${shapeLabel(item.shape)} ${meters(item.shape.lengthM)} × ${meters(item.shape.widthM)}`
                : `Bongkar bangunan #${item.structureId}`;
            const itemCost =
              item.action === 'build' && rules ? shapeCost(item.shape, rules.buildCost) : 0;
            return (
              <li key={item.key}>
                <button
                  type="button"
                  className={selected ? 'selected' : undefined}
                  onClick={() => selectPlanItem(item.key)}
                >
                  <span>{label}</span>
                  <span className="design-money">{formatMoney(itemCost)}</span>
                </button>
                {reason && <div className="design-problem">{reason}</div>}
              </li>
            );
          })}
        </ul>
      </div>

      <dl className="design-totals">
        <dt>Total biaya</dt>
        <dd>{formatMoney(cost)}</dd>
        <dt>Uang</dt>
        <dd>{formatMoney(money)}</dd>
        <dt>Uang tersisa</dt>
        <dd className={money - cost < 0 ? 'design-negative' : undefined}>
          {formatMoney(money - cost)}
        </dd>
      </dl>

      {planIssues.map((i) => (
        <div key={i.reason} className="design-problem">
          {i.reason}
        </div>
      ))}
      {message && <div className="design-problem">Ditolak: {message}</div>}

      <div className="design-actions">
        <button
          type="button"
          className="primary"
          disabled={!canApprove}
          onClick={() => void approvePlan()}
        >
          Setujui
        </button>
        <button type="button" disabled={plan.items.length === 0} onClick={cancelPlan}>
          Batal
        </button>
        <button
          type="button"
          disabled={!canRemove}
          title="Hapus objek terpilih dari rencana (Delete)"
          onClick={removeSelected}
        >
          Hapus objek
        </button>
      </div>
    </div>
  );
}

/** Numbers of the object being drawn or selected. */
function FocusBlock(props: {
  focus: FocusInfo;
  berth: BerthRules | null;
  shipClasses: readonly ShipClass[];
  canDemolish: boolean;
}) {
  const { focus, berth, shipClasses, canDemolish } = props;
  const quay = focus.quay;
  const smallest = [...shipClasses].sort((a, b) => a.lengthM - b.lengthM)[0];
  return (
    <div className="design-section design-focus">
      <div className="design-section-title">{focus.title}</div>
      <dl className="design-totals">
        <dt>Panjang</dt>
        <dd>{meters(focus.shape.lengthM)}</dd>
        <dt>Lebar</dt>
        <dd>{meters(focus.shape.widthM)}</dd>
        {focus.cost > 0 && (
          <>
            <dt>Biaya</dt>
            <dd>{formatMoney(focus.cost)}</dd>
          </>
        )}
        {quay && (
          <>
            <dt>Kedalaman di depan</dt>
            <dd>
              {quay.minDepthM === quay.maxDepthM
                ? meters(quay.minDepthM)
                : `${meters(quay.minDepthM)} – ${meters(quay.maxDepthM)}`}
            </dd>
          </>
        )}
      </dl>
      {quay && (
        <div>
          Kapal terbesar:{' '}
          {quay.largest ? <strong>{shipText(quay.largest)}</strong> : 'belum ada yang bisa sandar.'}
          {!quay.largest && smallest && berth && (
            <div className="design-hint">
              {smallest.name} butuh sisi depan {meters(smallest.lengthM + berth.safetyLengthM)}{' '}
              dengan kedalaman paling sedikit {meters(smallest.draftM + berth.depthMarginM)}.
            </div>
          )}
        </div>
      )}
      {focus.problem && <div className="design-problem">{focus.problem}</div>}
      {canDemolish && (
        <button type="button" onClick={demolishSelected}>
          Bongkar
        </button>
      )}
    </div>
  );
}
