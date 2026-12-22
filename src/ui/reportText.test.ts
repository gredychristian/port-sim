import { describe, expect, it } from 'vitest';
import { reportText, type ReportInput } from './reportText';

const BASE: ReportInput = {
  version: '0.0.0',
  build: 'abc1234',
  mapId: 'surabaya',
  mode: 'career',
  gameTime: 3 * 86400 + 2 * 3600,
  startDate: { year: 2027, month: 1, day: 1, hour: 6, minute: 0 },
  userAgent: 'Mozilla/5.0 (Uji)',
  window: { w: 1366, h: 768 },
  screen: { w: 1366, h: 768 },
  pixelRatio: 1,
};

describe('bug report text (GDD 7.3.8)', () => {
  it('names the version, site, mode, game date, browser, and screen size, and asks for the save file', () => {
    const text = reportText(BASE);
    expect(text).toContain('Versi game: 0.0.0 (build abc1234)');
    expect(text).toContain('Peta: Surabaya');
    expect(text).toContain('Mode: Career');
    expect(text).toContain('Tanggal game: 4 Jan 2027 08:00');
    expect(text).toContain('Browser: Mozilla/5.0 (Uji)');
    expect(text).toContain('Ukuran layar: jendela 1366 x 768, layar 1366 x 768, skala 1');
    expect(text).toContain('Apa yang terjadi:');
    expect(text).toContain('Lampirkan file save (tombol Save di bar atas)');
  });

  it('says there is no game yet on the new game screen', () => {
    const text = reportText({ ...BASE, mapId: null, mode: null, startDate: null });
    expect(text).toContain('Peta: belum ada game');
    expect(text).toContain('Mode: -');
    expect(text).toContain('Tanggal game: -');
    expect(text).toContain('lampirkan juga file save');
  });
});
