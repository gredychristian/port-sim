// Upgrade buttons (Task 25). UnitUpgradeButton: the next speed level of
// one unit, in the unit panel. TerminalUpgradeButtons: the next level of
// each terminal upgrade (more yard tiers), in the container yard panel.
// The sim says the price and whether a level is left (UnitView,
// TerminalUpgradeView); a refused purchase shows its reason.
import { useState } from 'react';
import { sendCommand } from '../../bridge/simClient';
import type { Command, UnitView } from '../../shared/protocol';
import { formatMoney } from '../../shared/units';
import { useGameStore } from '../store';

/** Sends one upgrade command; the reason when it is refused. */
function useBuy() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const buy = async (cmd: Command) => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    const result = await sendCommand(cmd);
    setBusy(false);
    if (!result.ok) setMessage(result.reason);
  };
  return { busy, message, buy };
}

const percent = (factor: number) => `+${Math.round((factor - 1) * 100)}%`;

export function UnitUpgradeButton({ unit }: { unit: UnitView }) {
  const upgrade = useGameStore((s) => s.unitUpgrade);
  const kind = useGameStore((s) => s.equipment.find((e) => e.id === unit.equipmentId)?.kind);
  const { busy, message, buy } = useBuy();
  if (!upgrade || !kind || !upgrade.kinds.includes(kind)) return null;

  const max = upgrade.levels.length;
  const now = unit.speedLevel > 0 ? upgrade.levels[unit.speedLevel - 1] : undefined;
  const next = upgrade.levels[unit.speedLevel];
  const delivering = unit.state === 'onOrder' || unit.state === 'delivering';
  return (
    <div className="upgrade-list">
      <div className="equipment-muted" title={upgrade.description}>
        {upgrade.name}: tingkat {unit.speedLevel} dari {max}
        {now ? ` (${percent(now.speedFactor)} kecepatan)` : ''}
      </div>
      {next && unit.upgradeCost !== null && (
        <button
          type="button"
          className="ship-panel-action"
          title={upgrade.description}
          disabled={busy || delivering}
          onClick={() => void buy({ type: 'upgradeUnit', unitId: unit.id })}
        >
          Upgrade ke tingkat {unit.speedLevel + 1} ({percent(next.speedFactor)}) ·{' '}
          {formatMoney(unit.upgradeCost)}
        </button>
      )}
      {message && <div className="ship-panel-warning">{message}</div>}
    </div>
  );
}

export function TerminalUpgradeButtons() {
  const list = useGameStore((s) => s.terminalUpgrades);
  const { busy, message, buy } = useBuy();
  if (list.length === 0) return null;
  return (
    <div className="upgrade-list">
      {list.map((u) => (
        <div key={u.id}>
          <div className="equipment-muted" title={u.description}>
            {u.name}: tingkat {u.level} dari {u.maxLevel}
            {u.extraYardTiers > 0 ? ` (+${u.extraYardTiers} tier)` : ''}
          </div>
          {u.nextCost !== null && (
            <button
              type="button"
              className="ship-panel-action"
              title={`${u.description} Berlaku untuk semua container yard.`}
              disabled={busy}
              onClick={() => void buy({ type: 'upgradeTerminal', upgradeId: u.id })}
            >
              Upgrade ke tingkat {u.level + 1} · {formatMoney(u.nextCost)}
            </button>
          )}
        </div>
      ))}
      {message && <div className="ship-panel-warning">{message}</div>}
    </div>
  );
}
