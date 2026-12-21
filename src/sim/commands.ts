// Apply player commands to World.
//
// Game commands will be queued and applied at the start of the next sim
// step (docs/architecture.md section 5). These apply at once instead:
// - setSpeed controls the clock itself. Otherwise "resume" could never run
//   while paused, because no steps run when paused.
// - applyPlan answers with ok or the list of problems, and the player may
//   approve a plan while the game is paused. setYardUse (the container
//   yard panel of the 3D view) is a one-item plan, checked the same way. The worker runs one thing at a
//   time, so it still lands between two sim steps, never inside one.
// - dispatchTug answers with ok or why no tugboat can go (GDD 3.4.5), so
//   the ship panel can show the reason at once. buyEquipment and
//   assignUnit answer at once too (the equipment screen, the unit panel),
//   and so do acceptContract and rejectContract (the contract screen),
//   scheduleService (the maintenance screen, the unit panel), and
//   renameEntity (the name in the inspector: an invalid name is refused).
//   Each answer shows in the next snapshot, also while paused.
// - Dev tools (dev server only) apply at once too.
// A lost Career game (systems/reputation.ts) refuses every command: it
// stays paused on the game over screen.
import type { Command, CommandResult } from '../shared/protocol';
import { applyPlan } from './build';
import { renameEntity } from './naming';
import { addDebugOffer, addDebugTug } from './debugShips';
import { addDebugTrucks, clearDebugTrucks } from './debugTrucks';
import { acceptContract, rejectContract } from './systems/contracts';
import { buyEquipment } from './systems/deliveries';
import { devWearUnits, scheduleService } from './systems/maintenance';
import { dispatchTug } from './systems/tugs';
import { assignUnit } from './systems/units';
import { devStormSoon } from './systems/weather';
import { upgradeTerminal, upgradeUnit } from './upgrades';
import type { World } from './world';

export function applyCommand(w: World, cmd: Command): CommandResult {
  if (w.gameOver) return { ok: false, reason: 'Permainan sudah berakhir. Mulai game baru.' };
  switch (cmd.type) {
    case 'setSpeed':
      w.speed = cmd.speed;
      return { ok: true };
    case 'applyPlan':
      return applyPlan(w, cmd.plan);
    case 'setYardUse':
      return applyPlan(w, {
        items: [{ key: 1, action: 'setYardUse', structureId: cmd.blockId, use: cmd.use }],
      });
    case 'devShuffleContainers':
      if (!w.perf) return { ok: false, reason: 'Hanya tersedia di mode uji performa (?perf=1).' };
      w.perf.shuffle = cmd.enabled;
      return { ok: true };
    case 'devSpawnTrucks': {
      if (!import.meta.env.DEV) return { ok: false, reason: 'Hanya tersedia di mode dev.' };
      const reason = addDebugTrucks(w, cmd.count);
      return reason ? { ok: false, reason } : { ok: true };
    }
    case 'devClearTrucks':
      clearDebugTrucks(w);
      return { ok: true };
    case 'dispatchTug':
      return dispatchTug(w, cmd.shipId);
    case 'buyEquipment':
      return buyEquipment(w, cmd.equipmentId, cmd.count);
    case 'assignUnit':
      return assignUnit(w, cmd.unitId, cmd.post);
    case 'devAddTug': {
      if (!import.meta.env.DEV) return { ok: false, reason: 'Hanya tersedia di mode dev.' };
      const result = addDebugTug(w);
      return typeof result === 'string' ? { ok: false, reason: result } : { ok: true, id: result };
    }
    case 'acceptContract':
      return acceptContract(w, cmd.offerId);
    case 'rejectContract':
      return rejectContract(w, cmd.offerId);
    case 'scheduleService':
      return scheduleService(w, cmd.unitId);
    case 'devWearUnits':
      if (!import.meta.env.DEV) return { ok: false, reason: 'Hanya tersedia di mode dev.' };
      devWearUnits(w);
      return { ok: true };
    case 'upgradeUnit':
      return upgradeUnit(w, cmd.unitId);
    case 'upgradeTerminal':
      return upgradeTerminal(w, cmd.upgradeId);
    case 'renameEntity':
      return renameEntity(w, cmd.id, cmd.name);
    case 'devStormSoon':
      if (!import.meta.env.DEV) return { ok: false, reason: 'Hanya tersedia di mode dev.' };
      devStormSoon(w);
      return { ok: true };
    case 'devOfferContract': {
      if (!import.meta.env.DEV) return { ok: false, reason: 'Hanya tersedia di mode dev.' };
      const result = addDebugOffer(w);
      return typeof result === 'string' ? { ok: false, reason: result } : { ok: true, id: result };
    }
    default:
      // The other commands arrive with the systems they belong to.
      return { ok: false, reason: 'Perintah ini belum tersedia.' };
  }
}
