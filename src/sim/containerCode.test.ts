import { describe, expect, it } from 'vitest';
import { checkDigit, containerCode } from './containerCode';

describe('containerCode', () => {
  it('computes the ISO 6346 check digit', () => {
    expect(checkDigit('CSQU305438')).toBe(3); // known example: CSQU 305438 3
  });

  it('formats owner, padded serial, and check digit', () => {
    expect(containerCode('CSQU', 305438)).toBe('CSQU 305438 3');
    expect(containerCode('LMBU', 42)).toMatch(/^LMBU 000042 \d$/);
  });
});
