// Equipment screen (GDD 3.5 and 7.3): buy equipment, see the orders on
// their way, and the units the player owns. Opened with the "Alat" button
// of the top bar. Buying sends buyEquipment; the sim pays, and the units
// come after their lead time (by road through a gate, by carrier, or
// sailing in). A click on a unit selects it: the unit panel on the right
// posts it (assignUnit).
import { useState } from 'react';
import { setSelectedId } from '../../bridge/selection';
import { sendCommand } from '../../bridge/simClient';
import { KIND_LABEL } from '../../shared/naming';
import { equipmentPrice } from '../../shared/prices';
import type { OrderView } from '../../shared/protocol';
import { formatDuration } from '../../shared/time';
import type { EquipmentItem } from '../../shared/types';
import { formatMoney } from '../../shared/units';
import { deliveryText, itemName, postText, specText, unitStatus } from '../equipment';
import { useGameStore } from '../store';
import { ScreenFrame } from './ScreenFrame';

function BuyRow({ item }: { item: EquipmentItem }) {
  const [count, setCount] = useState(1);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const prices = useGameStore((s) => s.prices);
  const price = prices ? equipmentPrice(prices, item.id) : null;

  const buy = async () => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    const result = await sendCommand({ type: 'buyEquipment', equipmentId: item.id, count });
    setBusy(false);
    setMessage(
      result.ok ? { ok: true, text: `${count} unit dipesan.` } : { ok: false, text: result.reason },
    );
  };

  return (
    <tr>
      <td>
        <strong>{itemName(item)}</strong>
        <div className="muted">{KIND_LABEL[item.kind]}</div>
      </td>
      <td>
        {specText(item)}
        <div className="muted">{deliveryText(item)}</div>
      </td>
      <td className="num">
        {price ? formatMoney(price.price) : '…'}
        {price && <div className="muted">{formatMoney(price.opCostPerHour)}/jam saat jalan</div>}
      </td>
      <td>
        <div className="row-actions">
          <input
            type="number"
            min={1}
            step={1}
            value={count}
            aria-label={`Jumlah ${itemName(item)}`}
            onChange={(e) => setCount(Math.max(1, Math.round(Number(e.target.value) || 1)))}
          />
          <button type="button" className="primary" disabled={busy} onClick={() => void buy()}>
            Beli
          </button>
        </div>
        {message && <div className={message.ok ? 'text-ok' : 'text-danger'}>{message.text}</div>}
      </td>
    </tr>
  );
}

function orderStatus(o: OrderView, gameTime: number): string {
  if (o.held) return o.held;
  const left = o.nextDueAt - gameTime;
  return left > 0 ? `Batch berikutnya dalam ${formatDuration(left)}` : 'Sedang dikirim';
}

export function EquipmentPanel() {
  const open = useGameStore((s) => s.screen === 'equipment');
  const designMode = useGameStore((s) => s.designMode);
  const equipment = useGameStore((s) => s.equipment);
  const fleet = useGameStore((s) => s.fleet);
  const structures = useGameStore((s) => s.structures);
  const gameTime = useGameStore((s) => s.gameTime);
  const selectedId = useGameStore((s) => s.selectedId);
  if (!open || designMode) return null;

  const itemOf = (id: string) => equipment.find((i) => i.id === id);

  return (
    <ScreenFrame screen="equipment" title="Alat">
      <h3>Beli</h3>
      <table className="data-table">
        <thead>
          <tr>
            <th>Alat</th>
            <th>Spesifikasi dan pengiriman</th>
            <th>Harga per unit</th>
            <th>Jumlah</th>
          </tr>
        </thead>
        <tbody>
          {equipment.map((item) => (
            <BuyRow key={item.id} item={item} />
          ))}
        </tbody>
      </table>

      <h3>Pesanan</h3>
      {fleet.orders.length === 0 ? (
        <div className="muted">Tidak ada pesanan yang belum dikirim.</div>
      ) : (
        <table className="data-table">
          <tbody>
            {fleet.orders.map((o) => {
              const item = itemOf(o.equipmentId);
              return (
                <tr key={o.id}>
                  <td>
                    {o.count} × {item ? itemName(item) : o.equipmentId}
                  </td>
                  <td>
                    {o.sent} dari {o.count} unit dikirim
                  </td>
                  <td className={o.held ? 'text-danger' : undefined}>{orderStatus(o, gameTime)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      <h3>Armada</h3>
      {fleet.units.length === 0 ? (
        <div className="muted">Belum punya alat.</div>
      ) : (
        <table className="data-table selectable">
          <tbody>
            {fleet.units.map((u) => {
              const item = itemOf(u.equipmentId);
              return (
                <tr
                  key={u.id}
                  className={u.id === selectedId ? 'selected' : undefined}
                  title="Klik untuk memilih alat ini"
                  onClick={() => setSelectedId(u.id)}
                >
                  <td>
                    {u.name}
                    <div className="muted">{KIND_LABEL[u.kind]}</div>
                  </td>
                  <td>{unitStatus(u, u.kind)}</td>
                  <td>{item?.kind === 'tug' ? '' : postText(u.post, structures)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </ScreenFrame>
  );
}
