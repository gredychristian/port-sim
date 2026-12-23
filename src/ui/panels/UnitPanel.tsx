// Unit panel (right side, the inspector of one piece of equipment): its
// name (renamed in the head, EntityHeader.tsx), kind, brand, model,
// status (with what it does or waits for at its post, UnitView.task),
// post, and condition, with the service (or repair) button
// of the maintenance screen. Shown while a unit is selected (click on it in
// the 3D view, or in the fleet list of the equipment screen). Posting
// (GDD 3.5) sends assignUnit: an HMC to a quay, an RTG or reach stacker to
// a container yard, a terminal truck to the terminal's pool. The sim
// checks it; when it refuses, the reason is shown. Container yards a yard
// machine does not fit (shared/yardFit.ts: an RTG of another span, a reach
// stacker without its free strip) are listed but cannot be chosen, with
// the reason below.
import { useState } from 'react';
import { sendCommand } from '../../bridge/simClient';
import { KIND_LABEL } from '../../shared/naming';
import type { UnitPost } from '../../shared/types';
import { yardMachineProblem } from '../../shared/yardFit';
import { ageText, postText, serviceText, unitStatus, useItem } from '../equipment';
import { useGameStore } from '../store';
import { EntityHeader } from './EntityHeader';
import { ConditionBar, ServiceButton } from './MaintenancePanel';
import { UnitUpgradeButton } from './UpgradeButton';

export function UnitPanel() {
  const unit = useGameStore((s) => s.fleet.units.find((u) => u.id === s.selectedId) ?? null);
  const item = useItem(unit?.equipmentId);
  const structures = useGameStore((s) => s.structures);
  const buildRules = useGameStore((s) => s.buildRules);
  const designMode = useGameStore((s) => s.designMode);
  const gameTime = useGameStore((s) => s.gameTime);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ unitId: number; text: string } | null>(null);
  const [choice, setChoice] = useState<number | null>(null);
  if (!unit || !item || designMode) return null;

  const kind = item.kind;
  const placeType =
    kind === 'hmc' ? 'quay' : kind === 'rtg' || kind === 'reachStacker' ? 'yardBlock' : null;
  const places = placeType ? structures.filter((s) => s.type === placeType) : [];
  // Why a yard machine cannot go to a place (null: it can).
  const unfit = new Map<number, string>();
  for (const p of places) {
    if (p.type !== 'yardBlock' || !buildRules) continue;
    const reason = yardMachineProblem(item, p, structures, buildRules.yard);
    if (reason) unfit.set(p.id, reason);
  }
  const fitting = places.filter((p) => !unfit.has(p.id));
  const postedId =
    unit.post?.at === 'quay'
      ? unit.post.quayId
      : unit.post?.at === 'yard'
        ? unit.post.blockId
        : null;
  const chosen =
    [choice, postedId].find((id) => id !== null && fitting.some((p) => p.id === id)) ??
    fitting[0]?.id ??
    null;
  const placeName = placeType === 'quay' ? 'Dermaga' : 'Container yard';

  const assign = async (post: UnitPost) => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    const result = await sendCommand({ type: 'assignUnit', unitId: unit.id, post });
    setBusy(false);
    if (!result.ok) setMessage({ unitId: unit.id, text: result.reason });
    // The tutorial card shows the reason too (GDD 7.5.7.3).
    useGameStore.setState({
      assignRejection: result.ok ? null : `${unit.name}: ${result.reason}`,
    });
  };
  const assignChosen = () => {
    if (chosen === null) return;
    void assign(
      placeType === 'quay' ? { at: 'quay', quayId: chosen } : { at: 'yard', blockId: chosen },
    );
  };
  const delivering = unit.state === 'delivering';
  const down = unit.state === 'broken' || unit.state === 'inService';
  const note = serviceText(unit, gameTime);

  return (
    <div className="card inspector">
      <EntityHeader key={unit.id} id={unit.id} name={unit.name} />
      <dl>
        <dt>Jenis</dt>
        <dd>{KIND_LABEL[kind]}</dd>
        <dt>Merek</dt>
        <dd>{item.brand}</dd>
        <dt>Model</dt>
        <dd>{item.model}</dd>
        <dt>Status</dt>
        <dd
          className={
            unit.state === 'broken' ? 'text-danger' : unit.travelHeld ? 'text-warning' : undefined
          }
        >
          {unit.task ?? unitStatus(unit, kind)}
          {note && <div className="muted">{note}</div>}
        </dd>
        {kind !== 'tug' && (
          <>
            <dt>Tugas</dt>
            <dd>{postText(unit.post, structures)}</dd>
          </>
        )}
        {!delivering && (
          <>
            <dt>Kondisi</dt>
            <dd>
              <ConditionBar pct={unit.conditionPct} />
            </dd>
            <dt>Umur</dt>
            <dd>{ageText(unit)}</dd>
            <dt>Jam pakai</dt>
            <dd>{unit.hoursUsed.toLocaleString('id-ID')} jam</dd>
          </>
        )}
      </dl>
      {!delivering && <ServiceButton unit={unit} />}
      {!delivering && <UnitUpgradeButton unit={unit} />}
      {kind === 'terminalTruck' && (
        <button
          type="button"
          className="action-button"
          disabled={busy || delivering || down || unit.post?.at === 'pool'}
          data-tutorial="assign"
          onClick={() => void assign({ at: 'pool' })}
        >
          Masukkan ke pool terminal
        </button>
      )}
      {placeType && places.length > 0 && (
        <div className="unit-assign">
          <select
            value={chosen ?? ''}
            aria-label={`${placeName} tujuan`}
            onChange={(e) => setChoice(Number(e.target.value))}
          >
            {chosen === null && <option value="">Tidak ada yang cocok</option>}
            {places.map((p) => (
              <option key={p.id} value={p.id} disabled={unfit.has(p.id)} title={unfit.get(p.id)}>
                {unfit.has(p.id) ? `${p.name} (tidak cocok)` : p.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="action-button"
            disabled={busy || delivering || down || chosen === null}
            data-tutorial="assign"
            onClick={assignChosen}
          >
            Tugaskan
          </button>
        </div>
      )}
      {unfit.size > 0 && (
        <ul className="muted unit-unfit">
          {[...unfit.values()].map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      )}
      {placeType && places.length === 0 && (
        <div className="muted">
          Belum ada {placeName.toLowerCase()}. Bangun dulu di mode desain.
        </div>
      )}
      {message && message.unitId === unit.id && <div className="text-danger">{message.text}</div>}
    </div>
  );
}
