import { describe, expect, it } from 'vitest';
import { getSelectionScreen, onSelectionScreen, setSelectionScreen } from './selectionMark';

describe('the mark over the selected object: render -> ui', () => {
  it('passes each screen point on, null when nothing is marked; a stopped listener hears no more', () => {
    const heard: unknown[] = [];
    const stop = onSelectionScreen((p) => heard.push(p));
    setSelectionScreen({ x: 10, y: 20, onScreen: true });
    expect(getSelectionScreen()).toEqual({ x: 10, y: 20, onScreen: true });
    setSelectionScreen(null);
    expect(getSelectionScreen()).toBeNull();
    stop();
    setSelectionScreen({ x: 1, y: 2, onScreen: false });
    expect(heard).toEqual([{ x: 10, y: 20, onScreen: true }, null]);
    setSelectionScreen(null);
  });
});
