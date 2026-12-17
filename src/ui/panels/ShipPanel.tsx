// Ship panel (right side): name, line, status, and how long the selected
// ship has waited at the anchorage. Shown while a ship is selected (click
// on it in the 3D view). The numbers come from the snapshots (store.ts).
// A ship waiting at the anchorage has the "Kirim tugboat" button
// (dispatchTug, GDD 3.4.4); when the sim refuses, the reason is shown.
// A carrier bringing bought equipment needs no tugboat: the panel shows
// what it still has on board instead. From berthing on, the panel shows
// the KPI of the visit (GDD 5.4): berth time, moves, moves per hour per crane.
// A ship of a contract shows its SLA limits (GDD 5.3) and how close it is to them.
import { useState } from 'react';
import { setSelectedId } from '../../bridge/selection';
import { sendCommand } from '../../bridge/simClient';
import type { ShipView } from '../../shared/protocol';
import { SECONDS_PER_HOUR, formatDuration } from '../../shared/time';
import { itemName, useItem } from '../equipment';
import { useGameStore } from '../store';

/** "Pergi dalam" turns red when less than this is left (display only). */
const WARN_LEFT_S = 4 * SECONDS_PER_HOUR;

function carrierStatus(s: ShipView): string {
  switch (s.state) {
    case 'approaching':
      return 'Menuju anchorage';
    case 'anchored':
      return 'Menunggu dermaga kosong';
    case 'towing':
      return 'Menuju dermaga (tanpa tugboat)';
    case 'berthed':
      return 'Sandar, membongkar alat';
    default:
      return 'Berangkat';
  }
}

function statusText(s: ShipView): string {
  if (s.cargo) return carrierStatus(s);
  switch (s.state) {
    case 'approaching':
      return 'Menuju anchorage';
    case 'anchored':
      return s.tugComing ? 'Tugboat dalam perjalanan' : 'Menunggu tugboat di anchorage';
    case 'towing':
      return 'Ditarik tugboat ke dermaga';
    case 'berthed':
      if (s.tugComing) return 'Tugboat datang untuk mengantar keluar';
      if (s.imports > 0) return 'Sandar, sedang dibongkar';
      return s.exports > 0 ? 'Sandar, sedang dimuat' : 'Sandar di dermaga';
    case 'departing':
      if (s.leftAngry) return 'Pergi ke pelabuhan lain (terlalu lama menunggu)';
      return s.tugComing ? 'Diantar tugboat keluar' : 'Berangkat';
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
  const cargoItem = useItem(ship?.cargo?.equipmentId);
  const towsStopped = useGameStore((s) => s.weather?.towsStopped ?? false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ shipId: number; text: string } | null>(null);
  if (!ship) return null;

  const left = ship.leaveAt !== null ? ship.leaveAt - gameTime : null;
  // SLA: wait so far (at anchor, or the whole wait once fetched), berth time so far.
  const waitSoFar =
    ship.anchoredSince !== null ? gameTime - ship.anchoredSince : (ship.waitedS ?? null);
  const berthSoFar = ship.kpi?.berthS ?? null;
  const canDispatch = ship.state === 'anchored' && !ship.tugComing && !ship.cargo;
  const dispatch = async () => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    const result = await sendCommand({ type: 'dispatchTug', shipId: ship.id });
    setBusy(false);
    if (!result.ok) setMessage({ shipId: ship.id, text: result.reason });
  };
  return (
    <div className="ship-panel">
      <div className="ship-panel-head">
        <h2>{ship.name}</h2>
        <button type="button" title="Tutup" onClick={() => setSelectedId(null)}>
          ×
        </button>
      </div>
      <dl>
        {ship.cargo ? (
          <>
            <dt>Muatan</dt>
            <dd>
              {ship.cargo.count > 0
                ? `${ship.cargo.count} × ${cargoItem ? itemName(cargoItem) : ship.cargo.equipmentId}`
                : 'Kosong'}
            </dd>
          </>
        ) : (
          <>
            <dt>Shipping line</dt>
            <dd>{lineName}</dd>
          </>
        )}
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
        {ship.waitedS !== null && (
          <>
            <dt>Waktu tunggu</dt>
            <dd>{formatDuration(ship.waitedS)} (dihitung ke SLA)</dd>
          </>
        )}
        {ship.sla && (
          <>
            <dt>SLA tunggu</dt>
            <dd
              className={
                waitSoFar !== null && waitSoFar > ship.sla.maxWaitS
                  ? 'ship-panel-warning'
                  : undefined
              }
            >
              maks {formatDuration(ship.sla.maxWaitS)}
              {waitSoFar !== null && waitSoFar > ship.sla.maxWaitS && ' (lewat, kena denda)'}
            </dd>
            <dt>SLA sandar</dt>
            <dd
              className={
                berthSoFar !== null && berthSoFar > ship.sla.maxBerthS
                  ? 'ship-panel-warning'
                  : undefined
              }
            >
              maks {formatDuration(ship.sla.maxBerthS)}
              {berthSoFar !== null && berthSoFar > ship.sla.maxBerthS && ' (lewat, kena denda)'}
            </dd>
          </>
        )}
        {ship.weatherS > 0 && (
          <>
            <dt>Tertahan cuaca</dt>
            <dd title="Tetap dihitung ke SLA kontrak">{formatDuration(ship.weatherS)}</dd>
          </>
        )}
        {ship.berthId !== null && (
          <>
            <dt>Dermaga</dt>
            <dd>#{ship.berthId}</dd>
          </>
        )}
        {!ship.cargo && ship.state !== 'departing' && (
          <>
            <dt>Container bongkar</dt>
            <dd>{ship.imports > 0 ? `${ship.imports} di kapal` : 'Selesai'}</dd>
            <dt>Container muat</dt>
            <dd>{ship.exports > 0 ? `${ship.exports} belum dimuat` : 'Selesai'}</dd>
          </>
        )}
        {ship.kpi && (
          <>
            <dt>Berth time</dt>
            <dd>{formatDuration(ship.kpi.berthS)}</dd>
            <dt>Moves</dt>
            <dd>
              {ship.kpi.discharged + ship.kpi.loaded} ({ship.kpi.discharged} bongkar,{' '}
              {ship.kpi.loaded} muat)
            </dd>
            <dt>Moves per jam per crane</dt>
            <dd>{ship.kpi.craneRate === null ? '-' : ship.kpi.craneRate.toFixed(1)}</dd>
          </>
        )}
        {ship.state === 'berthed' &&
          ship.imports === 0 &&
          ship.exports === 0 &&
          !ship.cargo &&
          !ship.tugComing && (
            <>
              <dt>Keluar</dt>
              <dd>menunggu tugboat</dd>
            </>
          )}
      </dl>
      {ship.workHeld && <div className="ship-panel-warning">{ship.workHeld}</div>}
      {towsStopped &&
        !ship.cargo &&
        (ship.state === 'anchored' ||
          (ship.state === 'berthed' && ship.imports === 0 && ship.exports === 0)) && (
          <div className="ship-panel-warning">
            Angin terlalu kencang: tugboat belum bisa menarik kapal sampai angin reda.
          </div>
        )}
      {canDispatch && (
        <button
          type="button"
          className="ship-panel-action"
          disabled={busy}
          onClick={() => void dispatch()}
        >
          Kirim tugboat
        </button>
      )}
      {message && message.shipId === ship.id && (
        <div className="ship-panel-warning">{message.text}</div>
      )}
    </div>
  );
}
