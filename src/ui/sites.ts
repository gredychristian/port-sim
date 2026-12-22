// The sites a game can be played at (GDD 10.2.2): the new game screen
// lists them, the autosave button and the bug report name them.
//
// The UI cannot read src/data/: the sites are listed here. A site needs
// its map preset (npm run geo:build, tools/geo) before it can be played.

export interface Site {
  id: string; // map preset id (src/data/maps/<id>.json)
  name: string;
  about: string;
  ready: boolean; // false: its map preset is not built yet
}

export const SITES: Site[] = [
  {
    id: 'surabaya',
    name: 'Surabaya',
    about: 'Pesisir Selat Madura dekat Tanjung Perak. Pantai landai, lahan datar yang luas.',
    ready: true,
  },
  {
    id: 'batam',
    name: 'Batam',
    about: 'Pesisir utara Pulau Batam, menghadap Selat Singapura. Lahan berbukit dekat pantai.',
    ready: true,
  },
];

/** The name of a site by its map id (the id itself for one not listed). */
export function siteName(mapId: string): string {
  return SITES.find((s) => s.id === mapId)?.name ?? mapId;
}
