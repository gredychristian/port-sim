// Unit panel (right side, the inspector of one piece of equipment): its
// model, status, and post. Shown while a unit is selected (click on it in
// the 3D view, or in the fleet list of the equipment screen). Posting
// (GDD 3.5) sends assignUnit: an HMC to a quay, an RTG or reach stacker to
// a container yard, a terminal truck to the terminal's pool. The sim
// checks it; when it refuses, the reason is shown.
import { useState } from 'react';
import { setSelectedId } from '../../bridge/selection';
import { sendCommand } from '../../bridge/simClient';
import type { UnitPost } from '../../shared/types';
import { KIND_LABEL, itemName, postText, unitStatus, useItem } from '../equipment';
import { useGameStore } from '../store';

export function UnitPanel() {
  const unit = useGameStore((s) => s.fleet.units.find((u) => u.id === s.selectedId) ?? null);
  const item = useItem(unit?.equipmentId);
  const structures = useGameStore((s) => s.structures);
  const designMode = useGameStore((s) => s.designMode);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ unitId: number; text: string } | null>(null);
  const [choice, setChoice] = useState<number | null>(null);
  if (!unit || !item || designMode) return null;

  const kind = item.kind;
  const placeType =
    kind === 'hmc' ? 'quay' : kind === 'rtg' || kind === 'reachStacker' ? 'yardBlock' : null;
  const places = placeType ? structures.filter((s) => s.type === placeType) : [];
  const postedId =
    unit.post?.at === 'quay'
      ? unit.post.quayId
      : unit.post?.at === 'yard'
        ? unit.post.blockId
        : null;
  const chosen =
    [choice, postedId].find((id) => id !== null && places.some((p) => p.id === id)) ??
    places[0]?.id ??
    null;
  const placeName = placeType === 'quay' ? 'Dermaga' : 'Container yard';

  const assign = async (post: UnitPost) => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    const result = await sendCommand({ type: 'assignUnit', unitId: unit.id, post });
    setBusy(false);
    if (!result.ok) setMessage({ unitId: unit.id, text: result.reason });
  };
  const assignChosen = () => {
    if (chosen === null) return;
    void assign(
      placeType === 'quay' ? { at: 'quay', quayId: chosen } : { at: 'yard', blockId: chosen },
    );
  };
  const delivering = unit.state === 'delivering';

  return (
    <div className="ship-panel">
      <div className="ship-panel-head">
        <h2>
          {KIND_LABEL[kind]} #{unit.id}
        </h2>
        <button type="button" title="Tutup" onClick={() => setSelectedId(null)}>
          ×
        </button>
      </div>
      <dl>
        <dt>Model</dt>
        <dd>{itemName(item)}</dd>
        <dt>Status</dt>
        <dd>{unitStatus(unit, kind)}</dd>
        {kind !== 'tug' && (
          <>
            <dt>Tugas</dt>
            <dd>{postText(unit.post, structures)}</dd>
          </>
        )}
      </dl>
      {kind === 'terminalTruck' && (
        <button
          type="button"
          className="ship-panel-action"
          disabled={busy || delivering || unit.post?.at === 'pool'}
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
            {places.map((p) => (
              <option key={p.id} value={p.id}>
                {placeName} #{p.id}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="ship-panel-action"
            disabled={busy || delivering || chosen === null}
            onClick={assignChosen}
          >
            Tugaskan
          </button>
        </div>
      )}
      {placeType && places.length === 0 && (
        <div className="equipment-muted">
          Belum ada {placeName.toLowerCase()}. Bangun dulu di mode desain.
        </div>
      )}
      {message && message.unitId === unit.id && (
        <div className="ship-panel-warning">{message.text}</div>
      )}
    </div>
  );
}
