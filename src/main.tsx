// Entry point. Loads the game (game.tsx), or on the dev server with
// ?gallery in the URL the asset gallery (gallery.ts) instead, without the
// sim. In a build import.meta.env.DEV is false, so the gallery is left out
// of the bundle.
const gallery = import.meta.env.DEV && new URLSearchParams(window.location.search).has('gallery');
const start = gallery ? import('./gallery') : import('./game');
start.catch((err: unknown) => console.error(err));
