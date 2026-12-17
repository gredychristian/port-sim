// Ship panel (right side): name, line, status, and how long the selected
// ship has waited at the anchorage. Shown while a ship is selected (click
// on it in the 3D view). The numbers come from the snapshots (store.ts).
import { setSelectedId } from '../../bridge/selection';
import type { ShipView } from '../../shared/protocol';
import { SECONDS_PER_HOUR, formatDuration } from '../../shared/time';
import { useGameStore } from '../store';

/** "Pergi dalam" turns red when less than this is left (display only). */
const WARN_LEFT_S = 4 * SECONDS_PER_HOUR;

function statusText(s: ShipView): string {
  switch (s.state) {
    case 'approaching':
      return 'Menuju anchorage';
    case 'anchored':
      return 'Menunggu tugboat di anchorage';
    case 'towing':
      return 'Ditarik tugboat';
    case 'berthed':
      return 'Sandar di dermaga';
    case 'departing':
      return s.leftAngry ? 'Pergi ke pelabuhan lain (terlalu lama menunggu)' : 'Berangkat';
    case 'left':
      return 'Sudah pergi';
  }
}

export function ShipPanel() {
  const ship = useGameStore((s) => s.ships.find((v) => v.id === s.selectedId) ?? null);
  const gameTime = useGameStore((s) => s.gameTime);
  const lineName = useGameStore(
    (s) => s.shippingLines.find((l) => l.id === ship?.lineId)?.name ?? ship?.lineId ?? '',
  );
  const shipClass = useGameStore((s) => s.shipClasses.find((c) => c.id === ship?.classId));
  if (!ship) return null;

  const left = ship.leaveAt !== null ? ship.leaveAt - gameTime : null;
  return (
    <div className="ship-panel">
      <div className="ship-panel-head">
        <h2>{ship.name}</h2>
        <button type="button" title="Tutup" onClick={() => setSelectedId(null)}>
          ×
        </button>
      </div>
      <dl>
        <dt>Shipping line</dt>
        <dd>{lineName}</dd>
        {shipClass && (
          <>
            <dt>Kelas</dt>
            <dd>
              {shipClass.name}, {shipClass.lengthM} m,{' '}
              {shipClass.capacityTeu.toLocaleString('id-ID')} TEU
            </dd>
          </>
        )}
        <dt>Status</dt>
        <dd>{statusText(ship)}</dd>
        {ship.anchoredSince !== null && (
          <>
            <dt>Lama menunggu</dt>
            <dd>{formatDuration(gameTime - ship.anchoredSince)}</dd>
          </>
        )}
        {left !== null && (
          <>
            <dt>Pergi dalam</dt>
            <dd className={left < WARN_LEFT_S ? 'ship-panel-warning' : undefined}>
              {formatDuration(left)}
            </dd>
          </>
        )}
      </dl>
    </div>
  );
}
