// Top bar of the HUD: game date and clock, money (short, in rupiah;
// "Tak terbatas" in Sandbox), the reputation (red while it is low in
// Career, with the date the license goes), the weather (red while it stops
// the cranes or the tugboats), the speed buttons, a warning when trucks cannot reach some places (no road),
// the contract screen (with the number of offers waiting), the equipment
// screen (buy and post equipment), the maintenance screen (with the number
// of broken units), the finance screen, and the switch between the 3D view
// and the design mode.
// Keyboard (GDD UI): Space = pause/resume, 1 / 2 / 3 = 1x / 5x / 10x,
// B = design mode (handled in ../design.ts).
import { useEffect } from 'react';
import { sendCommand } from '../../bridge/simClient';
import type { Speed } from '../../shared/protocol';
import { formatGameClock, formatGameDate, gameTimeToDate } from '../../shared/time';
import { formatMoney, formatMoneyShort } from '../../shared/units';
import { toggleDesignMode } from '../design';
import { useGameStore } from '../store';
import { WEATHER_ICON, WEATHER_LABEL, stoppedText } from '../weather';

const SPEEDS: { speed: Speed; label: string; title: string }[] = [
  { speed: 0, label: '❚❚', title: 'Pause (Spasi)' },
  { speed: 1, label: '1x', title: '1x (tombol 1)' },
  { speed: 5, label: '5x', title: '5x (tombol 2)' },
  { speed: 10, label: '10x', title: '10x (tombol 3)' },
];

const KEY_SPEEDS: Record<string, Speed> = { Digit1: 1, Digit2: 5, Digit3: 10 };

function setSpeed(speed: Speed): void {
  void sendCommand({ type: 'setSpeed', speed });
}

/** Keyboard shortcuts for speed. Space toggles pause and resumes at the last speed. */
function useSpeedKeys(): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
      // Do not steal keys while the player types in a text field.
      const t = e.target;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) return;

      if (e.code === 'Space') {
        e.preventDefault(); // stop Space from also clicking a focused button
        const { speed, lastRunningSpeed } = useGameStore.getState();
        setSpeed(speed === 0 ? lastRunningSpeed : 0);
        return;
      }
      const keySpeed = KEY_SPEEDS[e.code];
      if (keySpeed !== undefined) setSpeed(keySpeed);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}

