// What stays on this device between two starts: the last state of the server, and what still waits
// to be sent. Both go when the member leaves or loses access. No tokens or codes are ever in them.
import type { State } from '../../core/api.ts';
import type { BoughtState } from '../../core/stock.ts';

export const STATE_KEY = 'sabad.state.v1';
export const QUEUE_KEY = 'sabad.queue.v1';
/** When the SMS code that was asked for runs out: two times, never the number. See useSms.ts. */
export const CODE_KEY = 'sabad.smsCode.v1';
export const QUEUE_MAX = 100;

export type Saved = { savedAt: number; state: State };

/** An "add" or a "buy" that the server has not confirmed. The opId is the one of the tap. */
export type Queued = { opId: string; at: number } & (
  | {
      type: 'add';
      /** The temporary ids of the item and of its request, until the server gives its own. */
      id: number;
      wantId: string;
      name: string;
      quantity: string;
      note: string;
      tracked: boolean;
    }
  | {
      type: 'buy';
      /** The temporary id of the purchase it shows. */
      purchaseId: number;
      /** Negative, and the wantId invented, while the item itself still waits to be added. */
      itemId: number;
      itemName: string;
      wantId: string;
      invented: boolean;
      quantity: string;
      buyerId: number;
      bought: BoughtState;
      /** Undone before the server had it: the undo follows it, also after a restart. */
      undo?: { opId: string };
    }
);

/** A queued action that the server refused for good; shown until the member closes it. */
export type Rejected = { opId: string; type: Queued['type']; name: string; error: string };

export type Outbox = { queue: Queued[]; rejected: Rejected[] };

export type Local = {
  readState(): Saved | null;
  writeState(saved: Saved): void;
  readOutbox(): Outbox;
  writeOutbox(outbox: Outbox): void;
  clear(): void;
};

const emptyOutbox = (): Outbox => ({ queue: [], rejected: [] });

/** A place for the two entries: localStorage, or the memory of the page where that does not work. */
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function memory(): Store {
  const entries = new Map<string, string>();
  return {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => void entries.set(key, value),
    removeItem: (key) => void entries.delete(key),
  };
}

export function createLocal(storage: () => Store = () => localStorage): Local {
  let fallback: Store | null = null;

  /** Private windows and full storage throw; from then on the page remembers by itself. */
  function use<T>(action: (store: Store) => T): T {
    if (!fallback) {
      try {
        return action(storage());
      } catch {
        fallback = memory();
      }
    }
    return action(fallback);
  }

  function read(key: string): unknown {
    try {
      return JSON.parse(use((store) => store.getItem(key)) ?? 'null');
    } catch {
      return null;
    }
  }

  return {
    readState() {
      const saved = read(STATE_KEY) as Saved | null;
      return saved && typeof saved.savedAt === 'number' && saved.state?.me && Array.isArray(saved.state.items)
        ? saved
        : null;
    },
    writeState: (saved) => use((store) => store.setItem(STATE_KEY, JSON.stringify(saved))),
    readOutbox() {
      const outbox = read(QUEUE_KEY) as Outbox | null;
      return outbox && Array.isArray(outbox.queue) && Array.isArray(outbox.rejected) ? outbox : emptyOutbox();
    },
    writeOutbox(outbox) {
      if (outbox.queue.length || outbox.rejected.length) {
        use((store) => store.setItem(QUEUE_KEY, JSON.stringify(outbox)));
      } else use((store) => store.removeItem(QUEUE_KEY));
    },
    clear() {
      fallback?.removeItem(STATE_KEY);
      fallback?.removeItem(QUEUE_KEY);
      fallback?.removeItem(CODE_KEY);
      try {
        storage().removeItem(STATE_KEY);
        storage().removeItem(QUEUE_KEY);
        storage().removeItem(CODE_KEY);
      } catch {
        // Nothing was stored there.
      }
    },
  };
}

/** For a page without a storage of its own, and for tests. */
export const memoryLocal = () => {
  const store = memory();
  return createLocal(() => store);
};

export const local = createLocal();
