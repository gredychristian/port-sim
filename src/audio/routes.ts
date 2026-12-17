// SimEvent to sound slot (docs/architecture.md section 11).
//
// The sim never plays sounds. It only sends SimEvents inside each snapshot.
// Here the main thread looks up the slot for each event and plays it.
import type { SimEvent, Snapshot } from '../shared/protocol';
import type { SlotId } from './slots';

/** Which slot each game event plays. Events not listed are silent. */
export const ROUTES: Partial<Record<SimEvent['type'], SlotId>> = {
  shipArrivedAnchorage: 'ship_horn',
  shipBerthed: 'ship_horn',
  craneMove: 'crane_motor',
  breakdown: 'alarm',
  accident: 'alarm',
  contractOffer: 'ui_notify',
  reputationWarning: 'ui_notify',
  weatherWarning: 'ui_notify',
  equipmentDelivered: 'ui_notify',
};

/** The part of the AudioBus that routes need. */
export interface SoundPlayer {
  play(slot: SlotId): void;
}

/** Plays the slot of every event that has one. */
export function playEvents(player: SoundPlayer, events: readonly SimEvent[]): void {
  for (const event of events) {
    const slot = ROUTES[event.type];
    if (slot) player.play(slot);
  }
}

/**
 * Plays sounds for the events of every snapshot. subscribe is
 * bridge/simClient's onSnapshot (passed in, so tests need no worker).
 * Returns a function that stops listening.
 */
export function connectAudio(
  player: SoundPlayer,
  subscribe: (callback: (s: Pick<Snapshot, 'events'>) => void) => () => void,
): () => void {
  return subscribe((s) => playEvents(player, s.events));
}
