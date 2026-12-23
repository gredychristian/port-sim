// Top bar of the HUD (GDD 7.3.4.1), in three groups:
// - left: game date and clock, the speed buttons;
// - middle: money (short, in rupiah; "Tak terbatas" in Sandbox), the
//   reputation (red while it is low in Career, with the date the license
//   goes), the weather (amber while it stops the cranes or the tugboats),
//   the queue of ships at the anchorage (amber when one leaves soon; a
//   click selects the most urgent ship), and the warning when trucks cannot
//   reach some places (no road);
// - right: the full screens (contracts with the offers waiting, equipment,
//   maintenance with the broken units, finance), the first steps card
//   (? button, ./GuidePanel.tsx; while the tutorial runs it opens and folds
//   the tutorial card, ./TutorialCard.tsx, also in the design mode), Save and Load (a file on
//   the player's computer, ../saveLoad.ts), the bug report for testers
//   (../report.ts), and the switch between the 3D view and the design mode.
// The bar keeps to one line, also at 1366 x 768 (GDD 7.3.4.1): below 1500 px
// the menu labels hide (theme.css, .hud-label) and the buttons show their
// icon, with the label as tooltip. Its height is measured and set as the
// CSS --top, so every panel and screen starts below it.
// Keyboard (GDD 7.2): Space = pause/resume, 1 / 2 / 3 / 4 = 1x / 60x / 300x / 1200x,
// B = design mode (handled in ../design.ts), Escape closes a screen.
import { useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import { setSelectedId } from '../../bridge/selection';
import { sendCommand } from '../../bridge/simClient';
import type { Speed } from '../../shared/protocol';
import { formatDuration, formatGameClock, formatGameDate, gameTimeToDate } from '../../shared/time';
import { formatMoney, formatMoneyShort } from '../../shared/units';
import { anchorageQueue, queueUrgent } from '../anchorage';
import { toggleDesignMode } from '../design';
import { loadFromFileWithNotice, saveToFile } from '../saveLoad';
import { Icon, WEATHER_ICON_NAME, type IconName } from '../icons';
import { copyReport } from '../report';
import { pushNotice, toggleScreen, useGameStore, type Screen } from '../store';
import { WEATHER_LABEL, stoppedText } from '../weather';

const SPEEDS: { speed: Speed; label: ReactNode; title: string }[] = [
  { speed: 0, label: <Icon name="pause" />, title: 'Pause (Spasi)' },
  { speed: 1, label: '1x', title: '1x: waktu nyata, 1 detik = 1 detik game (tombol 1)' },
  { speed: 60, label: '60x', title: '60x: 1 detik = 1 menit game, kecepatan bawaan (tombol 2)' },
  { speed: 300, label: '300x', title: '300x: 1 detik = 5 menit game (tombol 3)' },
  { speed: 1200, label: '1200x', title: '1200x: 1 detik = 20 menit game (tombol 4)' },
];

const KEY_SPEEDS: Record<string, Speed> = { Digit1: 1, Digit2: 60, Digit3: 300, Digit4: 1200 };

const SCREENS: { screen: Screen; label: string; icon: IconName; title: string }[] = [
  {
    screen: 'contracts',
    label: 'Kontrak',
    icon: 'contract',
    title: 'Tawaran kontrak dari shipping line, kontrak berjalan, dan riwayat',
  },
  { screen: 'equipment', label: 'Alat', icon: 'crane', title: 'Beli alat, pesanan, dan armada' },
  {
    screen: 'maintenance',
    label: 'Perawatan',
    icon: 'wrench',
    title: 'Kondisi alat, servis, dan perbaikan',
  },
  { screen: 'finance', label: 'Keuangan', icon: 'chart', title: 'Pemasukan dan biaya' },
];

/** Room between the bar and what sits below it, px. */
const BELOW_BAR_PX = 8;

/** Sets the CSS --top (theme.css) to just below the bar, and keeps it there as the bar resizes. */
function useBarBottom(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement;
    const set = () => {
      root.style.setProperty(
        '--top',
        `${Math.ceil(el.getBoundingClientRect().bottom) + BELOW_BAR_PX}px`,
      );
    };
    set();
    const observer = new ResizeObserver(set);
    observer.observe(el);
    window.addEventListener('resize', set);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', set);
      root.style.removeProperty('--top'); // back to the theme's value
    };
  }, [ref]);
}

async function report(): Promise<void> {
  const r = await copyReport();
  pushNotice({ tone: r.ok ? 'info' : 'warning', title: 'Laporkan masalah', text: r.text });
}

function setSpeed(speed: Speed): void {
  void sendCommand({ type: 'setSpeed', speed });
}

