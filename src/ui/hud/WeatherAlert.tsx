// Weather warning (GDD 5.5): before weather that stops the cranes (known
// rules.json weather.warnAheadH game hours ahead), and while it lasts.
// The player can close it; the next warning or spell opens it again.
import { formatDuration, formatGameClock, gameTimeToDate } from '../../shared/time';
import { Icon } from '../icons';
import { useGameStore } from '../store';
import { stoppedText, WEATHER_LABEL } from '../weather';

export function WeatherAlert() {
  const weather = useGameStore((s) => s.weather);
  const rules = useGameStore((s) => s.weatherRules);
  const startDate = useGameStore((s) => s.startDate);
  const gameTime = useGameStore((s) => s.gameTime);
  const closed = useGameStore((s) => s.weatherAlertClosed);
  if (!weather || !rules || !startDate) return null;

  const clock = (t: number) => formatGameClock(gameTimeToDate(t, startDate));
  const sla = 'Keterlambatan karena cuaca tetap dihitung ke SLA kontrak.';
  let key: string;
  let text: string;
  if (weather.cranesStopped || weather.towsStopped) {
    key = `now-${weather.until}`;
    text =
      `${WEATHER_LABEL[weather.state]}: angin ${weather.windMs} m/s. ` +
      `${capital(stoppedText(weather.cranesStopped, weather.towsStopped))} demi keselamatan, ` +
      `diperkirakan sampai pukul ${clock(weather.until)}. ${sla}`;
  } else if (weather.forecast && (weather.forecast.cranesStop || weather.forecast.towsStop)) {
    const f = weather.forecast;
    key = `soon-${f.at}`;
    text =
      `Peringatan cuaca: ${WEATHER_LABEL[f.state].toLowerCase()} (angin ${f.windMs} m/s) ` +
      `mulai sekitar pukul ${clock(f.at)}, ${formatDuration(f.at - gameTime)} lagi. ` +
      `Saat itu ${stoppedText(f.cranesStop, f.towsStop)} (batas aman HMC ${rules.craneMaxWindMs} m/s). ${sla}`;
  } else {
    return null;
  }
  if (closed === key) return null;

  return (
    <div className="alert warning" role="alert">
      <Icon name="alert" />
      <div>{text}</div>
      <button
        type="button"
        className="close-button"
        title="Tutup"
        onClick={() => useGameStore.setState({ weatherAlertClosed: key })}
      >
        <Icon name="close" />
      </button>
    </div>
  );
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
