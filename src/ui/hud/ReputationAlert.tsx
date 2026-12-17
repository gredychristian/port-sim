// Reputation warning (Career, GDD 2.3.4): shown when the reputation first
// goes below the line, and again as a reminder every game month it stays
// there, with the date the operating license is revoked. Closed by the
// player; the next reminder opens it again.
import { formatGameDate, gameTimeToDate } from '../../shared/time';
import { Icon } from '../icons';
import { useGameStore } from '../store';

export function ReputationAlert() {
  const alert = useGameStore((s) => s.reputationAlert);
  const rules = useGameStore((s) => s.reputationRules);
  const startDate = useGameStore((s) => s.startDate);
  const revokeAt = useGameStore((s) => s.licenseRevokeAt);
  if (!alert || !rules || !startDate) return null;

  const revokeDate = revokeAt !== null ? formatGameDate(gameTimeToDate(revokeAt, startDate)) : null;
  const monthsLeft = rules.loseAfterMonths - alert.monthsLow;
  const head =
    alert.monthsLow === 0
      ? `Reputasi turun ke ${Math.round(alert.value)}, di bawah ${rules.warnBelow}.`
      : `Pengingat: reputasi sudah ${alert.monthsLow} bulan di bawah ${rules.warnBelow} (sekarang ${Math.round(alert.value)}).`;

  return (
    <div className="alert danger" role="alert">
      <Icon name="alert" />
      <div>
        <strong>{head}</strong> Izin operasi dicabut bila reputasi tetap di bawah {rules.warnBelow}{' '}
        selama {rules.loseAfterMonths} bulan berturut-turut
        {revokeDate ? ` (sisa ${monthsLeft} bulan, sampai ${revokeDate})` : ''}. Penuhi SLA kontrak
        dan rawat alat untuk menaikkannya.
      </div>
      <button
        type="button"
        className="close-button"
        title="Tutup"
        onClick={() => useGameStore.setState({ reputationAlert: null })}
      >
        <Icon name="close" />
      </button>
    </div>
  );
}