/** Keyboard shortcuts: speed, and Escape to close a screen. Space toggles pause. */
function useHudKeys(): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
      // Do not steal keys while the player types in a text field.
      const t = e.target;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) return;

      if (e.code === 'Escape' && useGameStore.getState().screen !== null) {
        useGameStore.setState({ screen: null });
        return;
      }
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

/** One number of the middle group: an icon and a short text. */
function Stat(props: {
  icon: IconName;
  tone?: 'warning' | 'danger';
  title: string;
  onClick?: () => void;
  children: ReactNode;
}) {
  const className = props.tone ? `topbar-stat ${props.tone}` : 'topbar-stat';
  if (props.onClick) {
    return (
      <button type="button" className={className} title={props.title} onClick={props.onClick}>
        <Icon name={props.icon} />
        {props.children}
      </button>
    );
  }
  return (
    <div className={className} title={props.title}>
      <Icon name={props.icon} />
      {props.children}
    </div>
  );
}

function Weather() {
  const weather = useGameStore((s) => s.weather);
  const rules = useGameStore((s) => s.weatherRules);
  const startDate = useGameStore((s) => s.startDate);
  if (!weather) return null;

  const stops = weather.cranesStopped || weather.towsStopped;
  const clock = (t: number) => (startDate ? formatGameClock(gameTimeToDate(t, startDate)) : '');
  const title = [
    `${WEATHER_LABEL[weather.state]}, angin ${weather.windMs} m/s, perkiraan sampai ${clock(weather.until)}.`,
    stops
      ? `Sekarang ${stoppedText(weather.cranesStopped, weather.towsStopped)}.`
      : weather.tugsSlowed
        ? 'Tugboat melambat.'
        : '',
    weather.forecast
      ? `Berikutnya: ${WEATHER_LABEL[weather.forecast.state].toLowerCase()}, angin ${weather.forecast.windMs} m/s, mulai ${clock(weather.forecast.at)}.`
      : '',
    rules
      ? `HMC berhenti bila angin di atas ${rules.craneMaxWindMs} m/s. Tugboat melambat di atas ${rules.tugSlowWindMs} m/s dan tidak menarik kapal di atas ${rules.tugMaxWindMs} m/s. Badai lebih sering di musim hujan (November sampai April).`
      : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <Stat
      icon={WEATHER_ICON_NAME[weather.state]}
      tone={stops ? 'warning' : undefined}
      title={title}
    >
      {/* The icon tells the weather (its name is in the tooltip): room for one line. */}
      {weather.windMs} m/s
    </Stat>
  );
}

function Anchorage() {
  const ships = useGameStore((s) => s.ships);
  const gameTime = useGameStore((s) => s.gameTime);
  const queue = anchorageQueue(ships, gameTime);

  const lines = queue.map((q) => {
    const left = q.leftS !== null ? `, pergi dalam ${formatDuration(q.leftS)}` : '';
    const tug = q.ship.tugComing ? ', tugboat datang' : '';
    return `${q.ship.name}: menunggu ${formatDuration(q.waitedS)}${left}${tug}`;
  });
  const title =
    queue.length === 0
      ? 'Antrean kapal di anchorage: kosong.'
      : `Antrean kapal di anchorage (klik untuk memilih yang paling mendesak):\n${lines.join('\n')}`;
  const first = queue[0];

  return (
    <Stat
      icon="anchor"
      tone={queueUrgent(queue) ? 'warning' : undefined}
      title={title}
      onClick={first ? () => setSelectedId(first.ship.id) : undefined}
    >
      {queue.length}
    </Stat>
  );
}

