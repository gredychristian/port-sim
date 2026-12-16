// Map presets made by tools/build-map/ (docs/architecture.md section 7).
//
// import.meta.glob() lets Vite bundle every src/data/maps/*.json found at
// build time. A map that has not been built yet is simply missing: the sim
// then runs without one and render shows its temporary land.
import type { MapPreset } from '../shared/types';

const files = import.meta.glob<MapPreset>('../data/maps/*.json', {
  eager: true,
  import: 'default',
});

/** All map presets, by id. */
export const MAP_PRESETS: ReadonlyMap<string, MapPreset> = new Map(
  Object.values(files).map((m) => [m.id, m]),
);

/** The preset for mapId, or null when it has not been built yet. */
export function getMapPreset(mapId: string): MapPreset | null {
  return MAP_PRESETS.get(mapId) ?? null;
}
