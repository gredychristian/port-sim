import { describe, expect, it } from 'vitest';
import { migrate, type Migration } from './migrations';

// A made-up table, to test the runner without real migrations.
const table: Record<number, Migration> = {
  1: (s) => ({ ...s, version: 2, weather: { state: 'calm', until: 0 } }),
  2: (s) => ({ ...s, version: 3, renamed: s.old, old: undefined }),
};

describe('migrate', () => {
  it('leaves a save that is already at the target version as it is', () => {
    const save = { version: 3, a: 1 };
    expect(migrate(save, 3, table)).toBe(save);
  });

  it('runs every migration in order up to the target version', () => {
    expect(migrate({ version: 1, old: 'x' }, 3, table)).toEqual({
      version: 3,
      weather: { state: 'calm', until: 0 },
      renamed: 'x',
      old: undefined,
    });
  });

  it('fails when a migration is missing', () => {
    expect(() => migrate({ version: 1 }, 2, {})).toThrow('Tidak ada migrasi save dari versi 1');
  });

  it('fails when a migration forgets to raise the version', () => {
    expect(() => migrate({ version: 1 }, 2, { 1: (s) => ({ ...s }) })).toThrow(
      'harus menghasilkan versi 2',
    );
  });
});
