// SimApi implementation: everything the main thread can call on the worker.
//
// worker.ts hands this object to Comlink.expose(). On the main thread every
// method becomes async (returns a Promise), because each call is really a
// message sent to the worker and an answer sent back.
import * as Comlink from 'comlink';
import type { Command, CommandResult, FullState, SimApi, Snapshot } from '../shared/protocol';
import type { RulesData, ShippingLinesData } from '../shared/types';
import linesJson from '../data/shipping-lines.json';
import rulesJson from '../data/rules.json';
import { SimLoop, stepWorld } from './clock';
import { applyCommand } from './commands';
import { perfShuffle, setupPerf } from './perf';
import { buildSnapshot } from './snapshot';
import { createWorld, type World } from './world';

const rules: RulesData = rulesJson;
const lines: ShippingLinesData = linesJson;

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
    const snap = buildSnapshot(world);
    // transfer() moves the Float32Array memory to the main thread instead
    // of copying it. After this the worker can no longer use that buffer.
    listener(Comlink.transfer(snap, [snap.movers.buffer]));
  };

  return {
    async init(opts) {
      loop?.stop();
      const w = createWorld(opts);
      if (opts.perf) setupPerf(w);
      world = w;
      lastTickMs = performance.now();
      loop = new SimLoop({
        now: () => performance.now(),
        getSpeed: () => w.speed,
        step: () => stepWorld(w),
        afterTick,
      });
      loop.start();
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
        shippingLines: lines.lines,
        yardSlot: rules.yard,
        yardBlocks: w.yardBlocks,
        containers: [...w.containers.values()],
        ships: [],
        units: [],
      };
    },

    async inspect() {
      throw new Error('inspect() belum dibuat.');
    },

    async save() {
      throw new Error('save() belum dibuat (Tugas 8).');
    },

    async load() {
      throw new Error('load() belum dibuat (Tugas 8).');
    },
  };
}
