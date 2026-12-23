// Equipment screen (GDD 3.5 and 7.3): the catalog as a gallery, grouped
// (equipmentCatalog.ts EQUIPMENT_GROUPS), each item with a still picture of
// its 3D model; the chosen item's model drawn live in the detail pane (turn
// and zoom it, bridge/modelViewer.ts), its numbers, price, and the buy
// button. Two more tabs: the orders on their way, and the units the player
// owns. Buying sends buyEquipment; the sim pays, and the units come after
// their lead time (by road through a gate, by carrier, or sailing in). A
// click on a unit selects it: the unit panel on the right posts it.
import { useEffect, useMemo, useRef, useState } from 'react';
import { getModelViewer } from '../../bridge/modelViewer';
import { setSelectedId } from '../../bridge/selection';
import { sendCommand } from '../../bridge/simClient';
import { KIND_LABEL } from '../../shared/naming';
import { equipmentPrice } from '../../shared/prices';
import type { OrderView } from '../../shared/protocol';
import { formatDuration } from '../../shared/time';
import type { EquipmentItem } from '../../shared/types';
import { formatMoney } from '../../shared/units';
import { noYardFitText } from '../../shared/yardFit';
import { deliveryText, itemName, postText, unitStatus } from '../equipment';
import { EQUIPMENT_GROUPS, specRows } from '../equipmentCatalog';
import { Icon } from '../icons';
import { useGameStore } from '../store';
import { ScreenFrame } from './ScreenFrame';

type Tab = 'catalog' | 'orders' | 'fleet';

/** The still picture of an item's model, made once by the renderer. */
function useThumbnail(item: EquipmentItem): string | null {
  return useMemo(() => getModelViewer()?.thumbnail(item) ?? null, [item]);
}

function CatalogCard(props: { item: EquipmentItem; selected: boolean; onSelect: () => void }) {
  const { item } = props;
  const thumb = useThumbnail(item);
  const prices = useGameStore((s) => s.prices);
  const price = prices ? equipmentPrice(prices, item.id) : null;
  return (
    <button
      type="button"
      className="catalog-card"
      aria-pressed={props.selected}
      data-tutorial={`equip-${item.kind}`}
      onClick={props.onSelect}
    >
      <span className="catalog-thumb">
        {thumb ? <img src={thumb} alt="" draggable={false} /> : <Icon name="crane" />}
      </span>
      <span className="catalog-card-body">
        <span className="catalog-card-name">{item.model}</span>
        <span className="catalog-card-brand">
          {item.brand} · {KIND_LABEL[item.kind]}
        </span>
        <span className="catalog-card-price num">{price ? formatMoney(price.price) : '…'}</span>
      </span>
    </button>
  );
}

/** The chosen item's model, live: turn with a drag, zoom with the wheel. */
function ModelStage({ item }: { item: EquipmentItem }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = getModelViewer() !== null;
  useEffect(() => {
    const viewer = getModelViewer();
    if (!canvas.current || !viewer) return;
    return viewer.mount(canvas.current, item);
  }, [item]);
  return (
    <div className="model-stage">
      <canvas ref={canvas} />
      {live && (
        <div className="model-stage-hint">
          <Icon name="orbit" /> Seret untuk memutar, scroll untuk zoom
        </div>
      )}
    </div>
  );
}

function BuyBox({ item }: { item: EquipmentItem }) {
  const [count, setCount] = useState(1);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const prices = useGameStore((s) => s.prices);
  const money = useGameStore((s) => s.money);
  const structures = useGameStore((s) => s.structures);
  const buildRules = useGameStore((s) => s.buildRules);
  const price = prices ? equipmentPrice(prices, item.id) : null;
  // A yard machine with no container yard it fits yet (shared/yardFit.ts): a warning, not a block.
  const noFit = buildRules ? noYardFitText(item, structures, buildRules.yard) : null;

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

  const total = price ? price.price * count : null;
  return (
    <div className="buy-box">
      <div className="buy-box-price">
        <div>
          <div className="muted">Harga per unit</div>
          <div className="buy-box-amount num">{price ? formatMoney(price.price) : '…'}</div>
        </div>
        {price && (
          <div className="buy-box-op">
            <div className="muted">Biaya operasi</div>
            <div className="num">{formatMoney(price.opCostPerHour)}/jam</div>
          </div>
        )}
      </div>
      <div className="buy-box-row">
        <div className="stepper">
          <button
            type="button"
            aria-label="Kurangi"
            disabled={count <= 1}
            onClick={() => setCount((n) => Math.max(1, n - 1))}
          >
            −
          </button>
          <input
            type="number"
            min={1}
            step={1}
            value={count}
            aria-label={`Jumlah ${itemName(item)}`}
            onChange={(e) => setCount(Math.max(1, Math.round(Number(e.target.value) || 1)))}
          />
          <button type="button" aria-label="Tambah" onClick={() => setCount((n) => n + 1)}>
            +
          </button>
        </div>
        <button
          type="button"
          className="primary buy-box-button"
          disabled={busy}
          data-tutorial="buy"
          onClick={() => void buy()}
        >
          Beli {total !== null && <span className="num">{formatMoney(total)}</span>}
        </button>
      </div>
      {total !== null && total > money && (
        <div className="text-warning buy-box-note">Uang tidak cukup untuk jumlah ini.</div>
      )}
      {noFit && <div className="text-warning buy-box-note">{noFit}</div>}
      {message && (
        <div className={`buy-box-note ${message.ok ? 'text-ok' : 'text-danger'}`}>
          {message.text}
        </div>
      )}
    </div>
  );
}

