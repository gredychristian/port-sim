// Weather words for the HUD (top bar, weather warning, notifications).
// The weather icons are in icons.tsx (WEATHER_ICON_NAME).
import type { WeatherState } from '../shared/types';

export const WEATHER_LABEL: Record<WeatherState, string> = {
  calm: 'Cerah',
  rain: 'Hujan',
  windy: 'Angin kencang',
  storm: 'Badai',
};

/** What the weather stops, e.g. "HMC berhenti dan tugboat tidak bisa menarik kapal". */
export function stoppedText(cranes: boolean, tows: boolean): string {
  if (cranes && tows) return 'HMC berhenti dan tugboat tidak bisa menarik kapal';
  if (cranes) return 'HMC berhenti';
  if (tows) return 'tugboat tidak bisa menarik kapal';
  return '';
}
