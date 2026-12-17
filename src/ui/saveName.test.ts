import { describe, expect, it } from 'vitest';
import { saveFileName } from './saveName';

const date = { year: 2027, month: 3, day: 4, hour: 8, minute: 30, second: 0 };

describe('saveFileName', () => {
  it('names the file by the site and the game date', () => {
    expect(saveFileName('surabaya', date)).toBe('surabaya-2027-03-04.portsave');
  });

  it('keeps only safe characters of the site', () => {
    expect(saveFileName('Tanjung Priok/2', date)).toBe('tanjung-priok-2-2027-03-04.portsave');
    expect(saveFileName('***', date)).toBe('game-2027-03-04.portsave');
  });
});
