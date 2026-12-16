// Container codes in ISO 6346 style, e.g. "LMBU 123456 7".
// 4 letters (3 owner letters + category U), 6 digit serial, 1 check digit.

// Letter values: A = 10, B = 12, ... skipping multiples of 11 (11, 22, 33).
const LETTER_VALUES = new Map<string, number>();
{
  let v = 10;
  for (const ch of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
    if (v % 11 === 0) v++;
    LETTER_VALUES.set(ch, v++);
  }
}

/** ISO 6346 check digit for the first 10 characters (4 letters + 6 digits). */
export function checkDigit(first10: string): number {
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const ch = first10[i] ?? '0';
    const value = LETTER_VALUES.get(ch) ?? Number(ch);
    sum += value * 2 ** i;
  }
  return (sum % 11) % 10;
}

/** Full display code from a 4 letter owner code (e.g. "LMBU") and a serial 0..999999. */
export function containerCode(owner: string, serial: number): string {
  const digits = String(serial).padStart(6, '0');
  return `${owner} ${digits} ${checkDigit(owner + digits)}`;
}
