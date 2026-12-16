import { afterEach, describe, expect, it } from 'vitest';
import { getSelectedId, onSelection, setSelectedId } from './selection';

afterEach(() => setSelectedId(null));

describe('selection', () => {
  it('starts empty and tells listeners about changes only', () => {
    expect(getSelectedId()).toBeNull();
    const seen: (number | null)[] = [];
    const stop = onSelection((id) => seen.push(id));
    setSelectedId(7);
    setSelectedId(7); // same id: no news
    setSelectedId(null);
    stop();
    setSelectedId(9); // stopped: not heard
    expect(seen).toEqual([7, null]);
    expect(getSelectedId()).toBe(9);
  });
});