export function TopBar() {
  const startDate = useGameStore((s) => s.startDate);
  const gameTime = useGameStore((s) => s.gameTime);
  const speed = useGameStore((s) => s.speed);
  const money = useGameStore((s) => s.money);
  const sandbox = useGameStore((s) => s.mode === 'sandbox');
  const reputation = useGameStore((s) => s.reputation);
  const revokeAt = useGameStore((s) => s.licenseRevokeAt);
  const weather = useGameStore((s) => s.weather);
  const weatherRules = useGameStore((s) => s.weatherRules);
  const designMode = useGameStore((s) => s.designMode);
  const pathWarnings = useGameStore((s) => s.pathWarnings.length);
  const equipmentOpen = useGameStore((s) => s.equipmentOpen);
  const financeOpen = useGameStore((s) => s.financeOpen);
  const contractsOpen = useGameStore((s) => s.contractsOpen);
  const maintenanceOpen = useGameStore((s) => s.maintenanceOpen);
  const offers = useGameStore((s) => s.contracts.offers.length);
  const broken = useGameStore((s) => s.fleet.units.filter((u) => u.state === 'broken').length);
  useSpeedKeys();

  const date = startDate ? gameTimeToDate(gameTime, startDate) : null;
  const revokeDate =
    startDate && revokeAt !== null ? formatGameDate(gameTimeToDate(revokeAt, startDate)) : null;
  const reputationTitle = revokeDate
    ? `Reputasi rendah. Izin operasi dicabut pada ${revokeDate} bila reputasi tidak naik lagi.`
    : sandbox
      ? 'Reputasi (0 sampai 100). Sandbox: tidak bisa kalah.'
      : 'Reputasi (0 sampai 100). Naik dari kontrak tepat SLA, turun karena keterlambatan, kapal pergi, kerusakan, dan kecelakaan.';
  const weatherStops = weather !== null && (weather.cranesStopped || weather.towsStopped);
  const weatherTitle =
    weather && weatherRules && startDate
      ? [
          `${WEATHER_LABEL[weather.state]}, angin ${weather.windMs} m/s, perkiraan sampai ${formatGameClock(gameTimeToDate(weather.until, startDate))}.`,
          weatherStops
            ? `Sekarang ${stoppedText(weather.cranesStopped, weather.towsStopped)}.`
            : weather.tugsSlowed
              ? 'Tugboat melambat.'
              : '',
          weather.forecast
            ? `Berikutnya: ${WEATHER_LABEL[weather.forecast.state].toLowerCase()}, angin ${weather.forecast.windMs} m/s, mulai ${formatGameClock(gameTimeToDate(weather.forecast.at, startDate))}.`
            : '',
          `HMC berhenti bila angin di atas ${weatherRules.craneMaxWindMs} m/s. Tugboat melambat di atas ${weatherRules.tugSlowWindMs} m/s dan tidak menarik kapal di atas ${weatherRules.tugMaxWindMs} m/s. Badai lebih sering di musim hujan (November sampai April).`,
        ]
          .filter(Boolean)
          .join(' ')
      : 'Cuaca';

  return (
    <div className="topbar">
      <div className="topbar-time">
        <span>{date ? formatGameDate(date) : '…'}</span>
        <span className="topbar-clock">{date ? formatGameClock(date) : '--:--'}</span>
      </div>
      {sandbox ? (
        <div className="topbar-money" title="Sandbox: uang tak terbatas">
          Tak terbatas
        </div>
      ) : (
        <div className="topbar-money" title={startDate ? `Uang: ${formatMoney(money)}` : 'Uang'}>
          {startDate ? formatMoneyShort(money) : '…'}
        </div>
      )}
      <div
        className={revokeDate ? 'topbar-reputation low' : 'topbar-reputation'}
        title={reputationTitle}
      >
        Reputasi {Math.round(reputation)}
      </div>
      {weather && (
        <div
          className={weatherStops ? 'topbar-weather stopped' : 'topbar-weather'}
          title={weatherTitle}
        >
          {WEATHER_ICON[weather.state]} {WEATHER_LABEL[weather.state]} · {weather.windMs} m/s
        </div>
      )}
      <div className="topbar-speed" role="group" aria-label="Kecepatan">
        {SPEEDS.map((s) => (
          <button
            key={s.speed}
            type="button"
            title={s.title}
            aria-pressed={speed === s.speed}
            className={speed === s.speed ? 'active' : undefined}
            onClick={() => setSpeed(s.speed)}
          >
            {s.label}
          </button>
        ))}
      </div>
      {pathWarnings > 0 && (
        <div
          className="topbar-warning"
          title="Dermaga, container yard, atau gate yang belum tersambung jalan. Lokasinya ditandai di peta."
        >
          ⚠ {pathWarnings} tanpa jalan
        </div>
      )}
      {!designMode && (
        <button
          type="button"
          className={contractsOpen ? 'topbar-design active' : 'topbar-design'}
          aria-pressed={contractsOpen}
          title="Tawaran kontrak dari shipping line, kontrak berjalan, dan riwayat"
          onClick={() =>
            useGameStore.setState({
              contractsOpen: !contractsOpen,
              equipmentOpen: false,
              financeOpen: false,
              maintenanceOpen: false,
            })
          }
        >
          Kontrak
          {offers > 0 && <span className="topbar-badge">{offers}</span>}
        </button>
      )}
      {!designMode && (
        <button
          type="button"
          className={equipmentOpen ? 'topbar-design active' : 'topbar-design'}
          aria-pressed={equipmentOpen}
          title="Beli alat, lihat pesanan, dan atur armada"
          onClick={() =>
            useGameStore.setState({
              equipmentOpen: !equipmentOpen,
              financeOpen: false,
              contractsOpen: false,
              maintenanceOpen: false,
            })
          }
        >
          Alat
        </button>
      )}
      {!designMode && (
        <button
          type="button"
          className={maintenanceOpen ? 'topbar-design active' : 'topbar-design'}
          aria-pressed={maintenanceOpen}
          title="Kondisi alat, servis, dan perbaikan"
          onClick={() =>
            useGameStore.setState({
              maintenanceOpen: !maintenanceOpen,
              equipmentOpen: false,
              financeOpen: false,
              contractsOpen: false,
            })
          }
        >
          Perawatan
          {broken > 0 && (
            <span className="topbar-badge" title={`${broken} alat rusak`}>
              {broken}
            </span>
          )}
        </button>
      )}
      {!designMode && (
        <button
          type="button"
          className={financeOpen ? 'topbar-design active' : 'topbar-design'}
          aria-pressed={financeOpen}
          title="Pemasukan dan biaya"
          onClick={() =>
            useGameStore.setState({
              financeOpen: !financeOpen,
              equipmentOpen: false,
              contractsOpen: false,
              maintenanceOpen: false,
            })
          }
        >
          Keuangan
        </button>
      )}
      <button
        type="button"
        className={designMode ? 'topbar-design active' : 'topbar-design'}
        aria-pressed={designMode}
        title="Pindah antara tampilan 3D dan mode desain (tombol B)"
        onClick={toggleDesignMode}
      >
        {designMode ? 'Tampilan 3D' : 'Mode desain'}
      </button>
    </div>
  );
}
