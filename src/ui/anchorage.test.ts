import { describe, expect, it } from 'vitest';
import type { ShipView } from '../shared/protocol';
import { WARN_LEFT_S, anchorageQueue, queueUrgent } from './anchorage';

function ship(id: number, over: Partial<ShipView>): ShipView {
  return {
    id,
    state: 'anchored',
    anchoredSince: 0,
    leaveAt: null,
    tugComing: false,
    ...over,
  } as ShipView;
}

describe('anchorageQueue', () => {
  it('lists only the ships at anchor, the one leaving soonest first', () => {
    const queue = anchorageQueue(
      [
        ship(1, { leaveAt: 9000 }),
        ship(2, { state: 'berthed' }),
        ship(3, { leaveAt: 5000, anchoredSince: 100 }),
        ship(4, { leaveAt: null, anchoredSince: 50 }), // a carrier: never leaves
      ],
      1000,
    );
    expect(queue.map((q) => q.ship.id)).toEqual([3, 1, 4]);
    expect(queue[0]).toMatchObject({ waitedS: 900, leftS: 4000 });
    expect(queue[2]!.leftS).toBeNull();
  });

  it('is urgent when a ship leaves soon and no tugboat is coming', () => {
    const soon = [ship(1, { leaveAt: WARN_LEFT_S - 1 })];
    expect(queueUrgent(anchorageQueue(soon, 0))).toBe(true);
    const fetched = [ship(1, { leaveAt: WARN_LEFT_S - 1, tugComing: true })];
    expect(queueUrgent(anchorageQueue(fetched, 0))).toBe(false);
    expect(queueUrgent(anchorageQueue([ship(1, { leaveAt: WARN_LEFT_S + 1 })], 0))).toBe(false);
  });
});
