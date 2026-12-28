import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import type { Item, OpResult, State } from '../../core/api.ts';
import { NEW_ITEM } from '../../core/stock.ts';
import { createStore, type Outcome, uuid } from '../../web/src/store.ts';

const milk: Item = {
  ...NEW_ITEM,
  id: 1,
  name: 'شیر',
  tracked: true,
  wanted: true,
  stock: 'out',
  wantId: '11111111-1111-4111-8111-111111111111',
  addedBy: 1,
  addedAt: 1,
  updatedAt: 1,
  buyCount: 0,
  lastBoughtAt: null,
};

const state = (items: Item[] = []): State => ({
  rev: 1,
  serverTime: 1000,
  home: { name: 'خانه', timezone: 'Asia/Tehran' },
  me: { id: 1, name: 'مریم', role: 'admin' },
  members: [],
  items,
  recentPurchases: [],
});

type Sent = { opId: string; type: string; [key: string]: unknown };

/** A server whose answers to operations the test gives one by one. */
function fakeServer(t: TestContext, initial: State) {
  let current = initial;
  const sent: Sent[] = [];
  const waiting: ((response: Response | Error) => void)[] = [];
  t.mock.method(globalThis, 'fetch', (path: string, init: RequestInit) => {
    if (path === '/api/state') return Promise.resolve(Response.json(current));
    sent.push(JSON.parse(init.body as string));
    return new Promise<Response>((resolve, reject) =>
      waiting.push((answer) => (answer instanceof Error ? reject(answer) : resolve(answer))),
    );
  });
  const next = async (answer: Response | Error) => {
    while (!waiting.length) await new Promise((resolve) => setImmediate(resolve));
    waiting.shift()!(answer);
  };
  return {
    sent,
    set: (changed: State) => (current = changed),
    answer: (result: OpResult) => next(Response.json(result)),
    fail: () => next(new TypeError('offline')),
  };
}

test('a change shows at once, goes away when it fails, and is retried with the same opId', async (t) => {
  const server = fakeServer(t, state([milk]));
  const store = createStore(() => 1000);
  await store.load();
  const shown = () => store.getSnapshot().state!;

  const first = store.send({ type: 'buy', item: milk });
  assert.equal(shown().items[0]!.wanted, false);
  assert.equal(shown().recentPurchases.length, 1);

  await server.fail();
  const outcome = (await first.done) as Extract<Outcome, { kind: 'failed' }>;
  assert.equal(outcome.kind, 'failed');
  assert.equal(shown().items[0]!.wanted, true);
  assert.equal(shown().recentPurchases.length, 0);

  const again = outcome.retry();
  assert.equal(shown().items[0]!.wanted, false);
  await server.answer({ status: 'bought' });
  await again.done;
  assert.equal(server.sent.length, 2);
  assert.deepEqual(server.sent[1], server.sent[0]);
});

test('actions go one at a time, and a later one uses what the server made of the earlier', async (t) => {
  const server = fakeServer(t, state());
  const store = createStore(() => 1000);
  await store.load();

  store.send({ type: 'add', name: ' شير ', quantity: '', note: '', tracked: true });
  const temporary = store.getSnapshot().state!.items[0]!;
  assert.equal(temporary.name, 'شیر');
  assert.equal(temporary.stock, 'out');
  // Bought before the server has answered the add.
  const bought = store.send({ type: 'buy', item: temporary });
  const undone = store.send({ type: 'undoBuy', purchase: bought.purchase! });
  assert.equal(store.getSnapshot().state!.items[0]!.wanted, true);

  const real = { ...milk, id: 7, wantId: '22222222-2222-4222-8222-222222222222' };
  server.set(state([real]));
  await server.answer({ status: 'added', item: real });
  const purchase = { id: 4, itemId: 7, itemName: 'شیر', buyerId: 1, boughtAt: 1000, quantity: '' };
  await server.answer({ status: 'bought', item: { ...real, wanted: false, wantId: null, stock: 'have' }, purchase });
  await server.answer({ status: 'undone', item: real });
  await undone.done;

  assert.equal(server.sent[1]!.itemId, 7);
  assert.equal(server.sent[1]!.wantId, real.wantId);
  assert.equal(server.sent[2]!.purchaseId, 4);
});

test('what builds on a failed action is not sent', async (t) => {
  const server = fakeServer(t, state([milk]));
  const store = createStore(() => 1000);
  await store.load();
  const removed = store.send({ type: 'remove', item: milk });
  const undo = store.send({ type: 'undo', targetOpId: removed.opId, before: milk });
  await server.fail();
  assert.equal((await undo.done).kind, 'dropped');
  assert.equal(server.sent.length, 1);
  assert.equal(store.getSnapshot().state!.items[0]!.wanted, true);
});

