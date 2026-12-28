// What a signed-in device knows about the items: the last answer of the server, and on top of it the
// changes that are still on their way. "add" and "buy" are kept on the device until the server has
// them, so they survive a lost connection and a closed app. Any other change that fails is dropped.
// No DOM here, so node:test can run it.
import type { Item, OpRequest, OpResult, Purchase, State } from '../../core/api.ts';
import { displayName, nameKey } from '../../core/normalize.ts';
import { type Action, applyAction, type BoughtState, type ItemState, NEW_ITEM, type Stock } from '../../core/stock.ts';
import { cleanText } from '../../core/text.ts';
import { call, type Failure } from './api.ts';
import { type Change, diff } from './changes.ts';
import { type Local, memoryLocal, type Queued, QUEUE_MAX, type Rejected } from './local.ts';
import { deviceOffline, isDown } from './net.ts';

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
  /** A queued action that the server will never take. */
  | { kind: 'rejected'; failure: Failure }
  /** It built on an action that did not happen. */
  | { kind: 'dropped' };

export type Sent = {
  opId: string;
  /** With buy: the purchase as shown until the server answers; undoBuy accepts it. */
  purchase?: Purchase;
  /** It waits in the queue for a connection; done comes only when it has been sent. */
  held: boolean;
  done: Promise<Outcome>;
};

/** What happened to an "add" or a "buy", also to one from before the app was closed. */
export type QueueEvent =
  | { kind: 'held'; queued: Queued }
  | { kind: 'done'; queued: Queued; result: OpResult }
  | { kind: 'rejected'; queued: Queued };

export type Snapshot = {
  /** Null until the first answer. */
  state: State | null;
  /** Why the last GET /api/state failed. */
  loadError: Failure | null;
  /** How many answers of the server this run has had. */
  loads: number;
  /** When the shown state was saved; null once the server has answered in this run. */
  savedAt: number | null;
  /** How many "add" and "buy" the server has not confirmed. */
  queued: number;
  /** What the rows mark as not sent yet. */
  waiting: {
    /** nameKey of the items with a waiting "add". */
    items: ReadonlySet<string>;
    /** Those of them that are on the list only by it, so they cannot be bought yet. */
    blocked: ReadonlySet<string>;
    /** Ids of the shown purchases with a waiting "buy". */
    purchases: ReadonlySet<number>;
  };
  rejected: Rejected[];
  /** nameKey of the items, and "purchase:id", that others have just changed. */
  marked: ReadonlySet<string>;
  /** Bought by others: the rows stay for a moment, so that no button moves under a finger. */
  leaving: { item: Item }[];
  /** The last changes of others; seq grows with each. */
  remote: { seq: number; changes: Change[] };
};

/** An action that is not confirmed after this long is marked, also with a connection. */
export const LATE_MS = 3000;
export const MARK_MS = 1500;
export const LEAVING_MS = 2000;
/** A queue that has just failed is not tried again at once because the server answered something else. */
const RETRY_GAP_MS = 5000;

type Body = OpRequest extends infer Op ? (Op extends OpRequest ? Omit<Op, 'opId'> : never) : never;

type Entry = {
  opId: string;
  /** Shows the change on top of a state. */
  show(state: State): State;
  /** Made when its turn comes, from what the server has confirmed by then; null drops the action. */
  body(confirmed: State | null): Body | null;
  /** Kept for a retry, which must send the same thing. */
  sentBody?: Body | undefined;
  /** Takes what a later action needs from the answer; part of the entry, so that a retry does it too. */
  answered?(result: OpResult): void;
  /** With buy: the temporary id of the purchase it shows. */
  buys?: number;
  /** With add and buy: what is kept on the device. */
  queued?: Queued;
  late: boolean;
  timer?: ReturnType<typeof setTimeout>;
  resolve(outcome: Outcome): void;
};

export type Store = ReturnType<typeof createStore>;

type Options = { local?: Local };

