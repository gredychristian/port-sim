// Apply player commands to World.
//
// Game commands will be queued and applied at the start of the next sim
// step (docs/architecture.md section 5). setSpeed is the exception: it
// controls the clock itself, so it applies at once. Otherwise "resume"
// could never run while paused, because no steps run when paused.
import type { Command, CommandResult } from '../shared/protocol';
import type { World } from './world';

export function applyCommand(w: World, cmd: Command): CommandResult {
  switch (cmd.type) {
    case 'setSpeed':
      w.speed = cmd.speed;
      return { ok: true };
    case 'devShuffleContainers':
      if (!w.perf) return { ok: false, reason: 'Hanya tersedia di mode uji performa (?perf=1).' };
      w.perf.shuffle = cmd.enabled;
      return { ok: true };
    default:
      // The other commands arrive with the systems they belong to.
      return { ok: false, reason: 'Perintah ini belum tersedia.' };
  }
}
