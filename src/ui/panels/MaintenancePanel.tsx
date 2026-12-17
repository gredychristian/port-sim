// Maintenance screen (GDD 1.3.2.2, 3.5, 5.5 and 7.3): every unit with its
// condition, age, hours run, and status, a button to service it (or repair
// it when broken) with what that costs now, and the last breakdowns and
// work accidents. Opened with the "Perawatan" button of the top bar. The
// button sends scheduleService; the sim checks it (sim/systems/maintenance.ts),
// and when it refuses, the reason is shown. Broken units come first, then
// the most worn. A click on a row selects the unit (the unit panel).
import { useState } from 'react';
import { setSelectedId } from '../../bridge/selection';
import { sendCommand } from '../../bridge/simClient';
import type { UnitView } from '../../shared/protocol';
import { formatGameClock, formatGameDate, gameTimeToDate } from '../../shared/time';
import type { Incident } from '../../shared/types';
import { formatMoney } from '../../shared/units';
import {
  KIND_LABEL,
  ageText,
  conditionClass,
  itemName,
  serviceBlocked,
  serviceLabel,
  serviceText,
  unitStatus,
} from '../equipment';
import { useGameStore } from '../store';

function closePanel(): void {
  useGameStore.setState({ maintenanceOpen: false });
}

/** Broken first, then being repaired or serviced, then the lowest condition. */
function order(a: UnitView, b: UnitView): number {
  const rank = (u: UnitView) => (u.state === 'broken' ? 0 : u.state === 'inService' ? 1 : 2);
  return rank(a) - rank(b) || a.conditionPct - b.conditionPct || a.id - b.id;
}

/** The service (or repair) button of one unit, with its cost, and the sim's answer. */
export function ServiceButton({ unit }: { unit: UnitView }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ unitId: number; text: string } | null>(null);
  const blocked = serviceBlocked(unit);

  const send = async () => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    const result = await sendCommand({ type: 'scheduleService', unitId: unit.id });
    setBusy(false);
    if (!result.ok) setMessage({ unitId: unit.id, text: result.reason });
  };

  return (
    <div className="maintenance-action">
      {blocked ? (
        <span className="equipment-muted">{blocked}</span>
      ) : (
        <button
          type="button"
          className={unit.state === 'broken' ? 'maintenance-repair' : undefined}
          disabled={busy}
          title={`${serviceLabel(unit)}: ${formatMoney(unit.serviceCost)}`}
          onClick={(e) => {
            e.stopPropagation(); // do not also select the row
            void send();
          }}
        >
          {serviceLabel(unit)} · {formatMoney(unit.serviceCost)}
        </button>
      )}
      {message && message.unitId === unit.id && (
        <div className="ship-panel-warning">{message.text}</div>
      )}
    </div>
  );
}

/** A condition bar with its percent. */
export function ConditionBar({ pct }: { pct: number }) {
  return (
    <span className={conditionClass(pct)} title={`Kondisi ${pct}%`}>
      <span className="condition-bar">
        <span style={{ width: `${pct}%` }} />
      </span>
      {pct}%
    </span>
  );
}

const FAULT_TEXT: Record<Incident['kind'], string> = {
  breakdown: 'Rusak',
  accident: 'Kecelakaan kerja',
};

export function MaintenancePanel() {
  const open = useGameStore((s) => s.maintenanceOpen);
  const designMode = useGameStore((s) => s.designMode);
  const equipment = useGameStore((s) => s.equipment);
  const fleet = useGameStore((s) => s.fleet);
  const gameTime = useGameStore((s) => s.gameTime);
  const startDate = useGameStore((s) => s.startDate);
  const selectedId = useGameStore((s) => s.selectedId);
  if (!open || designMode) return null;

  const itemOf = (id: string) => equipment.find((i) => i.id === id);
  const units = fleet.units.filter((u) => u.state !== 'onOrder').sort(order);
  const when = (t: number) => {
    if (!startDate) return '';
    const d = gameTimeToDate(t, startDate);
    return `${formatGameDate(d)} ${formatGameClock(d)}`;
  };

  return (
    <div className="equipment-panel" role="dialog" aria-label="Perawatan">
      <div className="ship-panel-head">
        <h2>Perawatan</h2>
        <button type="button" title="Tutup" onClick={closePanel}>
          ×
        </button>
      </div>
      <div className="equipment-muted">
        Kondisi alat turun saat bekerja dan seiring umur. Makin rendah kondisinya, makin sering alat
        rusak atau mengalami kecelakaan kerja. Servis memulihkan kondisi, tetapi alat tua tidak
        kembali seperti baru. Alat yang diservis atau rusak berhenti bekerja.
      </div>

      <h3>Alat</h3>
      {units.length === 0 ? (
        <div className="equipment-muted">Belum punya alat.</div>
      ) : (
        <table className="equipment-table equipment-fleet">
          <thead>
            <tr>
              <th>Alat</th>
              <th>Status</th>
              <th>Kondisi</th>
              <th>Umur</th>
              <th>Jam pakai</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {units.map((u) => {
              const item = itemOf(u.equipmentId);
              const note = serviceText(u, gameTime);
              return (
                <tr
                  key={u.id}
                  className={u.id === selectedId ? 'selected' : undefined}
                  title="Klik untuk memilih alat ini"
                  onClick={() => setSelectedId(u.id)}
                >
                  <td>
                    {item ? KIND_LABEL[item.kind] : u.equipmentId} #{u.id}
                    {item && <div className="equipment-muted">{itemName(item)}</div>}
                  </td>
                  <td className={u.state === 'broken' ? 'ship-panel-warning' : undefined}>
                    {unitStatus(u, item?.kind)}
                    {note && <div className="equipment-muted">{note}</div>}
                  </td>
                  <td>
                    <ConditionBar pct={u.conditionPct} />
                  </td>
                  <td className="equipment-number">{ageText(u)}</td>
                  <td className="equipment-number">{u.hoursUsed.toLocaleString('id-ID')} jam</td>
                  <td>
                    <ServiceButton unit={u} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      <h3>Kerusakan dan kecelakaan terakhir</h3>
      {fleet.incidents.length === 0 ? (
        <div className="equipment-muted">Belum ada.</div>
      ) : (
        <table className="equipment-table">
          <tbody>
            {fleet.incidents.map((x, i) => {
              const item = itemOf(x.equipmentId);
              return (
                <tr key={`${x.at}-${x.unitId}-${i}`}>
                  <td className="equipment-number">{when(x.at)}</td>
                  <td>
                    {item ? KIND_LABEL[item.kind] : x.equipmentId} #{x.unitId}
                  </td>
                  <td className={x.kind === 'accident' ? 'ship-panel-warning' : undefined}>
                    {FAULT_TEXT[x.kind]}
                  </td>
                  <td className="equipment-number">kondisi {Math.round(x.condition * 100)}%</td>
                  <td className="equipment-number">
                    {x.fine > 0 ? `denda ${formatMoney(x.fine)}` : ''}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
