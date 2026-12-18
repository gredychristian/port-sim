// Map data credits in the bottom-right corner. The terrain of the presets
// is made from the OpenStreetMap coastline (its ODbL license asks for the
// credit on screen) and NOAA ETOPO 2022 heights (tools/geo, CREDITS.md).
// The texts come from the map preset.
import { useGameStore } from '../store';

/** Texts that get a link to their license or source page. */
const LINKS: [match: string, url: string][] = [
  ['OpenStreetMap', 'https://www.openstreetmap.org/copyright'],
  ['Natural Earth', 'https://www.naturalearthdata.com/'],
  ['ETOPO', 'https://www.ncei.noaa.gov/products/etopo-global-relief-model'],
];

export function Attribution() {
  const attribution = useGameStore((s) => s.attribution);
  if (attribution.length === 0) return null;
  return (
    <div className="attribution">
      {attribution.map((text, i) => {
        const url = LINKS.find(([match]) => text.includes(match))?.[1];
        return (
          <span key={text}>
            {i > 0 && ' · '}
            {url ? (
              <a href={url} target="_blank" rel="noreferrer">
                {text}
              </a>
            ) : (
              text
            )}
          </span>
        );
      })}
    </div>
  );
}
