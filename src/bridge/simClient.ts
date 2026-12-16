// Bridge between the main thread and the sim worker.
//
// The sim runs in a Web Worker (a second thread, see sim/worker.ts). The
// worker is started from a URL, never imported, so sim/ code stays out of
// the main bundle. Vite sees `new URL(..., import.meta.url)` and builds the
// worker as its own file.
//
// Comlink.wrap() gives an object with the SimApi methods. Each call becomes
// a message to the worker and returns a Promise with the answer.
//
// render/, ui/ and audio/ never talk to the worker directly: they listen
// here with onSnapshot() / onFullState() and send commands with sendCommand().
import * as Comlink from 'comlink';
import type { Command, CommandResult, FullState, SimApi, Snapshot } from '../shared/protocol';
import type { GameMode } from '../shared/types';

type Listener<T> = (value: T) => void;

const worker = new Worker(new URL('../sim/worker.ts', import.meta.url), { type: 'module' });
const sim = Comlink.wrap<SimApi>(worker);

const snapshotListeners = new Set<Listener<Snapshot>>();
const fullStateListeners = new Set<Listener<FullState>>();

function emit<T>(listeners: Set<Listener<T>>, value: T): void {
  for (const listener of listeners) listener(value);
}

/** Calls callback for every snapshot (about 20 per second). Returns a function that stops it. */
export function onSnapshot(callback: Listener<Snapshot>): () => void {
  snapshotListeners.add(callback);
  return () => snapshotListeners.delete(callback);
}

/** Calls callback with the whole world, once at start and after each load. */
export function onFullState(callback: Listener<FullState>): () => void {
  fullStateListeners.add(callback);
  return () => fullStateListeners.delete(callback);
}

/** Sends a player command to the sim. The sim decides; the answer says ok or why not. */
export function sendCommand(cmd: Command): Promise<CommandResult> {
  return sim.command(cmd);
}

/** Starts a new game in the worker and begins receiving snapshots. */
export async function startSim(opts: {
  mapId: string;
  mode: GameMode;
  seed: number;
}): Promise<FullState> {
  // Comlink.proxy() sends a reference instead of a copy: when the worker
  // calls this function, Comlink runs it here on the main thread.
  await sim.subscribe(Comlink.proxy((s: Snapshot) => emit(snapshotListeners, s)));
  await sim.init(opts);
  const full = await sim.getFullState();
  emit(fullStateListeners, full);
  return full;
}
