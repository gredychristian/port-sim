// One button per upgrade (Task 25): shown in the panel of what it targets
// (an HMC's unit panel, a container yard's panel). Bought once, for the
// whole terminal; then it shows as bought.
import { useState } from 'react';
import { sendCommand } from '../../bridge/simClient';
import type { UpgradeItem } from '../../shared/types';
import { formatMoney } from '../../shared/units';
import { useGameStore } from '../store';

export function UpgradeButtons({ target }: { target: UpgradeItem['target'] }) {
  const items = useGameStore((s) => s.upgradeItems);
  const bought = useGameStore((s) => s.upgrades);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const list = items.filter((u) => u.target === target);
  if (list.length === 0) return null;

  const buy = async (id: string) => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    const result = await sendCommand({ type: 'buyUpgrade', upgradeId: id });
    setBusy(false);
    if (!result.ok) setMessage(result.reason);
  };

  return (
    <div className="upgrade-list">
      {list.map((u) =>
        bought.includes(u.id) ? (
          <div key={u.id} className="equipment-ok" title={u.description}>
            ✓ Upgrade: {u.name}
          </div>
        ) : (
          <button
            key={u.id}
            type="button"
            className="ship-panel-action"
            title={`${u.description} Berlaku untuk seluruh terminal.`}
            disabled={busy}
            onClick={() => void buy(u.id)}
          >
            Upgrade: {u.name} ({formatMoney(u.price)})
          </button>
        ),
      )}
      {message && <div className="ship-panel-warning">{message}</div>}
    </div>
  );
}
