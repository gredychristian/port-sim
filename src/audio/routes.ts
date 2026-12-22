// SimEvent to sound slot (docs/architecture.md section 11).
//
// The sim never plays sounds. It only sends SimEvents inside each snapshot.
// Here the main thread looks up the slot for each event and plays it.
import type { SimEvent, Snapshot } from '../shared/protocol';
import type { SlotId } from './slots';

/**
 * Which slot each game event plays. Every event type must be listed (the
 * Record type makes TypeScript ask for a new one), so no event is silent by
 * mistake. A slot without a file (slots.ts) is silent until a file is added.
 */
export const ROUTES: Record<SimEvent['type'], SlotId> = {
  shipArrivedAnchorage: 'ship_horn',
  shipLeftAngry: 'ship_horn',
  shipWaitWarning: 'ui_warning',
  shipBerthed: 'ship_horn',
  equipmentDelivered: 'ui_notify',
  breakdown: 'alarm',
  accident: 'alarm',
  contractOffer: 'ui_notify',
  reputationWarning: 'ui_warning',
  weatherChanged: 'weather_change',
  weatherWarning: 'ui_warning',
  pathInvalid: 'ui_warning',
  craneMove: 'crane_motor',
  terrainChanged: 'ui_click', // silent in practice: the Setujui click already sounds
  berthUnreachable: 'ui_warning',
  gameOver: 'game_over',
};

/** Slots that play all the time once sound is allowed: music and the port's sound. */
export const LOOP_SLOTS: readonly SlotId[] = ['music_main', 'ambient_port'];

/** The part of the AudioBus that routes need. */
export interface SoundPlayer {
  play(slot: SlotId): void;
}

/** Plays the slot of every event. */
export function playEvents(player: SoundPlayer, events: readonly SimEvent[]): void {
  for (const event of events) {
    player.play(ROUTES[event.type]);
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
