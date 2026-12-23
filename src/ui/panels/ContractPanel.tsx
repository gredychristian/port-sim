// Contract screen (GDD 5.3 and 7.3): the offers of the shipping lines, to
// accept or reject (acceptContract, rejectContract), the accepted contracts
// with where their ship is, and the last closed ones with their SLA result.
// Opened with the "Kontrak" button of the top bar. In the MVP one contract
// is one ship call: its ship comes at the time shown and waits at the
// anchorage until a free tugboat fetches it by itself (GDD 3.4.3).
import { useState } from 'react';
import { setSelectedId } from '../../bridge/selection';
import { sendCommand } from '../../bridge/simClient';
import type { ShipView } from '../../shared/protocol';
import {
  formatDuration,
  formatGameClock,
  formatGameDate,
  gameTimeToDate,
  type GameStartDate,
} from '../../shared/time';
import type {
  Contract,
  ContractOffer,
  ContractOutcome,
  ContractTerms,
  ShippingLine,
} from '../../shared/types';
import { formatMoney } from '../../shared/units';
import { useGameStore } from '../store';
import { ScreenFrame } from './ScreenFrame';

const OUTCOME_TEXT: Record<ContractOutcome, string> = {
  met: 'Tepat SLA',
  late: 'Terlambat',
  missed: 'Kapal pergi',
};

function lineName(lines: readonly ShippingLine[], id: string): string {
  return lines.find((l) => l.id === id)?.name ?? id;
}

/** "3 Jan 2027 14:00 (dalam 20 j 00 m)" */
function whenText(at: number, gameTime: number, start: GameStartDate | null): string {
  const date = start ? gameTimeToDate(at, start) : null;
  const abs = date ? `${formatGameDate(date)} ${formatGameClock(date)}` : '';
  const left = at - gameTime;
  return left > 0 ? `${abs} (dalam ${formatDuration(left)})` : abs;
}

function Terms({ t }: { t: ContractTerms }) {
  return (
    <>
      <td className="num">
        {t.importTeu} TEU bongkar
        <div className="muted">{t.exportTeu} TEU muat</div>
      </td>
      <td className="num">
        {formatMoney(t.stevedoringPerBox[20])} / 20 ft
        <div className="muted">{formatMoney(t.stevedoringPerBox[40])} / 40 ft</div>
      </td>
      <td>
        Tunggu maks {formatDuration(t.sla.maxWaitS)}
        <div className="muted">Sandar maks {formatDuration(t.sla.maxBerthS)}</div>
      </td>
      <td className="num">
        {formatMoney(t.latePenaltyPerHour)} / jam telat
        <div className="muted">{formatMoney(t.missPenalty)} bila kapal pergi</div>
      </td>
    </>
  );
}

function OfferRow({ offer }: { offer: ContractOffer }) {
  const lines = useGameStore((s) => s.shippingLines);
  // The ship gets its name ("Feeder 4") once the offer is accepted.
  const className = useGameStore(
    (s) => s.shipClasses.find((c) => c.id === offer.classId)?.name ?? offer.classId,
  );
  const gameTime = useGameStore((s) => s.gameTime);
  const start = useGameStore((s) => s.startDate);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const answer = async (type: 'acceptContract' | 'rejectContract') => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    const result = await sendCommand({ type, offerId: offer.id });
    setBusy(false);
    if (!result.ok) setMessage(result.reason);
  };

  return (
    <tr>
      <td>
        <strong>{lineName(lines, offer.lineId)}</strong>
        <div className="muted">Kapal {className}</div>
      </td>
      <td>
        {whenText(offer.arriveAt, gameTime, start)}
        <div className="muted">Berlaku {formatDuration(offer.expiresAt - gameTime)} lagi</div>
      </td>
      <Terms t={offer} />
      <td>
        <div className="row-actions">
          <button
            type="button"
            className="primary"
            disabled={busy}
            data-tutorial="contract-accept"
            onClick={() => void answer('acceptContract')}
          >
            Terima
          </button>
          <button type="button" disabled={busy} onClick={() => void answer('rejectContract')}>
            Tolak
          </button>
        </div>
        {message && <div className="text-danger">{message}</div>}
      </td>
    </tr>
  );
}

