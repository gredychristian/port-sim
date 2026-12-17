// Container yard panel (right side, 3D view): size, slots, capacity, and
// the use of the selected container yard (yard block). Left click on a
// container yard selects it; Impor / Ekspor changes its use for free
// (setYardUse command, GDD 4.5.5). The sim checks it like a plan.
import { useState } from 'react';
import { setSelectedId } from '../../bridge/selection';
import { sendCommand } from '../../bridge/simClient';
import type { ContainerFlow } from '../../shared/types';
import { yardLayout } from '../../shared/yard';
import { flowLabel } from '../design';
import { Icon } from '../icons';
import { useGameStore } from '../store';
import { TerminalUpgradeButtons } from './UpgradeButton';

const USES: readonly ContainerFlow[] = ['import', 'export'];

export function YardPanel() {
  const yard = useGameStore((s) => {
    const x = s.structures.find((v) => v.id === s.selectedId);
    return x?.type === 'yardBlock' ? x : null;
  });
  const rules = useGameStore((s) => s.buildRules);
  const designMode = useGameStore((s) => s.designMode);
  // Tiers added by upgrades (sim/upgrades.ts).
  const extraTiers = useGameStore((s) =>
    s.terminalUpgrades.reduce((n, u) => n + u.extraYardTiers, 0),
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  if (!yard || !rules || designMode) return null;

  const tiers = rules.yard.capacityTiers + extraTiers;
  const layout = yardLayout(yard, { ...rules.yard, capacityTiers: tiers });
  const pick = async (use: ContainerFlow) => {
    if (busy || use === yard.use) return;
    setBusy(true);
    setMessage(null);
    const result = await sendCommand({ type: 'setYardUse', blockId: yard.id, use });
    setBusy(false);
    if (!result.ok) setMessage(result.reason);
  };

  return (
    <div className="card inspector">
      <div className="card-head">
        <h2>Container yard #{yard.id}</h2>
        <button
          type="button"
          className="close-button"
          title="Tutup"
          onClick={() => setSelectedId(null)}
        >
          <Icon name="close" />
        </button>
      </div>
      <dl>
        <dt>Ukuran</dt>
        <dd>
          {Math.round(yard.lengthM)} × {Math.round(yard.widthM)} m
        </dd>
        <dt>Row × lajur</dt>
        <dd>
          {layout.rows} × {layout.lanes} ({layout.slots} slot)
        </dd>
        <dt>Kapasitas</dt>
        <dd>
          {layout.capacityTeu.toLocaleString('id-ID')} TEU ({tiers} tier)
        </dd>
      </dl>
      <div className="yard-use" role="group" aria-label="Peruntukan">
        <span>Peruntukan:</span>
        {USES.map((u) => (
          <button
            key={u}
            type="button"
            className={`use-${u}`}
            aria-pressed={yard.use === u}
            disabled={busy}
            onClick={() => void pick(u)}
          >
            {flowLabel(u)}
          </button>
        ))}
      </div>
      {message && <div className="text-danger">{message}</div>}
      <TerminalUpgradeButtons />
    </div>
  );
}
