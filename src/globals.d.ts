// Constants that Vite writes into the code at build time (`define` in vite.config.ts).

/** Game version from package.json. */
declare const __APP_VERSION__: string;

/** The commit the game was built from (short hash), or 'dev' without git. */
declare const __APP_BUILD__: string;
