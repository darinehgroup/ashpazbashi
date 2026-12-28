// What a signed-in device knows about the items: the last answer of the server, and on top of it the
// changes that are still on their way. A change that fails is dropped, and with it what it showed.
// No DOM here, so node:test can run it.
import type { Item, OpRequest, OpResult, Purchase, State } from '../../core/api.ts';
import { displayName, nameKey } from '../../core/normalize.ts';
import { type Action, applyAction, type BoughtState, type ItemState, NEW_ITEM, type Stock } from '../../core/stock.ts';
import { cleanText } from '../../core/text.ts';
import { call, type Failure } from './api.ts';

/** What the user did, with the item as it was on the screen at that moment. */
export type Command =
  | { type: 'add'; name: string; quantity: string; note: string; tracked: boolean }
  | { type: 'setStock'; item: Item; stock: Stock }
  | { type: 'remove'; item: Item }
  | { type: 'untrack'; item: Item }
  | { type: 'buy'; item: Item }
  | { type: 'undoBuy'; purchase: Purchase }
  | { type: 'undo'; targetOpId: string; before: Item };

export type Outcome =
  | { kind: 'done'; result: OpResult }
  /** retry sends the same opId again, so the server cannot do the action twice. */
  | { kind: 'failed'; failure: Failure; retry(): Sent }
  /** It built on an action that did not happen. */
  | { kind: 'dropped' };

export type Sent = {
  opId: string;
  /** With buy: the purchase as shown until the server answers; undoBuy accepts it. */
  purchase?: Purchase;
  done: Promise<Outcome>;
};

export type Snapshot = {
  /** Null until the first answer. */
  state: State | null;
  /** Why the last GET /api/state failed. */
  loadError: Failure | null;
};

type Body = OpRequest extends infer Op ? (Op extends OpRequest ? Omit<Op, 'opId'> : never) : never;

type Entry = {
  opId: string;
  /** Shows the change on top of a state. */
  show(state: State): State;
  /** Made when its turn comes, from what the server has confirmed by then; null drops the action. */
  body(confirmed: State | null): Body | null;
  /** Kept for a retry, which must send the same thing. */
  sentBody?: Body;
  /** Takes what a later action needs from the answer; part of the entry, so that a retry does it too. */
  answered?(result: OpResult): void;
  /** With buy: the temporary id of the purchase it shows. */
  buys?: number;
};

export type Store = ReturnType<typeof createStore>;

