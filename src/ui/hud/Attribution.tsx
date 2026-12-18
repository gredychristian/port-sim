// Map data credits in the bottom-right corner. The terrain is made from
// Natural Earth and NOAA ETOPO 2022 (tools/geo); both are public domain,
// but the sources are named anyway (CREDITS.md). The texts come from the
// map preset.
import { useGameStore } from '../store';

/** Texts that get a link to their license or source page. */
const LINKS: [match: string, url: string][] = [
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
