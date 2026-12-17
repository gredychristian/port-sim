// Sound slot list (docs/architecture.md section 11).
//
// A slot is a named place for one sound. The MVP has no sound files yet,
// so every file is null: playing such a slot is silent, not an error.
// To add a sound later, put the file in assets/audio/ and write its path
// here (path inside assets/, for example 'audio/ship-horn.ogg'). Game code
// does not change. Record the source of every audio file in CREDITS.md.

/** Volume groups. Each has its own volume setting. */
export type Channel = 'music' | 'ambient' | 'sfx' | 'ui';

export const CHANNELS: readonly Channel[] = ['music', 'ambient', 'sfx', 'ui'];

export interface SlotDef {
  channel: Channel;
  file: string | null; // path inside assets/, null = no sound yet
  loop?: boolean;
}

export const SLOTS = {
  music_main: { channel: 'music', file: null, loop: true },
  ambient_port: { channel: 'ambient', file: null, loop: true },
  ship_horn: { channel: 'sfx', file: null },
  crane_motor: { channel: 'sfx', file: null },
  truck_engine: { channel: 'sfx', file: null }, // not played yet: for sound at a place (later)
  alarm: { channel: 'sfx', file: null },
  weather_change: { channel: 'ambient', file: null }, // thunder, gust of wind
  ui_click: { channel: 'ui', file: null }, // HUD buttons
  ui_notify: { channel: 'ui', file: null }, // a normal notification
  ui_warning: { channel: 'ui', file: null }, // a warning notification
  game_over: { channel: 'ui', file: null },
} as const satisfies Record<string, SlotDef>;

export type SlotId = keyof typeof SLOTS;