/** alive turns false when the member signs out; what still waits in the queue is then never sent. */
export function createStore(clock: () => number = Date.now, alive: () => boolean = () => true, options: Options = {}) {
  const { local = memoryLocal() } = options;
  const saved = local.readState();
  let confirmed: State | null = saved?.state ?? null;
  let savedAt = saved?.savedAt ?? null;
  let loadError: Failure | null = null;
  let pending: Entry[] = [];
  /** Server time minus device time. */
  let skew = 0;
  /** An operation was tried since the last full state. */
  let answeredSince = false;
  let sends = 0;
  let loads = 0;
  let running = false;
  /** The entry that is being sent. */
  let current: Entry | null = null;
  /** The queue waits for a connection. */
  let stalled = false;
  let stalledAt = 0;
  let loading: Promise<void> | null = null;
  let again = false;
  let quiet = false;
  /** While a finger is on the screen no row may move; the answer waits here. */
  let touching = false;
  let deferred: State | null = null;
  let wasDown = false;
  const marked = new Map<string, ReturnType<typeof setTimeout>>();
  let leaving: Snapshot['leaving'] = [];
  let remote: Snapshot['remote'] = { seq: 0, changes: [] };
  const listeners = new Set<() => void>();
  const queueListeners = new Set<(event: QueueEvent) => void>();
  /** wantIds made here to show a change; the server makes its own. */
  const invented = new Set<string>();
  const failed = new Set<string>();
  /** The id of a purchase shown before the server answered, and then its real one. */
  const purchaseIds = new Map<number, number>();
  /** What purchases made on this device remember, to show their undo at once. */
  const boughtStates = new Map<number, BoughtState>();

  const now = () => clock() + skew;
  // Negative, and unlike those of an earlier run that are still in the queue.
  const temporaryId = () => -(1 + Math.floor(Math.random() * 2 ** 40));
  const shownState = (base: State) => pending.reduce((state, entry) => entry.show(state), base);

  let snapshot = makeSnapshot();

  function makeSnapshot(): Snapshot {
    const state = confirmed && shownState(confirmed);
    const items = new Set<string>();
    const blocked = new Set<string>();
    const purchases = new Set<number>();
    let queued = 0;
    for (const { queued: entry, late } of pending) {
      if (!entry) continue;
      queued++;
      if (!late) continue;
      if (entry.type === 'buy') {
        purchases.add(entry.purchaseId);
        continue;
      }
      const key = nameKey(entry.name);
      items.add(key);
      const item = state?.items.find((other) => nameKey(other.name) === key);
      if (!item || item.id < 0 || item.wantId === entry.wantId) blocked.add(key);
    }
    return {
      state,
      loadError,
      loads,
      savedAt: loads === 0 && confirmed ? savedAt : null,
      queued,
      waiting: { items, blocked, purchases },
      rejected: local.readOutbox().rejected,
      marked: new Set(marked.keys()),
      leaving,
      remote,
    };
  }

  function emit() {
    snapshot = makeSnapshot();
    for (const listener of listeners) listener();
  }

  function save() {
    if (alive() && confirmed && savedAt !== null) local.writeState({ savedAt, state: confirmed });
  }

  // ---------- The queue on the device ----------

  function writeQueue(change: (queue: Queued[]) => Queued[]) {
    if (!alive()) return;
    const { queue, rejected } = local.readOutbox();
    local.writeOutbox({ queue: change(queue), rejected });
  }

  /** Another tab of this browser shares the queue: take what it added, forget what it has sent. */
  function sync() {
    if (!alive()) return;
    const { queue } = local.readOutbox();
    const stored = new Map(queue.map((queued) => [queued.opId, queued]));
    pending = pending.filter((entry) => {
      if (!entry.queued || entry === current) return true;
      const kept = stored.get(entry.opId);
      if (kept) Object.assign(entry.queued, kept);
      else {
        clearTimeout(entry.timer);
        entry.resolve({ kind: 'dropped' });
      }
      return Boolean(kept);
    });
    const known = new Set(pending.map((entry) => entry.opId));
    for (const queued of queue) {
      if (!known.has(queued.opId)) pending.push(queuedEntry(queued, true).entry);
    }
    emit();
  }

  function queuedEntry(queued: Queued, late: boolean) {
    const made = queued.type === 'add' ? addEntry(queued) : buyEntry(queued);
    const prepared = newEntry({ ...made, opId: queued.opId, queued });
    prepared.entry.late = late;
    return prepared;
  }

  function addEntry(queued: Queued & { type: 'add' }) {
    const { name, quantity, note, tracked, wantId, at } = queued;
    const key = nameKey(name);
    invented.add(wantId);
    return {
      show: (state: State) => {
        const item = state.items.find((other) => nameKey(other.name) === key) ?? {
          ...NEW_ITEM,
          id: queued.id,
          name,
          updatedAt: at,
          buyCount: 0,
          lastBoughtAt: null,
        };
        return apply(state, item, { type: 'add', quantity, note, tracked }, at, wantId);
      },
      body: (): Body => ({ type: 'add', name, quantity, note, tracked }),
      // A "buy" that waits behind gets the item and request of the server, also after a restart.
      answered: ({ item }: OpResult) => {
        if (!item?.wantId) return;
        const real = (other: Queued) => {
          if (other.type !== 'buy' || other.wantId !== wantId) return other;
          return Object.assign(other, { itemId: item.id, wantId: item.wantId, invented: false });
        };
        writeQueue((queue) => queue.map(real));
        for (const entry of pending) if (entry.queued) real(entry.queued);
      },
    };
  }

  function buyEntry(queued: Queued & { type: 'buy' }) {
    const target = () => ({ id: queued.itemId, name: queued.itemName });
    if (queued.invented) invented.add(queued.wantId);
    boughtStates.set(queued.purchaseId, queued.bought);
    return {
      buys: queued.purchaseId,
      answered: ({ purchase: real }: OpResult) => {
        // With already_bought this is the earlier purchase. Another member's is not ours to undo.
        if (real?.buyerId !== queued.buyerId) return;
        purchaseIds.set(queued.purchaseId, real.id);
        boughtStates.set(real.id, queued.bought);
      },
      show: (state: State) => {
        const item = findItem(state, target());
        // A newer request of the same item is not the one that was bought.
        if (!item?.wanted || (!queued.invented && item.wantId !== queued.wantId)) return state;
        const counted = { ...item, buyCount: item.buyCount + 1, lastBoughtAt: queued.at };
        const next = apply(state, counted, { type: 'buy', wantId: item.wantId! }, queued.at, queued.wantId);
        const purchase: Purchase = {
          id: queued.purchaseId,
          itemId: item.id,
          itemName: queued.itemName,
          buyerId: queued.buyerId,
          boughtAt: queued.at,
          quantity: queued.quantity,
        };
        return { ...next, recentPurchases: [purchase, ...next.recentPurchases] };
      },
      body: (state: State | null): Body | null => {
        // A wantId of the server stays as tapped: a newer request must not be bought by it.
        if (!queued.invented && queued.itemId > 0) return { type: 'buy', itemId: queued.itemId, wantId: queued.wantId };
        const item = state && findItem(state, target());
        return item?.wantId && item.id > 0 ? { type: 'buy', itemId: item.id, wantId: item.wantId } : null;
      },
    };
  }

  /** Applies the rules of core/stock.ts to one item of a state. */
  function apply(state: State, item: Item, action: Action, at: number, wantId: string): State {
    const { next } = applyAction(item, action, { memberId: state.me.id, now: at, wantId });
    return putItem(state, { ...item, ...next, updatedAt: at });
  }

  // ---------- Loading ----------

  /** Requests that are asked for together become one; one asked for during another follows it. */
  function load(): Promise<void> {
    if (loading) {
      again = true;
      return loading;
    }
    loading = (async () => {
      do {
        again = false;
        await fetchState();
      } while (again && !loadError);
      loading = null;
    })();
    return loading;
  }

  async function fetchState() {
    if (quiet || !alive()) return;
    const sentBefore = sends;
    // Only an answer of this run may be confirmed by the server: it was read with this session.
    // After an operation the whole state is read: a refused one leaves the rev as it was, although
    // what is listed may have changed with time, such as a purchase that can no longer be undone.
    const etag = confirmed && loads > 0 && !answeredSince ? `"${confirmed.rev}"` : undefined;
    const result = await call<State | null>('/api/state', undefined, undefined, etag);
    if (!alive()) return;
    // An answer that may or may not contain a change on its way; its own end asks again.
    if (confirmed && (sends !== sentBefore || current)) return;
    if (!result.ok) {
      loadError = result.failure;
      wasDown = true;
      return emit();
    }
    loadError = null;
    if (result.data) take(result.data);
    else {
      loads++;
      savedAt = now();
      save();
      emit();
    }
  }

  /** Shows a fresh state of the server, and notes what others have changed. */
  function take(state: State) {
    if (touching) {
      deferred = state;
      return;
    }
    const before = snapshot.state;
    // The first answer of a run is not news, unless the app has been without a connection.
    const news = before !== null && (loads > 0 || wasDown);
    confirmed = state;
    answeredSince = false;
    skew = state.serverTime - clock();
    savedAt = state.serverTime;
    loads++;
    wasDown = false;
    if (news) note(diff(before, shownState(state)));
    save();
    emit();
  }

  function note(changes: Change[]) {
    if (!changes.length) return;
    remote = { seq: remote.seq + 1, changes };
    for (const change of changes) {
      if (change.kind === 'bought') {
        const gone = { item: change.item };
        mark(`purchase:${change.purchaseId}`);
        leaving = [...leaving.filter((other) => nameKey(other.item.name) !== change.key), gone];
        setTimeout(() => {
          if (!leaving.includes(gone)) return;
          leaving = leaving.filter((other) => other !== gone);
          emit();
        }, LEAVING_MS);
      } else {
        leaving = leaving.filter((other) => nameKey(other.item.name) !== change.key);
        if (change.kind !== 'removed') mark(change.key);
      }
    }
  }

  function mark(key: string) {
    clearTimeout(marked.get(key));
    marked.set(
      key,
      setTimeout(() => {
        marked.delete(key);
        emit();
      }, MARK_MS),
    );
  }

  function touch(down: boolean) {
    touching = down;
    const state = deferred;
    if (down || !state) return;
    deferred = null;
    // Something confirmed in the meantime is newer than what was kept.
    if (current || (confirmed && state.rev < confirmed.rev)) void load();
    else take(state);
  }

  // ---------- Sending ----------

  function stall() {
    stalled = true;
    stalledAt = clock();
    const newly: Queued[] = [];
    for (const entry of pending) {
      if (!entry.queued || entry.late) continue;
      clearTimeout(entry.timer);
      entry.late = true;
      newly.push(entry.queued);
    }
    emit();
    for (const queued of newly) tellQueue({ kind: 'held', queued });
  }

  function tellQueue(event: QueueEvent) {
    for (const listener of queueListeners) listener(event);
  }

  function finish(entry: Entry, outcome: Outcome) {
    clearTimeout(entry.timer);
    pending = pending.filter((other) => other !== entry);
    if (entry.queued) writeQueue((queue) => queue.filter((queued) => queued.opId !== entry.opId));
    emit();
    entry.resolve(outcome);
    if (pending.length === 0) void load();
  }

  async function perform(entry: Entry): Promise<void> {
    // The next member on this device must not send it under their own name.
    const body = alive() ? (entry.sentBody ?? entry.body(confirmed)) : null;
    if (!body) {
      failed.add(entry.opId);
      return finish(entry, { kind: 'dropped' });
    }
    entry.sentBody = body;
    sends++;
    current = entry;
    const result = await call<OpResult>('/api/ops', { opId: entry.opId, ...body });
    current = null;
    answeredSince = true;
    const { queued } = entry;

    if (result.ok) {
      if (confirmed) confirmed = merge(confirmed, body, result.data);
      save();
      entry.answered?.(result.data);
      finish(entry, { kind: 'done', result: result.data });
      if (queued) tellQueue({ kind: 'done', queued, result: result.data });
      return;
    }

    const { status, error } = result.failure;
    if (queued) {
      // The access has ended: nothing of this member is ever sent again.
      if (status === 401) return discard();
      // Refused for good. Anything else may work later, with the same opId.
      if (status >= 400 && status < 500 && status !== 429) {
        failed.add(entry.opId);
        if (alive()) {
          const outbox = local.readOutbox();
          const name = queued.type === 'add' ? queued.name : queued.itemName;
          local.writeOutbox({
            queue: outbox.queue,
            rejected: [
              ...outbox.rejected.filter((other) => other.opId !== entry.opId),
              { opId: entry.opId, type: queued.type, name, error },
            ],
          });
        }
        finish(entry, { kind: 'rejected', failure: result.failure });
        return tellQueue({ kind: 'rejected', queued });
      }
      return stall();
    }

    failed.add(entry.opId);
    finish(entry, {
      kind: 'failed',
      failure: result.failure,
      retry: () => {
        failed.delete(entry.opId);
        const { entry: copy, done } = newEntry(entry);
        append(copy);
        return { opId: copy.opId, held: false, done };
      },
    });
  }

  function discard() {
    const dropped = pending;
    pending = [];
    for (const entry of dropped) {
      clearTimeout(entry.timer);
      entry.resolve({ kind: 'dropped' });
    }
    if (alive()) local.writeOutbox({ queue: [], rejected: [] });
    emit();
  }

  /** One at a time, in the order of the taps. A queue that waits lets the other changes pass. */
  async function pump() {
    if (running) return;
    running = true;
    while (alive()) {
      const entry = stalled ? pending.find((other) => !other.queued) : pending[0];
      if (!entry) break;
      if (entry.queued && deviceOffline()) stall();
      else await perform(entry);
    }
    running = false;
    // Signed out in the meantime: what still waits is never sent.
    if (!alive()) discard();
  }

  function newEntry(parts: Omit<Entry, 'late' | 'resolve' | 'timer'>) {
    let resolve!: Entry['resolve'];
    const done = new Promise<Outcome>((settle) => (resolve = settle));
    const entry: Entry = { ...parts, late: false, resolve };
    return { entry, done };
  }

  function append(entry: Entry) {
    pending = [...pending, entry];
    // Behind a queue that waits, or without a connection, it waits too.
    if (entry.queued && (stalled || isDown())) {
      if (!stalled) stalledAt = clock();
      stalled = true;
      entry.late = true;
    } else if (entry.queued) {
      entry.timer = setTimeout(() => {
        entry.late = true;
        emit();
      }, LATE_MS);
    }
    emit();
    // Later, so that the caller has its answer before anything happens to the entry.
    queueMicrotask(() => void pump());
  }

  function add(parts: Omit<Entry, 'late' | 'resolve' | 'timer'>): Sent {
    if (parts.queued) writeQueue((queue) => [...queue, parts.queued!]);
    const { entry, done } = newEntry(parts);
    append(entry);
    return { opId: entry.opId, held: entry.late, done };
  }

  function send(command: Command): Sent {
    const opId = uuid();
    const at = now();
    const wantId = uuid();
    invented.add(wantId);
    const show = (state: State, item: Item, action: Action) => apply(state, item, action, at, wantId);

    switch (command.type) {
      case 'add': {
        const queued: Queued = {
          opId,
          at,
          type: 'add',
          id: temporaryId(),
          wantId,
          name: displayName(command.name),
          quantity: cleanText(command.quantity),
          note: cleanText(command.note),
          tracked: command.tracked,
        };
        return add({ ...addEntry(queued), opId, queued });
      }

      case 'buy': {
        const tapped = command.item;
        const queued: Queued = {
          opId,
          at,
          type: 'buy',
          purchaseId: temporaryId(),
          itemId: tapped.id,
          itemName: tapped.name,
          wantId: tapped.wantId!,
          invented: invented.has(tapped.wantId!),
          quantity: tapped.quantity,
          buyerId: confirmed!.me.id,
          bought: {
            stock: tapped.stock,
            wantId: tapped.wantId!,
            quantity: tapped.quantity,
            note: tapped.note,
            addedBy: tapped.addedBy,
          },
        };
        const sent = add({ ...buyEntry(queued), opId, queued });
        const purchase: Purchase = {
          id: queued.purchaseId,
          itemId: tapped.id,
          itemName: tapped.name,
          buyerId: queued.buyerId,
          boughtAt: at,
          quantity: tapped.quantity,
        };
        return { ...sent, purchase };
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
        return add({
          opId,
          show: (state) => {
            const item = findItem(state, command.item);
            return item ? show(state, item, action) : state;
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

      case 'undoBuy': {
        const { purchase } = command;
        const realId = () => (purchase.id > 0 ? purchase.id : purchaseIds.get(purchase.id));
        /** The buy is over and left no purchase of this member behind. */
        const nothingToUndo = () => !realId() && !pending.some((entry) => entry.buys === purchase.id);
        return add({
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
            const next = show(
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
        return add({
          opId,
          show: (state) => {
            const item = findItem(state, before);
            return item ? show(state, item, { type: 'undo', to }) : state;
          },
          body: () => (failed.has(targetOpId) ? null : { type: 'undo', targetOpId }),
        });
      }
    }
  }

  /** Try the queue again. */
  function flush() {
    sync();
    stalled = false;
    void pump();
  }

  /** The server answers again. */
  function reconnected() {
    const wait = stalledAt + RETRY_GAP_MS - clock();
    if (wait <= 0 || !stalled) flush();
    else setTimeout(flush, wait);
  }

  /** The server has removed this member; shown at once, whether or not the next load succeeds. */
  function memberRemoved(id: number) {
    if (!confirmed) return;
    const members = confirmed.members.map((member) => (member.id === id ? { ...member, removed: true } : member));
    confirmed = { ...confirmed, members };
    save();
    emit();
  }

  function dismissRejected() {
    local.writeOutbox({ queue: local.readOutbox().queue, rejected: [] });
    emit();
  }

  // What was left unsent before the app was closed.
  sync();

  return {
    load,
    send,
    flush,
    /** Another tab has changed the queue. */
    sync,
    reconnected,
    touch,
    now,
    memberRemoved,
    dismissRejected,
    /** While signing out, nothing is asked: the answer would read as a lost access. */
    setQuiet: (on: boolean) => void (quiet = on),
    /** Changes that have no answer yet. */
    unsent: () => pending.length,
    queueFull: () => pending.filter((entry) => entry.queued).length >= QUEUE_MAX,
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    onQueue(listener: (event: QueueEvent) => void) {
      queueListeners.add(listener);
      return () => void queueListeners.delete(listener);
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
