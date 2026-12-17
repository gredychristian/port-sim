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
import type {
  Command,
  CommandResult,
  FullState,
  SimApi,
  SimInitOptions,
  Snapshot,
} from '../shared/protocol';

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

let subscribed: Promise<void> | null = null;

/** Asks the worker for snapshots, once: before the first new game or load. */
function subscribe(): Promise<void> {
  // Comlink.proxy() sends a reference instead of a copy: when the worker
  // calls this function, Comlink runs it here on the main thread.
  subscribed ??= sim.subscribe(Comlink.proxy((s: Snapshot) => emit(snapshotListeners, s)));
  return subscribed;
}

/** Starts a new game in the worker and begins receiving snapshots. */
export async function startSim(opts: SimInitOptions): Promise<FullState> {
  await subscribe();
  await sim.init(opts);
  return refreshFullState();
}

/** The running game as save file text (JSON). */
export function saveGame(): Promise<string> {
  return sim.save();
}

/**
 * Loads a save file into the worker, then sends the new whole world to
 * render and ui so they redraw everything. Rejects with a readable message
 * if the file is invalid; the running game then keeps going.
 */
export async function loadGame(json: string): Promise<FullState> {
  await subscribe(); // a load from the new game screen starts the snapshots too
  await sim.load(json);
  return refreshFullState();
}

async function refreshFullState(): Promise<FullState> {
  const full = await sim.getFullState();
  emit(fullStateListeners, full);
  return full;
}
