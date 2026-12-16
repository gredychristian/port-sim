// Map data credits in the bottom-right corner (OSM's ODbL license and
// GEBCO ask for them on screen). The texts come from the map preset.
import { useGameStore } from '../store';

/** Texts that get a link to their license or source page. */
const LINKS: [match: string, url: string][] = [
  ['OpenStreetMap', 'https://www.openstreetmap.org/copyright'],
  ['GEBCO', 'https://www.gebco.net/'],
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
