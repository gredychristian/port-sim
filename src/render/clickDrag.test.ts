import { describe, expect, it } from 'vitest';
import { CLICK_THRESHOLD_PX, ClickTracker } from './clickDrag';

const LEFT = 0;

describe('ClickTracker', () => {
  it('uses a threshold of about 5 px', () => {
    expect(CLICK_THRESHOLD_PX).toBe(5);
  });

  it('calls a press without movement a click', () => {
    const t = new ClickTracker();
    t.down(1, LEFT, 100, 100);
    expect(t.up(1, 100, 100)).toEqual({ result: 'click', button: LEFT });
  });

  it('allows a small wobble below the threshold', () => {
    const t = new ClickTracker();
    t.down(1, LEFT, 100, 100);
    expect(t.move(1, 103, 103)).toBe(false); // about 4.2 px
    expect(t.up(1, 103, 103)?.result).toBe('click');
  });

  it('calls a press that moves 5 px or more a drag', () => {
    const t = new ClickTracker();
    t.down(1, LEFT, 100, 100);
    expect(t.move(1, 105, 100)).toBe(true);
    expect(t.up(1, 105, 100)?.result).toBe('drag');
  });

  it('stays a drag after coming back to the start', () => {
    const t = new ClickTracker();
    t.down(1, LEFT, 100, 100);
    t.move(1, 140, 100);
    t.move(1, 100, 100);
    expect(t.up(1, 100, 100)?.result).toBe('drag');
  });

  it('counts a jump seen only at release as a drag', () => {
    const t = new ClickTracker();
    t.down(1, LEFT, 0, 0);
    expect(t.up(1, 0, 20)?.result).toBe('drag');
  });

  it('ignores other pointers and releases without a press', () => {
    const t = new ClickTracker();
    expect(t.up(1, 0, 0)).toBeNull();
    t.down(1, LEFT, 0, 0);
    t.down(2, LEFT, 50, 50); // second finger: ignored
    expect(t.move(2, 90, 90)).toBe(false);
    expect(t.up(2, 90, 90)).toBeNull();
    expect(t.up(1, 0, 0)?.result).toBe('click');
  });

  it('forgets the press on cancel', () => {
    const t = new ClickTracker();
    t.down(1, LEFT, 0, 0);
    t.cancel();
    expect(t.up(1, 0, 0)).toBeNull();
  });

  it('reports which button started the press', () => {
    const t = new ClickTracker();
    t.down(1, 1, 0, 0);
    expect(t.up(1, 0, 0)).toEqual({ result: 'click', button: 1 });
  });
});
