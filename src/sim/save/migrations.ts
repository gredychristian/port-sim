// Save format migrations (docs/architecture.md section 10).
//
// Every change to the shape of the save file raises SAVE_VERSION in
// serialize.ts and adds one function here: migrations[n] turns a version n
// save into a version n + 1 save. Loading an old save runs them in order,
// so a version 1 save goes 1 -> 2 -> 3 ... until it reaches SAVE_VERSION.

/** A parsed save file before it is checked: plain JSON data. */
export type RawSave = Record<string, unknown>;

export type Migration = (save: RawSave) => RawSave;

export const migrations: Record<number, Migration> = {
  // Example for the future:
  // 1: (s) => ({ ...s, version: 2, weather: s.weather ?? { state: 'calm', until: 0 } }),
};

/** Runs the migrations from the save's version up to target. */
export function migrate(
  save: RawSave,
  target: number,
  table: Record<number, Migration> = migrations,
): RawSave {
  let s = save;
  while ((s.version as number) < target) {
    const from = s.version as number;
    const step = table[from];
    if (!step) throw new Error(`Tidak ada migrasi save dari versi ${from}.`);
    s = step(s);
    if (s.version !== from + 1) {
      throw new Error(`Migrasi save versi ${from} harus menghasilkan versi ${from + 1}.`);
    }
  }
  return s;
}