function ItemDetail({ item }: { item: EquipmentItem }) {
  const handlingFactor = useGameStore((s) => s.handlingSpeedFactor);
  return (
    <aside className="catalog-detail">
      <ModelStage item={item} />
      <div className="catalog-detail-body">
        <div className="eyebrow">
          {item.brand} · {KIND_LABEL[item.kind]}
        </div>
        <h2 className="catalog-detail-name">{item.model}</h2>
        <p className="muted catalog-detail-delivery">{deliveryText(item)}</p>
        <dl className="spec-grid">
          {specRows(item, handlingFactor).map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <BuyBox key={item.id} item={item} />
      </div>
    </aside>
  );
}

function Catalog() {
  const equipment = useGameStore((s) => s.equipment);
  const [chosenId, setChosenId] = useState<string | null>(null);
  const chosen = equipment.find((i) => i.id === chosenId) ?? equipment[0];
  if (!chosen) return <div className="muted">Katalog alat belum dimuat.</div>;
  return (
    <div className="catalog">
      <div className="catalog-groups">
        {EQUIPMENT_GROUPS.map((group) => {
          const items = equipment.filter((i) => group.kinds.includes(i.kind));
          if (items.length === 0) return null;
          return (
            <section key={group.label} className="catalog-group">
              <header className="catalog-group-head">
                <h3>{group.label}</h3>
                <span className="muted">{group.note}</span>
              </header>
              <div className="catalog-grid">
                {items.map((item) => (
                  <CatalogCard
                    key={item.id}
                    item={item}
                    selected={item.id === chosen.id}
                    onSelect={() => setChosenId(item.id)}
                  />
                ))}
              </div>
            </section>
          );
        })}
      </div>
      <ItemDetail item={chosen} />
    </div>
  );
}

function orderStatus(o: OrderView, gameTime: number): string {
  if (o.held) return o.held;
  const left = o.nextDueAt - gameTime;
  return left > 0 ? `Batch berikutnya dalam ${formatDuration(left)}` : 'Sedang dikirim';
}

function Orders() {
  const equipment = useGameStore((s) => s.equipment);
  const orders = useGameStore((s) => s.fleet.orders);
  const gameTime = useGameStore((s) => s.gameTime);
  if (orders.length === 0) {
    return <div className="empty-state">Tidak ada pesanan yang belum dikirim.</div>;
  }
  return (
    <table className="data-table">
      <thead>
        <tr>
          <th>Pesanan</th>
          <th>Dikirim</th>
          <th>Status</th>
        </tr>
      </thead>
      <tbody>
        {orders.map((o) => {
          const item = equipment.find((i) => i.id === o.equipmentId);
          return (
            <tr key={o.id}>
              <td>
                {o.count} × {item ? itemName(item) : o.equipmentId}
              </td>
              <td className="num">
                {o.sent} dari {o.count} unit
              </td>
              <td className={o.held ? 'text-danger' : undefined}>{orderStatus(o, gameTime)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function Fleet() {
  const equipment = useGameStore((s) => s.equipment);
  const units = useGameStore((s) => s.fleet.units);
  const structures = useGameStore((s) => s.structures);
  const selectedId = useGameStore((s) => s.selectedId);
  if (units.length === 0) {
    return <div className="empty-state">Belum punya alat. Beli di tab Katalog.</div>;
  }
  return (
    <table className="data-table selectable">
      <thead>
        <tr>
          <th>Alat</th>
          <th>Status</th>
          <th>Tempat tugas</th>
        </tr>
      </thead>
      <tbody>
        {units.map((u) => {
          const item = equipment.find((i) => i.id === u.equipmentId);
          return (
            <tr
              key={u.id}
              className={u.id === selectedId ? 'selected' : undefined}
              // Arrived but not posted yet: the rows the tutorial points at.
              data-tutorial={
                u.state !== 'delivering' && u.post === null && u.kind !== 'tug'
                  ? 'fleet-row'
                  : undefined
              }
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
  );
}

export function EquipmentPanel() {
  const open = useGameStore((s) => s.screen === 'equipment');
  const designMode = useGameStore((s) => s.designMode);
  const orderCount = useGameStore((s) => s.fleet.orders.length);
  const unitCount = useGameStore((s) => s.fleet.units.length);
  const [tab, setTab] = useState<Tab>('catalog');
  if (!open || designMode) return null;

  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: 'catalog', label: 'Katalog' },
    { id: 'orders', label: 'Pesanan', count: orderCount },
    { id: 'fleet', label: 'Armada', count: unitCount },
  ];
  return (
    <ScreenFrame screen="equipment" title="Alat" wide>
      <div className="tabs" role="tablist">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className="tab"
            data-tutorial={`tab-${t.id}`}
            onClick={() => setTab(t.id)}
          >
            {t.label}
            {t.count !== undefined && t.count > 0 && <span className="tab-count">{t.count}</span>}
          </button>
        ))}
      </div>
      {tab === 'catalog' && <Catalog />}
      {tab === 'orders' && <Orders />}
      {tab === 'fleet' && <Fleet />}
    </ScreenFrame>
  );
}
