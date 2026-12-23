// Autosave slot (GDD 8.3.3): one save kept in the browser's IndexedDB, so
// a refresh or a closed tab does not lose the game. Under Tauri later
// only this file changes (a file in the app's data folder); the callers
// stay the same.
//
// The slot holds two records, written together in one transaction: the
// save text, and a small summary (site, game time, start date) that the
// new game screen reads without loading the whole save.
import type { GameStartDate } from '../shared/time';

/** What the new game screen shows about the autosave. */
export interface AutosaveInfo {
  mapId: string;
  gameTime: number; // game seconds
  startDate: GameStartDate;
  savedAt: number; // real time, ms since 1970 (Date.now())
  /** The tutorial (GDD 7.5.3, ui/tutorial.ts), so continuing goes on with it. Older autosaves have none: off. */
  tutorial?: { active: boolean; seen: string[] };
}

const DB_NAME = 'port-sim';
const DB_VERSION = 1;
const STORE = 'autosave';
const INFO_KEY = 'info';
const SAVE_KEY = 'save';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Browser ini tidak mendukung penyimpanan IndexedDB.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(new Error('Penyimpanan browser (IndexedDB) tidak bisa dibuka.'));
    req.onblocked = () => reject(new Error('Penyimpanan browser sedang dipakai tab lain.'));
  });
  // A failure is not kept: the next try opens it again.
  dbPromise.catch(() => {
    dbPromise = null;
  });
  return dbPromise;
}

/** Runs one transaction on the store; resolves with the value of the last request once it is done. */
async function run<T>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T> | void,
): Promise<T | undefined> {
  const db = await openDb();
  return new Promise<T | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = work(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req ? req.result : undefined);
    const fail = () =>
      reject(
        new Error(
          tx.error?.name === 'QuotaExceededError'
            ? 'Penyimpanan browser penuh.'
            : 'Penyimpanan browser (IndexedDB) gagal.',
        ),
      );
    tx.onerror = fail;
    tx.onabort = fail;
  });
}

/** Replaces the autosave with this save text and its summary. */
export async function writeAutosave(json: string, info: AutosaveInfo): Promise<void> {
  await run('readwrite', (store) => {
    store.put(json, SAVE_KEY);
    store.put(info, INFO_KEY);
  });
}

/** The summary of the autosave, or null when there is none. */
export async function readAutosaveInfo(): Promise<AutosaveInfo | null> {
  const info = await run<AutosaveInfo | undefined>('readonly', (store) => store.get(INFO_KEY));
  return info ?? null;
}

/** The save text of the autosave, or null when there is none. */
export async function readAutosave(): Promise<string | null> {
  const json = await run<string | undefined>('readonly', (store) => store.get(SAVE_KEY));
  return typeof json === 'string' ? json : null;
}
