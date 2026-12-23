// Container yard panel (right side, 3D view): name (renamed in the head,
// EntityHeader.tsx), kind, size, slots, capacity, and the use of the
// selected container yard (yard block). Left click on a
// container yard selects it; Impor / Ekspor changes its use for free
// (setYardUse command, GDD 4.5.5). The sim checks it like a plan.
// An export yard lists its containers per ship they wait for: each goes
// only on board the ship of its contract (Snapshot.exportStock).
import { useState } from 'react';
import { sendCommand } from '../../bridge/simClient';
import { KIND_LABEL } from '../../shared/naming';
import type { ContainerFlow } from '../../shared/types';
import { isLegacyYard, yardLayout, yardSizeText } from '../../shared/yard';
import { flowLabel } from '../design';
import { useGameStore } from '../store';
import { EntityHeader } from './EntityHeader';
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
  const allStock = useGameStore((s) => s.exportStock);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  if (!yard || !rules || designMode) return null;
  const stock = allStock.filter((x) => x.blockId === yard.id);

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
      <EntityHeader key={yard.id} id={yard.id} name={yard.name} />
      <dl>
        <dt>Jenis</dt>
        <dd>{KIND_LABEL[yard.kind]}</dd>
        <dt>Ukuran</dt>
        <dd>
          {yardSizeText(layout.lanes, layout.rows)}
          {isLegacyYard(yard) && <div className="text-muted">Tata letak lama: jalur alat 15 m</div>}
          {yard.noEndBuffer && (
            <div className="text-muted">Tanpa zona buffer. Bongkar lalu bangun ulang.</div>
          )}
        </dd>
        <dt>Kapasitas</dt>
        <dd>
          {layout.capacityTeu.toLocaleString('id-ID')} TEU ({tiers} tier)
        </dd>
        {(yard.use === 'export' || stock.length > 0) && (
          <>
            <dt>Ekspor per kapal</dt>
            <dd>
              {stock.length === 0
                ? 'Kosong'
                : stock.map((x) => (
                    <div key={x.shipId}>
                      {x.shipName}: {x.count.toLocaleString('id-ID')} container
                    </div>
                  ))}
            </dd>
          </>
        )}
      </dl>
      <div className="yard-use" role="group" aria-label="Peruntukan">
        <span>Peruntukan:</span>
        {USES.map((u) => (
          <button
            key={u}
            type="button"
            className={`use-${u}`}
            data-tutorial={`yard-${u}`}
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
