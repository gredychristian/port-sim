// The queue of ships waiting at the anchorage (GDD 3.4.4), for the top bar
// and the ship panel. Pure, so it is tested without React.
import type { ShipView } from '../shared/protocol';
import { SECONDS_PER_HOUR } from '../shared/time';

/** A waiting ship turns red when less than this is left before it leaves (display only). */
export const WARN_LEFT_S = 4 * SECONDS_PER_HOUR;

export interface QueuedShip {
  ship: ShipView;
  waitedS: number; // at anchor so far
  leftS: number | null; // until it gives up and leaves; null = it does not leave (carrier)
}

/**
 * The ships at anchor, the most urgent first: the one that leaves soonest,
 * then the ones that never leave (equipment carriers), longest waiting first.
 */
export function anchorageQueue(ships: readonly ShipView[], gameTime: number): QueuedShip[] {
  return ships
    .filter((s) => s.state === 'anchored')
    .map((ship) => ({
      ship,
      waitedS: ship.anchoredSince !== null ? gameTime - ship.anchoredSince : 0,
      leftS: ship.leaveAt !== null ? ship.leaveAt - gameTime : null,
    }))
    .sort(
      (a, b) =>
        (a.leftS ?? Infinity) - (b.leftS ?? Infinity) ||
        b.waitedS - a.waitedS ||
        a.ship.id - b.ship.id,
    );
}

/** True when some ship in the queue leaves soon and has no tugboat coming. */
export function queueUrgent(queue: readonly QueuedShip[]): boolean {
  return queue.some((q) => q.leftS !== null && q.leftS < WARN_LEFT_S && !q.ship.tugComing);
}