/** alive turns false when the member signs out; what still waits in the queue is then never sent. */
export function createStore(clock: () => number = Date.now, alive: () => boolean = () => true) {
  let confirmed: State | null = null;
  let loadError: Failure | null = null;
  let pending: Entry[] = [];
  let snapshot: Snapshot = { state: null, loadError: null };
  /** Server time minus device time. */
  let skew = 0;
  let queue: Promise<unknown> = Promise.resolve();
  let sends = 0;
  let loads = 0;
  let temporaryId = 0;
  const listeners = new Set<() => void>();
  /** wantIds made here to show a change; the server makes its own. */
  const invented = new Set<string>();
  const failed = new Set<string>();
  /** The id of a purchase shown before the server answered, and then its real one. */
  const purchaseIds = new Map<number, number>();
  /** What purchases made on this device remember, to show their undo at once. */
  const boughtStates = new Map<number, BoughtState>();

  const now = () => clock() + skew;

  function emit() {
    const state = confirmed && pending.reduce((shown, entry) => entry.show(shown), confirmed);
    snapshot = { state, loadError };
    for (const listener of listeners) listener();
  }

  async function load(): Promise<void> {
    const asked = ++loads;
    const sentBefore = sends;
    const result = await call<State>('/api/state');
    if (asked !== loads) return;
    // An answer that may or may not contain a change on its way; its own end asks again.
    if (confirmed && (sends !== sentBefore || pending.length > 0)) return;
    if (result.ok) {
      confirmed = result.data;
      skew = result.data.serverTime - clock();
      loadError = null;
    } else loadError = result.failure;
    emit();
  }

  async function perform(entry: Entry): Promise<Outcome> {
    // The next member on this device must not send it under their own name.
    const body = alive() ? (entry.sentBody ?? entry.body(confirmed)) : null;
    if (!body) {
      failed.add(entry.opId);
      settle(entry);
      return { kind: 'dropped' };
    }
    entry.sentBody = body;
    sends++;
    const result = await call<OpResult>('/api/ops', { opId: entry.opId, ...body });
    if (result.ok) {
      if (confirmed) confirmed = merge(confirmed, body, result.data);
      entry.answered?.(result.data);
      settle(entry);
      return { kind: 'done', result: result.data };
    }
    failed.add(entry.opId);
    settle(entry);
    return {
      kind: 'failed',
      failure: result.failure,
      retry: () => {
        failed.delete(entry.opId);
        return enqueue(entry);
      },
    };
  }

  function settle(entry: Entry) {
    pending = pending.filter((other) => other !== entry);
    emit();
    if (pending.length === 0) void load();
  }

  /** One at a time, in the order of the taps. */
  function enqueue(entry: Entry): Sent {
    pending = [...pending, entry];
    emit();
    const done = queue.then(() => perform(entry));
    queue = done;
    return { opId: entry.opId, done };
  }

  function send(command: Command): Sent {
    const opId = uuid();
    const at = now();
    const wantId = uuid();
    invented.add(wantId);

    /** Applies the rules of core/stock.ts to one item of a state. */
    const apply = (state: State, item: Item, action: Action): State => {
      const { next } = applyAction(item, action, { memberId: state.me.id, now: at, wantId });
      return putItem(state, { ...item, ...next, updatedAt: at });
    };

    switch (command.type) {
      case 'add': {
        const name = displayName(command.name);
        const key = nameKey(name);
        const id = --temporaryId;
        const quantity = cleanText(command.quantity);
        const note = cleanText(command.note);
        const { tracked } = command;
        return enqueue({
          opId,
          show: (state) => {
            const item = state.items.find((other) => nameKey(other.name) === key) ?? {
              ...NEW_ITEM,
              id,
              name,
              updatedAt: at,
              buyCount: 0,
              lastBoughtAt: null,
            };
            return apply(state, item, { type: 'add', quantity, note, tracked });
          },
          body: () => ({ type: 'add', name, quantity, note, tracked }),
        });
      }

      case 'setStock':
      case 'remove':
      case 'untrack': {
        const action: Action =
          command.type === 'setStock'
            ? { type: 'setStock', stock: command.stock }
            : command.type === 'remove'
              ? { type: 'remove' }
              : { type: 'setTracked', tracked: false };
        return enqueue({
          opId,
          show: (state) => {
            const item = findItem(state, command.item);
            return item ? apply(state, item, action) : state;
          },
          body: (state) => {
            const item = state && findItem(state, command.item);
            if (!item) return null;
            if (command.type === 'setStock') return { type: 'setStock', itemId: item.id, stock: command.stock };
            if (command.type === 'remove') return { type: 'remove', itemId: item.id };
            return { type: 'setTracked', itemId: item.id, tracked: false };
          },
        });
      }

      case 'buy': {
        const tapped = command.item;
        const purchase: Purchase = {
          id: --temporaryId,
          itemId: tapped.id,
          itemName: tapped.name,
          buyerId: confirmed!.me.id,
          boughtAt: at,
          quantity: tapped.quantity,
        };
        const bought: BoughtState = {
          stock: tapped.stock,
          wantId: tapped.wantId!,
          quantity: tapped.quantity,
          note: tapped.note,
          addedBy: tapped.addedBy,
        };
        boughtStates.set(purchase.id, bought);
        const sent = enqueue({
          opId,
          buys: purchase.id,
          answered: ({ purchase: real }) => {
            // With already_bought this is the earlier purchase. Another member's is not ours to undo.
            if (real?.buyerId !== purchase.buyerId) return;
            purchaseIds.set(purchase.id, real.id);
            boughtStates.set(real.id, bought);
          },
          show: (state) => {
            const item = findItem(state, tapped);
            if (!item?.wanted) return state;
            const next = apply(state, { ...item, buyCount: item.buyCount + 1, lastBoughtAt: at }, {
              type: 'buy',
              wantId: item.wantId!,
            });
            return { ...next, recentPurchases: [purchase, ...next.recentPurchases] };
          },
          body: (state) => {
            const item = state && findItem(state, tapped);
            // A wantId of the server stays as tapped: a newer request must not be bought by it.
            const tappedId = invented.has(tapped.wantId!) ? item?.wantId : tapped.wantId;
            return item && tappedId ? { type: 'buy', itemId: item.id, wantId: tappedId } : null;
          },
        });
        return { ...sent, purchase };
      }

      case 'undoBuy': {
        const { purchase } = command;
        const realId = () => (purchase.id > 0 ? purchase.id : purchaseIds.get(purchase.id));
        /** The buy is over and left no purchase of this member behind. */
        const nothingToUndo = () => !realId() && !pending.some((entry) => entry.buys === purchase.id);
        return enqueue({
          opId,
          show: (state) => {
            // Until its turn comes and drops it, this must not put the item back on the list.
            if (nothingToUndo()) return state;
            const item = findItem(state, { id: purchase.itemId, name: purchase.itemName });
            const recentPurchases = state.recentPurchases.filter(
              (other) => other.id !== purchase.id && other.id !== realId(),
            );
            if (!item) return { ...state, recentPurchases };
            // Of a purchase made elsewhere only the quantity is known; the rest comes with the answer.
            const bought = boughtStates.get(purchase.id) ?? {
              stock: 'have' as const,
              wantId,
              quantity: purchase.quantity,
              note: '',
              addedBy: state.me.id,
            };
            const next = apply(
              state,
              { ...item, buyCount: Math.max(0, item.buyCount - 1) },
              { type: 'undoBuy', bought },
            );
            return { ...next, recentPurchases };
          },
          body: () => {
            const purchaseId = realId();
            return purchaseId ? { type: 'undoBuy', purchaseId } : null;
          },
        });
      }

      case 'undo': {
        const { targetOpId, before } = command;
        const to = stateOf(before);
        return enqueue({
          opId,
          show: (state) => {
            const item = findItem(state, before);
            return item ? apply(state, item, { type: 'undo', to }) : state;
          },
          body: () => (failed.has(targetOpId) ? null : { type: 'undo', targetOpId }),
        });
      }
    }
  }

  /** The server has removed this member; shown at once, whether or not the next load succeeds. */
  function memberRemoved(id: number) {
    if (!confirmed) return;
    const members = confirmed.members.map((member) => (member.id === id ? { ...member, removed: true } : member));
    confirmed = { ...confirmed, members };
    emit();
  }

  return {
    load,
    send,
    now,
    memberRemoved,
    /** Changes that have no answer yet. */
    unsent: () => pending.length,
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** By id; an item that was shown before the server gave it one, by name. */
function findItem(state: State, item: { id: number; name: string }): Item | undefined {
  if (item.id > 0) return state.items.find((other) => other.id === item.id);
  const key = nameKey(item.name);
  return state.items.find((other) => nameKey(other.name) === key);
}

function putItem(state: State, item: Item): State {
  const known = state.items.some((other) => other.id === item.id);
  const items = known ? state.items.map((other) => (other.id === item.id ? item : other)) : [...state.items, item];
  return { ...state, items };
}

function stateOf(item: Item): ItemState {
  const keys = Object.keys(NEW_ITEM) as (keyof ItemState)[];
  return Object.fromEntries(keys.map((key) => [key, item[key]])) as ItemState;
}

/** What the answer to an action tells, until the next GET /api/state. */
function merge(state: State, body: Body, result: OpResult): State {
  const next = result.item ? putItem(state, result.item) : state;
  const { purchase } = result;
  if (body.type === 'undoBuy') {
    return { ...next, recentPurchases: next.recentPurchases.filter((other) => other.id !== body.purchaseId) };
  }
  if (!purchase) return next;
  const others = next.recentPurchases.filter((other) => other.id !== purchase.id);
  return { ...next, recentPurchases: [purchase, ...others].sort((a, b) => b.boughtAt - a.boughtAt) };
}

export function uuid(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  // Over plain http, other than on localhost, browsers leave randomUUID out.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
