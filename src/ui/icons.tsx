// Simple outline icons for the HUD (GDD 7.3.2.4): 24 x 24 paths drawn with
// the text color (currentColor), no fill. One small component, no icon
// library: the HUD needs only a few.
import type { WeatherState } from '../shared/types';

export type IconName =
  | 'pause'
  | 'play'
  | 'clock'
  | 'wallet'
  | 'star'
  | 'anchor'
  | 'alert'
  | 'contract'
  | 'crane'
  | 'wrench'
  | 'chart'
  | 'pencil'
  | 'cube'
  | 'close'
  | 'sun'
  | 'rain'
  | 'wind'
  | 'storm'
  | 'ship'
  | 'truck'
  | 'info'
  | 'cursor'
  | 'pier'
  | 'bridge'
  | 'grid'
  | 'road'
  | 'gate'
  | 'parking'
  | 'box'
  | 'download'
  | 'upload'
  | 'flag'
  | 'target'
  | 'chevronDown'
  | 'chevronUp'
  | 'chevronLeft'
  | 'chevronRight'
  | 'bug'
  | 'orbit'
  | 'sound'
  | 'soundOff'
  | 'skip';

/** Path data per icon (SVG "d" strings, 24 x 24 box). */
const PATHS: Record<IconName, string[]> = {
  pause: ['M8 5v14', 'M16 5v14'],
  play: ['M7 5l12 7-12 7z'],
  clock: ['M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18', 'M12 7v5l3 2'],
  wallet: ['M3 7h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H3z', 'M3 7l13-3v3', 'M16 13h2'],
  star: ['M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z'],
  anchor: ['M12 5a2 2 0 1 0 0-.01', 'M12 7v13', 'M5 12H3a9 9 0 0 0 18 0h-2', 'M8 10h8'],
  alert: ['M12 3l10 18H2z', 'M12 10v4', 'M12 17.5v.5'],
  contract: ['M6 3h9l4 4v14H6z', 'M14 3v5h5', 'M9 12h7', 'M9 16h5'],
  crane: ['M5 21V5h12', 'M5 9l4-4', 'M15 5v6', 'M13 11h4v3h-4z', 'M3 21h6'],
  wrench: ['M14.5 6.5a4 4 0 0 0 5 5l-9 9a2.1 2.1 0 0 1-3-3l9-9a4 4 0 0 0-2-2z'],
  chart: ['M4 20h16', 'M7 16v-4', 'M12 16V8', 'M17 16v-7'],
  pencil: ['M4 20l1-5L16 4l4 4L9 19z', 'M14 6l4 4'],
  cube: ['M12 3l8 4.5v9L12 21l-8-4.5v-9z', 'M4 7.5l8 4.5 8-4.5', 'M12 12v9'],
  close: ['M6 6l12 12', 'M18 6L6 18'],
  sun: [
    'M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8',
    'M12 2v2',
    'M12 20v2',
    'M2 12h2',
    'M20 12h2',
    'M4.9 4.9l1.4 1.4',
    'M17.7 17.7l1.4 1.4',
    'M4.9 19.1l1.4-1.4',
    'M17.7 6.3l1.4-1.4',
  ],
  rain: [
    'M7 15a4 4 0 0 1 .5-8A5 5 0 0 1 17 8a3.5 3.5 0 0 1 0 7z',
    'M9 18l-1 3',
    'M13 18l-1 3',
    'M17 18l-1 3',
  ],
  wind: ['M3 9h11a3 3 0 1 0-3-3', 'M3 13h15a3 3 0 1 1-3 3', 'M3 17h7'],
  storm: ['M7 14a4 4 0 0 1 .5-8A5 5 0 0 1 17 7a3.5 3.5 0 0 1 0 7z', 'M12 14l-2 4h4l-2 4'],
  ship: ['M3 15h18l-3 5H6z', 'M6 15V9h12v6', 'M10 9V5h4v4'],
  truck: ['M2 6h11v10H2z', 'M13 9h4l4 4v3h-8', 'M6 18a2 2 0 1 0 0-.01', 'M17 18a2 2 0 1 0 0-.01'],
  info: ['M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18', 'M12 11v5', 'M12 7.5v.5'],
  cursor: ['M5 3l14 7-6 2-2 6z', 'M13 12l6 6'],
  pier: ['M3 14h18', 'M5 14v6', 'M10 14v6', 'M15 14v6', 'M20 14v6', 'M3 9c3-2 6 2 9 0s6-2 9 0'],
  bridge: ['M2 10h20', 'M6 10v9', 'M18 10v9', 'M2 6h20', 'M10 10v4', 'M14 10v4'],
  grid: ['M4 4h16v16H4z', 'M4 12h16', 'M12 4v16'],
  road: ['M8 3L5 21', 'M16 3l3 18', 'M12 4v3', 'M12 11v3', 'M12 18v2'],
  gate: ['M3 21V5', 'M21 21V5', 'M3 9h18', 'M7 9V5', 'M3 5h4'],
  parking: ['M4 4h16v16H4z', 'M10 17V7h3a3 3 0 0 1 0 6h-3'],
  box: ['M4 6h16v13H4z', 'M4 10h16'],
  download: ['M12 4v11', 'M7 10l5 5 5-5', 'M4 19h16'],
  upload: ['M12 15V4', 'M7 9l5-5 5 5', 'M4 19h16'],
  flag: ['M5 21V4', 'M5 4h12l-2.5 4 2.5 4H5'],
  target: [
    'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18',
    'M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8',
    'M12 11.5v1',
  ],
  chevronDown: ['M6 9l6 6 6-6'],
  chevronUp: ['M6 15l6-6 6 6'],
  chevronLeft: ['M15 6l-6 6 6 6'],
  chevronRight: ['M9 6l6 6-6 6'],
  bug: [
    'M8 8a4 4 0 0 1 8 0v2H8z',
    'M7 10h10v5a5 5 0 0 1-10 0z',
    'M12 10v10',
    'M3 13h4',
    'M17 13h4',
    'M4 19l3-2',
    'M20 19l-3-2',
  ],
  sound: ['M4 9h4l5-4v14l-5-4H4z', 'M16 9a4 4 0 0 1 0 6', 'M18.5 6.5a7.5 7.5 0 0 1 0 11'],
  soundOff: ['M4 9h4l5-4v14l-5-4H4z', 'M16.5 9.5l5 5', 'M21.5 9.5l-5 5'],
  skip: ['M4 12h12', 'M11 6l6 6-6 6', 'M20 5v14'],
  orbit: [
    'M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6',
    'M3 12c0-3 4-5 9-5s9 2 9 5-4 5-9 5',
    'M15 17l-3 0 2 2',
  ],
};

/** The weather icon of each weather state. */
export const WEATHER_ICON_NAME: Record<WeatherState, IconName> = {
  calm: 'sun',
  rain: 'rain',
  windy: 'wind',
  storm: 'storm',
};

/** An outline icon, sized to the text around it. */
export function Icon(props: { name: IconName; title?: string }) {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={props.title ? undefined : true}
      role={props.title ? 'img' : undefined}
    >
      {props.title && <title>{props.title}</title>}
      {PATHS[props.name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
