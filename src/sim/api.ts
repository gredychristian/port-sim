// SimApi implementation: everything the main thread can call on the worker.
//
// worker.ts hands this object to Comlink.expose(). On the main thread every
// method becomes async (returns a Promise), because each call is really a
// message sent to the worker and an answer sent back.
import * as Comlink from 'comlink';
import type { Command, CommandResult, FullState, SimApi, Snapshot } from '../shared/protocol';
import type {
  ContainerSpec,
  RulesData,
  ShippingLinesData,
  ShipsData,
  StructureModelsData,
  TutorialData,
  TutorialLayout,
} from '../shared/types';
import containersJson from '../data/containers.json';
import linesJson from '../data/shipping-lines.json';
import rulesJson from '../data/rules.json';
import shipsJson from '../data/ships.json';
import structureModelsJson from '../data/structure-models.json';
import tutorialJson from '../data/tutorial.json';
import { SimLoop, stepWorld } from './clock';
import { BUILD_RULES } from './build';
import { applyCommand } from './commands';
import { perfShuffle, setupPerf } from './perf';
import { PRICES } from './prices';
import { loadPlayableWorld, saveWorld } from './save/serialize';
import { EQUIPMENT } from './equipment';
import { buildSnapshot, fleetView } from './snapshot';
import { contractsView } from './systems/contracts';
import { financeView } from './systems/economy';
import { licenseRevokeAt } from './systems/reputation';
import { shipWork } from './systems/jobs';
import { shipViews } from './systems/ships';
import { weatherView } from './systems/weather';
import { terminalUpgradeViews, UNIT_UPGRADE } from './upgrades';
import { createWorld, type World } from './world';

const rules: RulesData = rulesJson;
const lines: ShippingLinesData = linesJson;
const ships: ShipsData = shipsJson;
const containerSpec: ContainerSpec = containersJson;
const structureModels: StructureModelsData = structureModelsJson;
// JSON arrays come in as number[][]; the points are pairs (checked in tests/tutorialLayout.test.ts).
const tutorial = tutorialJson as unknown as TutorialData;

/** The tutorial's example terminal of a map (GDD 7.5.7.2), or null when tutorial.json has none. */
function tutorialLayoutOf(mapId: string): TutorialLayout | null {
  const layout = tutorial.maps[mapId];
  if (!layout) return null;
  const { yardSlots, yardRows, roadWidthM } = tutorial;
  return { ...layout, yardSlots, yardRows, roadWidthM };
}

export function createSimApi(): SimApi {
  let world: World | undefined;
  let loop: SimLoop | undefined;
  let listener: ((s: Snapshot) => void) | undefined;
  let lastTickMs = 0;

  const needWorld = (): World => {
    if (!world) throw new Error('Sim belum dimulai: panggil init() dulu.');
    return world;
  };

  const afterTick = () => {
    const now = performance.now();
    if (world && world.speed !== 0) perfShuffle(world, now - lastTickMs);
    lastTickMs = now;
    sendSnapshot();
  };

  const sendSnapshot = () => {
    if (!world || !listener) return;
    const snap = buildSnapshot(world, loop?.fraction() ?? 0);
    // transfer() moves the Float32Array memory to the main thread instead
    // of copying it. After this the worker can no longer use that buffer.
    listener(Comlink.transfer(snap, [snap.movers.buffer]));
  };

  /** Replaces the world and restarts the loop for it (new game or load). */
  const run = (w: World) => {
    loop?.stop();
    world = w;
    lastTickMs = performance.now();
    loop = new SimLoop({
      now: () => performance.now(),
      getSpeed: () => w.speed,
      step: () => stepWorld(w),
      afterTick,
    });
    loop.start();
  };

  return {
    async init(opts) {
      const w = createWorld(opts);
      if (opts.perf) setupPerf(w);
      run(w);
    },

    subscribe(onSnapshot) {
      // onSnapshot is a Comlink.proxy from the main thread: calling it here
      // sends a message back to the main thread, which runs the real function.
      listener = onSnapshot;
    },

    async command(cmd: Command): Promise<CommandResult> {
      return applyCommand(needWorld(), cmd);
    },

    async getFullState(): Promise<FullState> {
      const w = needWorld();
      return {
        mapId: w.mapId,
        map: w.map,
        mode: w.mode,
        startDate: rules.startDate,
        perf: w.perf !== null,
        gameTime: w.gameTime,
        speed: w.speed,
        money: w.money,
        reputation: w.reputation,
        licenseRevokeAt: licenseRevokeAt(w),
        gameOver: w.gameOver,
        reputationRules: rules.reputation,
        weather: weatherView(w),
        weatherRules: rules.weather,
        unitUpgrade: UNIT_UPGRADE,
        terminalUpgrades: terminalUpgradeViews(w),
        shippingLines: lines.lines,
        containerSpec,
        buildRules: BUILD_RULES,
        shipClasses: ships.classes,
        carrierClass: ships.carrier,
        equipment: [...EQUIPMENT],
        handlingSpeedFactor: rules.jobs.handlingSpeedFactor,
        gateTrucks: rules.gateTrucks,
        structureModels,
        tutorialLayout: tutorialLayoutOf(w.mapId),
        structures: w.structures,
        pathWarnings: w.pathWarnings,
        seaWarnings: w.seaWarnings,
        yardBlocks: w.yardBlocks,
        containers: [...w.containers.values()],
        ships: shipViews(w, shipWork(w)),
        fleet: fleetView(w),
        prices: PRICES,
        finance: financeView(w),
        contracts: contractsView(w),
      };
    },

    async inspect() {
      throw new Error('inspect() belum dibuat.');
    },

    async save() {
      return saveWorld(needWorld(), new Date().toISOString());
    },

    async load(json) {
      // loadPlayableWorld() throws on a bad file before anything changes,
      // so the running game keeps going if the load fails.
      run(loadPlayableWorld(json));
    },
  };
}
