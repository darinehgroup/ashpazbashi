// Where the kitchen is kept: in the IndexedDB of this device, one record for each table.
import { EMPTY, type Tables } from './db.ts';

const NAME = 'ashpazbashi';
const STORE = 'tables';

export type Disk = {
  read(): Promise<Tables>;
  /** Writes the tables that have changed, all of them or none. */
  write(next: Tables, before: Tables): void;
};

type Options = {
  /** Something could not be written, for example because the device is full. */
  onProblem(): void;
  /** Another window of the app has written something. */
  onOthers(): void;
};

/** Rejects where nothing can be kept, such as the private windows of some browsers. */
export async function openDisk({ onProblem, onOthers }: Options): Promise<Disk> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => void request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  // A later version of the app in another window needs a new shape.
  database.onversionchange = () => database.close();
  const channel = new BroadcastChannel(NAME);
  channel.onmessage = onOthers;
  // Asks the browser not to throw this away when space gets short; an app of its own is never asked to.
  void navigator.storage?.persist?.().catch(() => {});

  return {
    read: () =>
      new Promise((resolve, reject) => {
        const transaction = database.transaction(STORE);
        const store = transaction.objectStore(STORE);
        const keys = store.getAllKeys();
        const values = store.getAll();
        transaction.oncomplete = () =>
          resolve({ ...EMPTY, ...Object.fromEntries(keys.result.map((key, index) => [key, values.result[index]])) });
        transaction.onerror = () => reject(transaction.error);
      }),
    write(next, before) {
      try {
        const transaction = database.transaction(STORE, 'readwrite');
        const store = transaction.objectStore(STORE);
        for (const table of Object.keys(next) as (keyof Tables)[]) {
          if (next[table] !== before[table]) store.put(next[table], table);
        }
        transaction.oncomplete = () => channel.postMessage('changed');
        transaction.onabort = onProblem;
        // Without this it waits for the page once more, and is lost when the app is closed right after a tap.
        transaction.commit();
      } catch {
        onProblem();
      }
    },
  };
}
