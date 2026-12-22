// Back to the default speed when something needs the player (GDD 3.2): a
// ship at the anchorage, a contract offer, a breakdown, and the like. Any
// running speed other than the default (faster, or the real-time 1x) goes
// back to DEFAULT_SPEED; a paused game stays paused. Not a game system:
// the speed never changes what happens in the game, only how fast.
import { DEFAULT_SPEED, type SimEvent } from '../shared/protocol';
import type { World } from './world';

/** The events that set the speed back to the default. */
export const ATTENTION_EVENTS: ReadonlySet<SimEvent['type']> = new Set<SimEvent['type']>([
  'shipArrivedAnchorage',
  'shipWaitWarning',
  'shipLeftAngry',
  'contractOffer',
  'equipmentDelivered',
  'breakdown',
  'accident',
  'reputationWarning',
  'weatherWarning',
  'berthUnreachable',
]);

/** Sets the default speed when an event from index `from` on needs the player. */
export function slowDownForEvents(w: World, from: number): void {
  if (w.speed === 0 || w.speed === DEFAULT_SPEED) return;
  for (let i = from; i < w.events.length; i++) {
    if (ATTENTION_EVENTS.has(w.events[i]!.type)) {
      w.speed = DEFAULT_SPEED;
      return;
    }
  }
}
