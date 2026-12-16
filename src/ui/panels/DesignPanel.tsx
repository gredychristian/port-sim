// Plan panel of the design mode (GDD 4.5): tools, the plan's objects,
// total cost against the money, and Setujui / Batal / Hapus objek.
import { shapeCost } from '../../shared/plan';
import { formatMoney } from '../../shared/units';
import {
  TEST_BOX_SIZE,
  approvePlan,
  canRemoveSelected,
  cancelPlan,
  demolishSelected,
  removeSelected,
  selectPlanItem,
  setPlanTool,
  shapeLabel,
  usePlanCheck,
} from '../design';
import { useGameStore, type PlanTool } from '../store';

const TOOLS: { tool: PlanTool; label: string; hint: string }[] = [
  { tool: 'select', label: 'Pilih', hint: 'Klik objek untuk memilihnya.' },
  {
    tool: 'testBox',
    label: 'Kotak uji',
    hint: `Klik daratan untuk menaruh kotak uji ${TEST_BOX_SIZE.lengthM} × ${TEST_BOX_SIZE.widthM} m.`,
  },
];

export function DesignPanel() {
  const plan = useGameStore((s) => s.plan);
  const tool = useGameStore((s) => s.planTool);
  const selection = useGameStore((s) => s.planSelection);
  const structures = useGameStore((s) => s.structures);
  const money = useGameStore((s) => s.money);
  const buildCosts = useGameStore((s) => s.buildCosts);
  const busy = useGameStore((s) => s.planBusy);
  const message = useGameStore((s) => s.planMessage);
  const canRemove = useGameStore(canRemoveSelected);
  const check = usePlanCheck();

  const cost = check?.cost ?? 0;
  const issues = check?.issues ?? [];
  const reasonOf = (key: number) => issues.find((i) => i.key === key)?.reason;
  // An empty plan is not an error to show; the hint says what to do.
  const planIssues = issues.filter((i) => i.key === null && plan.items.length > 0);
  const canApprove = !busy && check !== null && issues.length === 0;

  const selectedStructure =
    selection?.kind === 'structure' ? structures.find((s) => s.id === selection.id) : undefined;
  const isMarked =
    selectedStructure !== undefined &&
    plan.items.some((i) => i.action === 'demolish' && i.structureId === selectedStructure.id);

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
      <p className="design-hint">{TOOLS.find((t) => t.tool === tool)?.hint}</p>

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
                ? `${shapeLabel(item.shape)} ${item.shape.lengthM} × ${item.shape.widthM} m`
                : `Bongkar bangunan #${item.structureId}`;
            const itemCost =
              item.action === 'build' && buildCosts ? shapeCost(item.shape, buildCosts) : 0;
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

      {selectedStructure && (
        <div className="design-section">
          <div className="design-section-title">
            Terpilih: {shapeLabel(selectedStructure)} #{selectedStructure.id} (sudah dibangun)
          </div>
          {!isMarked && (
            <button type="button" onClick={demolishSelected}>
              Bongkar
            </button>
          )}
        </div>
      )}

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