test('a wantId from the server is sent as it was tapped', async (t) => {
  const server = fakeServer(t, state([milk]));
  const store = createStore(() => 1000);
  await store.load();
  // Another member bought it and asked for it again since the tap.
  server.set(state([{ ...milk, wantId: '33333333-3333-4333-8333-333333333333' }]));
  await store.load();
  store.send({ type: 'buy', item: milk });
  await server.answer({ status: 'not_wanted' });
  assert.equal(server.sent[0]!.wantId, milk.wantId);
});

test('uuid works where the browser leaves randomUUID out', (t) => {
  // The method lives on the prototype; an own property hides it until it is deleted.
  Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true });
  t.after(() => delete (crypto as { randomUUID?: unknown }).randomUUID);
  assert.match(uuid(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

/** Lets everything that is already on its way happen. */
const ticks = async () => {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
};

test('the undo of a buy that another member was first with does not undo their purchase', async (t) => {
  const server = fakeServer(t, state([milk]));
  const store = createStore(() => 1000);
  await store.load();
  const bought = store.send({ type: 'buy', item: milk });
  // Undone before the answer is here, with another action waiting in between.
  store.send({ type: 'add', name: 'نان', quantity: '', note: '', tracked: true });
  const undone = store.send({ type: 'undoBuy', purchase: bought.purchase! });
  const theirs = { id: 1, itemId: 1, itemName: 'شیر', buyerId: 2, boughtAt: 900, quantity: '' };
  const gone = { ...milk, wanted: false, wantId: null, stock: 'have' as const };
  await server.answer({ status: 'already_bought', by: 'علی', item: gone, purchase: theirs });
  await ticks();
  const shownMilk = () => store.getSnapshot().state!.items.find((item) => item.name === 'شیر')!;
  assert.equal(shownMilk().wanted, false, 'the waiting undo shows nothing');
  await server.answer({ status: 'added' });
  await ticks();
  assert.deepEqual(server.sent.map((body) => body.type), ['buy', 'add'], 'no undoBuy for the purchase of another member');
  assert.equal((await undone.done).kind, 'dropped');
});

test('a buy of the same member from another device can be undone', async (t) => {
  const server = fakeServer(t, state([milk]));
  const store = createStore(() => 1000);
  await store.load();
  const bought = store.send({ type: 'buy', item: milk });
  store.send({ type: 'undoBuy', purchase: bought.purchase! });
  const own = { id: 9, itemId: 1, itemName: 'شیر', buyerId: 1, boughtAt: 900, quantity: '' };
  await server.answer({ status: 'already_bought', by: 'مریم', purchase: own });
  await ticks();
  assert.equal(server.sent[1]?.purchaseId, 9);
});

test('a retried buy can be undone while it is on its way', async (t) => {
  const server = fakeServer(t, state([milk]));
  const store = createStore(() => 1000);
  await store.load();
  const first = store.send({ type: 'buy', item: milk });
  await server.fail();
  const outcome = (await first.done) as Extract<Outcome, { kind: 'failed' }>;
  const again = outcome.retry();
  const shown = store.getSnapshot().state!.recentPurchases[0]!;
  const undone = store.send({ type: 'undoBuy', purchase: shown });
  const purchase = { id: 55, itemId: 1, itemName: 'شیر', buyerId: 1, boughtAt: 1000, quantity: '' };
  await server.answer({ status: 'bought', purchase });
  await again.done;
  await ticks();
  assert.equal(server.sent.length, 3, 'the undo is sent');
  assert.equal(server.sent[2]!.purchaseId, 55);
  await server.answer({ status: 'undone' });
  assert.equal((await undone.done).kind, 'done');
});

test('after signing out, what still waits in the queue is never sent', async (t) => {
  const server = fakeServer(t, state([milk]));
  let signedIn = true;
  const store = createStore(() => 1000, () => signedIn);
  await store.load();

  const first = store.send({ type: 'buy', item: milk });
  const second = store.send({ type: 'add', name: 'نان', quantity: '', note: '', tracked: true });
  assert.equal(store.unsent(), 2);
  // The first is on its way when the member leaves.
  while (!server.sent.length) await new Promise((resolve) => setImmediate(resolve));
  signedIn = false;
  await server.answer({ status: 'bought' });
  await first.done;
  assert.equal((await second.done).kind, 'dropped');
  assert.equal(server.sent.length, 1);
  assert.equal(store.unsent(), 0);
});

test('a removed member leaves the list without another load', async (t) => {
  const member = { id: 2, name: 'علی', role: 'member' as const, removed: false };
  fakeServer(t, { ...state(), members: [member] });
  const store = createStore(() => 1000);
  await store.load();
  store.memberRemoved(2);
  assert.deepEqual(store.getSnapshot().state!.members, [{ ...member, removed: true }]);
});