function shipText(c: Contract, ship: ShipView | undefined, gameTime: number): string {
  if (!c.arrived) {
    const left = c.arriveAt - gameTime;
    return left > 0 ? `Datang dalam ${formatDuration(left)}` : 'Segera masuk peta';
  }
  if (!ship) return 'Selesai';
  switch (ship.state) {
    case 'approaching':
      return 'Menuju anchorage';
    case 'anchored':
      return ship.tugComing ? 'Tugboat dalam perjalanan' : 'Menunggu tugboat di anchorage';
    case 'towing':
      return ship.towedBack ? 'Ditarik kembali ke anchorage' : 'Ditarik ke dermaga';
    case 'berthed':
      return 'Sandar di dermaga';
    default:
      return 'Berangkat';
  }
}

function ActiveRow({ c }: { c: Contract }) {
  const lines = useGameStore((s) => s.shippingLines);
  const gameTime = useGameStore((s) => s.gameTime);
  const ship = useGameStore((s) => s.ships.find((v) => v.id === c.shipId));
  const waiting = ship?.state === 'anchored' && !ship.tugComing && ship.anchoredSince !== null;
  const waitLeft = waiting ? ship.anchoredSince! + c.sla.maxWaitS - gameTime : null;
  return (
    <tr
      className={ship ? undefined : 'muted'}
      title={ship ? 'Klik untuk memilih kapal ini' : undefined}
      onClick={ship ? () => setSelectedId(ship.id) : undefined}
    >
      <td>
        <strong>{c.shipName}</strong>
        <div className="muted">{lineName(lines, c.lineId)}</div>
      </td>
      <td>
        {shipText(c, ship, gameTime)}
        {waitLeft !== null && (
          <div className={waitLeft < 0 ? 'text-danger' : 'muted'}>
            {waitLeft >= 0
              ? `SLA tunggu habis dalam ${formatDuration(waitLeft)}`
              : `SLA tunggu lewat ${formatDuration(-waitLeft)}`}
          </div>
        )}
      </td>
      <Terms t={c} />
    </tr>
  );
}

export function ContractPanel() {
  const open = useGameStore((s) => s.screen === 'contracts');
  const designMode = useGameStore((s) => s.designMode);
  const contracts = useGameStore((s) => s.contracts);
  const lines = useGameStore((s) => s.shippingLines);
  if (!open || designMode) return null;

  return (
    <ScreenFrame
      screen="contracts"
      title="Kontrak"
      intro={
        <>
          Satu kontrak = satu kali kunjungan kapal. Kapal menunggu di anchorage sampai dijemput
          tugboat yang bebas, bila ada dermaga yang cocok (klik kapalnya untuk melihat alasannya
          bila belum dijemput). Lewat SLA kena denda per jam, dan kapal yang menunggu lebih dari 24
          jam pergi ke pelabuhan lain.
        </>
      }
    >
      <h3>Tawaran</h3>
      {contracts.offers.length === 0 ? (
        <div className="muted">Belum ada tawaran. Tawaran datang dari waktu ke waktu.</div>
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th>Shipping line</th>
              <th>Jadwal datang</th>
              <th>Container</th>
              <th>Tarif bongkar muat</th>
              <th>SLA</th>
              <th>Denda</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {contracts.offers.map((o) => (
              <OfferRow key={o.id} offer={o} />
            ))}
          </tbody>
        </table>
      )}

      <h3>Berjalan</h3>
      {contracts.active.length === 0 ? (
        <div className="muted">Belum ada kontrak yang diterima.</div>
      ) : (
        <table className="data-table selectable">
          <tbody>
            {contracts.active.map((c) => (
              <ActiveRow key={c.id} c={c} />
            ))}
          </tbody>
        </table>
      )}

      <h3>Riwayat</h3>
      {contracts.history.length === 0 ? (
        <div className="muted">Belum ada kontrak yang selesai.</div>
      ) : (
        <table className="data-table">
          <tbody>
            {contracts.history.map((r) => (
              <tr key={r.id}>
                <td>
                  <strong>{r.shipName}</strong>
                  <div className="muted">{lineName(lines, r.lineId)}</div>
                </td>
                <td className={r.outcome === 'met' ? 'text-ok' : 'text-danger'}>
                  {OUTCOME_TEXT[r.outcome]}
                </td>
                <td>
                  Tunggu {formatDuration(r.waitedS)}
                  {r.outcome !== 'missed' && (
                    <div className="muted">Sandar {formatDuration(r.berthS)}</div>
                  )}
                  {r.weatherS > 0 && (
                    <div
                      className="muted"
                      title="Waktu kapal tertahan cuaca. Tetap dihitung ke SLA."
                    >
                      Tertahan cuaca {formatDuration(r.weatherS)}
                    </div>
                  )}
                </td>
                <td className="num">
                  {r.penalty > 0 ? `Denda ${formatMoney(r.penalty)}` : 'Tanpa denda'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </ScreenFrame>
  );
}
