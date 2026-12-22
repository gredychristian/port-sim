import { describe, expect, it } from 'vitest';
import { DEFAULT_SPEED } from '../shared/protocol';
import { slowDownForEvents } from './attention';
import { stepWorld } from './clock';
import { devStormSoon } from './systems/weather';
import { createWorld } from './world';

function world() {
  return createWorld({ mapId: 'test', mode: 'sandbox', seed: 1 });
}

describe('back to the default speed (GDD 3.2)', () => {
  it('starts a game at the default speed', () => {
    expect(world().speed).toBe(DEFAULT_SPEED);
  });

  it.each([1, 300, 1200] as const)('goes from %ix to the default on a contract offer', (speed) => {
    const w = world();
    w.speed = speed;
    w.events.push({ type: 'contractOffer', offerId: 1 });
    slowDownForEvents(w, 0);
    expect(w.speed).toBe(DEFAULT_SPEED);
  });

  it('keeps a paused game paused, and ignores routine events', () => {
    const w = world();
    w.speed = 0;
    w.events.push({ type: 'shipArrivedAnchorage', shipId: 1 });
    slowDownForEvents(w, 0);
    expect(w.speed).toBe(0);
    w.speed = 1200;
    w.events.push({ type: 'craneMove', unitId: 2 });
    slowDownForEvents(w, 1); // the ship came before: only the crane move is new
    expect(w.speed).toBe(1200);
  });

  it('slows down in the step whose event needs the player', () => {
    const w = world();
    w.speed = 1200;
    w.events.push({ type: 'breakdown', unitId: 3 }); // between steps: not this step's
    stepWorld(w);
    expect(w.speed).toBe(1200);
    devStormSoon(w); // the storm warning comes in the next step
    stepWorld(w);
    expect(w.events.some((e) => e.type === 'weatherWarning')).toBe(true);
    expect(w.speed).toBe(DEFAULT_SPEED);
  });
});
