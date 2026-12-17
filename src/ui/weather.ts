// Weather words for the HUD (top bar, weather warning, panels).
import type { WeatherState } from '../shared/types';

export const WEATHER_LABEL: Record<WeatherState, string> = {
  calm: 'Cerah',
  rain: 'Hujan',
  windy: 'Angin kencang',
  storm: 'Badai',
};

export const WEATHER_ICON: Record<WeatherState, string> = {
  calm: '☀',
  rain: '🌧',
  windy: '💨',
  storm: '⛈',
};

/** What the weather stops, e.g. "HMC berhenti dan tugboat tidak bisa menarik kapal". */
export function stoppedText(cranes: boolean, tows: boolean): string {
  if (cranes && tows) return 'HMC berhenti dan tugboat tidak bisa menarik kapal';
  if (cranes) return 'HMC berhenti';
  if (tows) return 'tugboat tidak bisa menarik kapal';
  return '';
}