export function TopBar() {
  const startDate = useGameStore((s) => s.startDate);
  const gameTime = useGameStore((s) => s.gameTime);
  const speed = useGameStore((s) => s.speed);
  const money = useGameStore((s) => s.money);
  const sandbox = useGameStore((s) => s.mode === 'sandbox');
  const reputation = useGameStore((s) => s.reputation);
  const revokeAt = useGameStore((s) => s.licenseRevokeAt);
  const designMode = useGameStore((s) => s.designMode);
  const pathWarnings = useGameStore((s) => s.pathWarnings.length);
  const screen = useGameStore((s) => s.screen);
  const fileBusy = useGameStore((s) => s.fileBusy);
  const offers = useGameStore((s) => s.contracts.offers.length);
  const broken = useGameStore((s) => s.fleet.units.filter((u) => u.state === 'broken').length);
  const guideOpen = useGameStore((s) => s.guideOpen);
  const tutorial = useGameStore((s) => s.tutorial.active);
  const barRef = useRef<HTMLElement>(null);
  useHudKeys();
  useBarBottom(barRef);

  const date = startDate ? gameTimeToDate(gameTime, startDate) : null;
  const revokeDate =
    startDate && revokeAt !== null ? formatGameDate(gameTimeToDate(revokeAt, startDate)) : null;
  const reputationTitle = revokeDate
    ? `Reputasi rendah. Izin operasi dicabut pada ${revokeDate} bila reputasi tidak naik lagi.`
    : sandbox
      ? 'Reputasi (0 sampai 100). Sandbox: tidak bisa kalah.'
      : 'Reputasi (0 sampai 100). Naik dari kontrak tepat SLA, turun karena keterlambatan, kapal pergi, kerusakan, dan kecelakaan.';
  const badges: Partial<Record<Screen, { count: number; title: string }>> = {
    contracts: { count: offers, title: `${offers} tawaran menunggu jawaban` },
    maintenance: { count: broken, title: `${broken} alat rusak` },
  };

  return (
    <header className="topbar" ref={barRef}>
      <div className="topbar-group">
        <div className="topbar-time" title="Tanggal dan jam game">
          <span>{date ? formatGameDate(date) : '…'}</span>
          <span className="topbar-clock">{date ? formatGameClock(date) : '--:--'}</span>
        </div>
        <div className="segmented" role="group" aria-label="Kecepatan">
          {SPEEDS.map((s) => (
            <button
              key={s.speed}
              type="button"
              title={s.title}
              aria-pressed={speed === s.speed}
              onClick={() => setSpeed(s.speed)}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      <div className="topbar-group topbar-stats">
        <Stat
          icon="wallet"
          title={sandbox ? 'Sandbox: uang tak terbatas' : `Uang: ${formatMoney(money)}`}
        >
          <span className="topbar-money">
            {sandbox ? 'Tak terbatas' : startDate ? formatMoneyShort(money) : '…'}
          </span>
        </Stat>
        <Stat icon="star" tone={revokeDate ? 'danger' : undefined} title={reputationTitle}>
          {Math.round(reputation)}
        </Stat>
        <Weather />
        <Anchorage />
        {pathWarnings > 0 && (
          <Stat
            icon="alert"
            tone="warning"
            title={`${pathWarnings} tempat tanpa jalan: dermaga, container yard, atau gate yang belum tersambung jalan. Lokasinya ditandai di peta.`}
          >
            {pathWarnings}
          </Stat>
        )}
      </div>

      <nav className="topbar-group topbar-menu" aria-label="Menu">
        {!designMode &&
          SCREENS.map((s) => {
            const badge = badges[s.screen];
            return (
              <button
                key={s.screen}
                type="button"
                className="hud-button"
                aria-pressed={screen === s.screen}
                aria-label={s.label}
                data-tutorial={`menu-${s.screen}`}
                title={`${s.label}: ${s.title}`}
                onClick={() => toggleScreen(s.screen)}
              >
                <Icon name={s.icon} />
                <span className="hud-label">{s.label}</span>
                {badge && badge.count > 0 && (
                  <span className="badge" title={badge.title}>
                    {badge.count}
                  </span>
                )}
              </button>
            );
          })}
        {(!designMode || tutorial) && (
          <button
            type="button"
            className="hud-button"
            aria-pressed={guideOpen}
            aria-label={tutorial ? 'Tutorial' : 'Petunjuk'}
            title={
              tutorial
                ? 'Buka atau ciutkan kartu tutorial'
                : 'Petunjuk langkah awal: membangun, membeli alat, dan melayani kapal pertama'
            }
            onClick={() => useGameStore.setState((s) => ({ guideOpen: !s.guideOpen }))}
          >
            <Icon name="info" />
          </button>
        )}
        <button
          type="button"
          className="hud-button"
          aria-label="Laporkan masalah"
          title="Laporkan masalah: salin info game (versi, peta, tanggal, browser, ukuran layar) ke clipboard. Tidak ada yang dikirim."
          onClick={() => void report()}
        >
          <Icon name="flag" />
        </button>
        <span className="topbar-divider" />
        <button
          type="button"
          className="hud-button"
          disabled={fileBusy || !startDate}
          aria-label="Save"
          title="Save: simpan game ke file di komputer (nama berisi lokasi dan tanggal game)"
          onClick={() => void saveToFile()}
        >
          <Icon name="download" />
          <span className="hud-label">Save</span>
        </button>
        <button
          type="button"
          className="hud-button"
          disabled={fileBusy}
          aria-label="Load"
          title="Load: buka file save dari komputer dan lanjutkan game dari situ"
          onClick={() => void loadFromFileWithNotice()}
        >
          <Icon name="upload" />
          <span className="hud-label">Load</span>
        </button>
        <button
          type="button"
          className="hud-button primary"
          aria-pressed={designMode}
          data-tutorial="design-mode"
          title="Pindah antara tampilan 3D dan mode desain (tombol B)"
          onClick={toggleDesignMode}
        >
          <Icon name={designMode ? 'cube' : 'pencil'} />
          {designMode ? 'Tampilan 3D' : 'Mode desain'}
        </button>
      </nav>
    </header>
  );
}
