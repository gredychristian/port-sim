// Finance screen (GDD 5.1, 5.2 and 7.3): money in and out by kind, today
// and over the last days, from the sim's ledger (sim/systems/economy.ts).
// Opened with the "Keuangan" button of the top bar. Read only.
import type { FinanceRow } from '../../shared/protocol';
import type { LedgerKind } from '../../shared/types';
import { formatMoney } from '../../shared/units';
import { useGameStore } from '../store';

const KIND_TEXT: Record<LedgerKind, { label: string; hint: string }> = {
  stevedoring: { label: 'Bongkar muat', hint: 'Per container yang dibongkar atau dimuat' },
  storage: { label: 'Penumpukan', hint: 'Per TEU per hari di yard, setelah hari gratis' },
  berth: { label: 'Jasa dermaga', hint: 'Per meter panjang kapal per jam sandar' },
  build: { label: 'Pembangunan', hint: 'Dermaga, yard, jalan, gate' },
  equipment: { label: 'Pembelian alat', hint: 'Harga alat yang dipesan' },
  operations: { label: 'Operasional', hint: 'BBM dan listrik alat yang sedang jalan' },
  maintenance: { label: 'Perawatan', hint: 'Servis alat' },
  repair: { label: 'Perbaikan', hint: 'Alat rusak atau kecelakaan yang diperbaiki' },
  upgrade: { label: 'Upgrade', hint: 'Upgrade alat dan terminal' },
  penalty: {
    label: 'Denda',
    hint: 'Pelanggaran SLA kontrak, kapal yang pergi, dan kecelakaan kerja',
  },
};

const INCOME: readonly LedgerKind[] = ['stevedoring', 'storage', 'berth'];

function closePanel(): void {
  useGameStore.setState({ financeOpen: false });
}

function sum(rows: readonly FinanceRow[], key: 'today' | 'period'): number {
  return rows.reduce((n, r) => n + r[key], 0);
}

function Rows({ title, rows }: { title: string; rows: readonly FinanceRow[] }) {
  return (
    <>
      <tr className="finance-group">
        <th colSpan={3}>{title}</th>
      </tr>
      {rows.map((r) => (
        <tr key={r.kind}>
          <td>
            {KIND_TEXT[r.kind].label}
            <div className="equipment-muted">{KIND_TEXT[r.kind].hint}</div>
          </td>
          <td className="equipment-number">{formatMoney(Math.abs(r.today))}</td>
          <td className="equipment-number">{formatMoney(Math.abs(r.period))}</td>
        </tr>
      ))}
    </>
  );
}

export function FinancePanel() {
  const open = useGameStore((s) => s.financeOpen);
  const designMode = useGameStore((s) => s.designMode);
  const finance = useGameStore((s) => s.finance);
  const money = useGameStore((s) => s.money);
  const sandbox = useGameStore((s) => s.mode === 'sandbox');
  if (!open || designMode || !finance) return null;

  const income = finance.rows.filter((r) => INCOME.includes(r.kind));
  const costs = finance.rows.filter((r) => !INCOME.includes(r.kind));
  const net = (key: 'today' | 'period') => sum(finance.rows, key);
  const netClass = (v: number) => (v < 0 ? 'equipment-number design-negative' : 'equipment-number');

  return (
    <div className="equipment-panel" role="dialog" aria-label="Keuangan">
      <div className="ship-panel-head">
        <h2>Keuangan</h2>
        <button type="button" title="Tutup" onClick={closePanel}>
          ×
        </button>
      </div>
      <div className="equipment-muted">
        {sandbox
          ? 'Sandbox: uang tak terbatas. Semua transaksi tetap dicatat, termasuk denda, tetapi tidak mengurangi uang.'
          : `Uang sekarang: ${formatMoney(money)}`}
      </div>

      <table className="equipment-table finance-table">
        <thead>
          <tr>
            <th />
            <th>Hari ini</th>
            <th>{finance.periodDays} hari terakhir</th>
          </tr>
        </thead>
        <tbody>
          <Rows title="Pemasukan" rows={income} />
          <Rows title="Biaya" rows={costs} />
          <tr className="finance-net">
            <td>Laba bersih</td>
            <td className={netClass(net('today'))}>{formatMoney(net('today'))}</td>
            <td className={netClass(net('period'))}>{formatMoney(net('period'))}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
