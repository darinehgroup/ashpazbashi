import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Op } from '../../core/shapes.ts';
import { DAY, MINUTE } from '../../core/time.ts';
import { START, startKitchen } from '../helpers/kitchen.ts';

const ARABIC_MILK = '\u0634\u064a\u0631';

type Home = ReturnType<typeof startKitchen>;

/** The kitchen refuses it and stays as it was. */
function refused(home: Home, op: Op, code: string) {
  const before = home.getTables();
  assert.throws(() => home.perform(op), { code });
  assert.equal(home.getTables(), before);
}

test('three ways to write milk make one item with the first name', () => {
  const home = startKitchen();
  const first = home.add(ARABIC_MILK);
  assert.equal(first.status, 'added');
  for (const name of ['شیر', '  شیر ']) {
    const again = home.add(name);
    assert.equal(again.status, 'already_wanted');
    assert.deepEqual(again.item, first.item);
  }
  const { items } = home.getState();
  assert.deepEqual(items, [
    {
      id: first.item.id,
      name: 'شیر',
      stock: 'out',
      tracked: true,
      wanted: true,
      wantId: first.item.wantId,
      quantity: '',
      note: '',
      addedAt: START,
      updatedAt: START,
      buyCount: 0,
      lastBoughtAt: null,
      lots: [],
    },
  ]);
  assert.equal(home.history().length, 1);
});

test('adding again changes quantity, note and tracking of the same request', () => {
  const home = startKitchen();
  const first = home.add('هدیه', { quantity: '۱', note: 'آبی', tracked: false });
  assert.equal(first.item.stock, 'have');
  const second = home.add('هدیه', { quantity: ' ۲ ', note: '\u200c', tracked: false });
  assert.deepEqual([second.status, second.item.quantity, second.item.note], ['already_wanted', '۲', 'آبی']);
  assert.equal(second.item.wantId, first.item.wantId);
  assert.equal(home.history().length, 1);

  const tracked = home.add('هدیه');
  assert.deepEqual([tracked.status, tracked.item.tracked, tracked.item.stock], ['already_wanted', true, 'out']);
  assert.equal(home.history()[0]!.type, 'item_tracked');
  assert.equal(home.add('هدیه', { tracked: false }).item.tracked, true);
});

test('an item gets a new wantId and time each time it comes on the list', () => {
  const home = startKitchen();
  const first = home.add('شیر', { quantity: '۲', note: 'کم‌چرب' });
  const removed = home.perform({ type: 'remove', itemId: first.item.id });
  assert.deepEqual([removed.status, removed.item.wanted, removed.item.wantId], ['changed', false, null]);
  assert.deepEqual([removed.item.stock, removed.item.quantity, removed.item.note], ['have', '', '']);
  assert.equal(home.perform({ type: 'remove', itemId: first.item.id }).status, 'unchanged');

  home.clock.time += MINUTE;
  const second = home.add('شیر');
  assert.equal(second.status, 'added');
  assert.notEqual(second.item.wantId, first.item.wantId);
  assert.deepEqual([second.item.addedAt, second.item.stock, second.item.quantity], [START + MINUTE, 'have', '']);
});

test('have after low takes the item off the list without a purchase', () => {
  const home = startKitchen();
  const { item } = home.add('شیر');
  home.buy(item);
  const low = home.perform({ type: 'setStock', itemId: item.id, stock: 'low' });
  assert.deepEqual([low.item.stock, low.item.wanted], ['low', true]);
  assert.notEqual(low.item.wantId, item.wantId);
  assert.equal(home.perform({ type: 'setStock', itemId: item.id, stock: 'low' }).status, 'unchanged');

  const have = home.perform({ type: 'setStock', itemId: item.id, stock: 'have' });
  assert.deepEqual([have.item.stock, have.item.wanted, have.item.buyCount], ['have', false, 1]);
  assert.deepEqual(
    home.history().slice(0, 2).map(({ type, itemName, detail }) => ({ type, itemName, detail })),
    [
      { wantedBefore: true, wantedAfter: false, stockBefore: 'low', stockAfter: 'have' },
      { wantedBefore: false, wantedAfter: true, stockBefore: 'have', stockAfter: 'low' },
    ].map((detail) => ({ type: 'stock_changed', itemName: 'شیر', detail })),
  );
});

test('only a tracked item has a stock; tracking on and off keeps the rules', () => {
  const home = startKitchen();
  const { item } = home.add('هدیه', { tracked: false });
  refused(home, { type: 'setStock', itemId: item.id, stock: 'low' }, 'not_tracked');
  home.perform({ type: 'remove', itemId: item.id });
  assert.deepEqual(home.getState().items, []);

  const on = home.perform({ type: 'setTracked', itemId: item.id, tracked: true });
  assert.deepEqual([on.item.tracked, on.item.stock, on.item.wanted], [true, 'have', false]);
  home.perform({ type: 'setStock', itemId: item.id, stock: 'out' });
  const off = home.perform({ type: 'setTracked', itemId: item.id, tracked: false });
  assert.deepEqual([off.item.tracked, off.item.stock, off.item.wanted], [false, 'have', false]);
  assert.deepEqual(home.getState().items, []);
});

test('buying records the purchase and leaves the item at have', () => {
  const home = startKitchen();
  const { item } = home.add('ماست', { quantity: '۲ سطل', note: 'کم‌چرب' });
  home.clock.time += MINUTE;
  const { status, item: after, purchase } = home.buy(item);
  assert.equal(status, 'bought');
  assert.deepEqual([after.stock, after.wanted, after.quantity, after.note], ['have', false, '', '']);
  assert.deepEqual([after.buyCount, after.lastBoughtAt], [1, START + MINUTE]);
  assert.deepEqual(purchase, { id: purchase!.id, itemId: item.id, itemName: 'ماست', boughtAt: START + MINUTE, quantity: '۲ سطل' });
  assert.deepEqual(home.getState().recentPurchases, [purchase]);
  // Nothing is on the list any more that could be bought.
  const again = home.buy(item);
  assert.deepEqual([again.status, again.purchase], ['not_wanted', undefined]);
  assert.equal(home.getState().recentPurchases.length, 1);
});

test('a purchase can be undone for 24 hours, once', () => {
  const home = startKitchen();
  const { item } = home.add('شیر', { quantity: '۲', note: 'کم‌چرب' });
  const { purchase } = home.buy(item);
  const undoBuy = { type: 'undoBuy', purchaseId: purchase!.id } as const;

  home.clock.time += DAY;
  assert.equal(home.getState().recentPurchases.length, 1);
  home.clock.time += MINUTE;
  assert.equal(home.getState().recentPurchases.length, 0);
  refused(home, undoBuy, 'too_late');
  home.clock.time -= MINUTE;

  const undone = home.perform(undoBuy);
  assert.equal(undone.status, 'undone');
  assert.deepEqual(undone.item, { ...item, updatedAt: START + DAY });
  assert.deepEqual(home.getState().recentPurchases, []);
  refused(home, undoBuy, 'already_undone');
  // The request is open again and can be bought again.
  assert.equal(home.buy(item).status, 'bought');
});

test('undoing a purchase leaves an item that is on the list again as it is', () => {
  const home = startKitchen();
  const { item } = home.add('شیر', { quantity: '۲' });
  const { purchase } = home.buy(item);
  const { item: newer } = home.perform({ type: 'setStock', itemId: item.id, stock: 'low' });
  assert.equal(newer.lots.length, 1);
  const undone = home.perform({ type: 'undoBuy', purchaseId: purchase!.id });
  // What the purchase had brought home goes too.
  assert.deepEqual(undone.item, { ...newer, buyCount: 0, lastBoughtAt: null, lots: [] });
  const [event] = home.history();
  assert.deepEqual([event!.type, event!.voided], ['purchase_undone', false]);
  assert.deepEqual(event!.detail, { wantedBefore: true, wantedAfter: true, stockBefore: 'low', stockAfter: 'low', quantity: '۲' });
});

test('undoing a purchase after the tracking ended does not bring a stock back', () => {
  const home = startKitchen();
  const { item } = home.add('شیر');
  const { purchase } = home.buy(item);
  home.perform({ type: 'setTracked', itemId: item.id, tracked: false });
  const { item: after } = home.perform({ type: 'undoBuy', purchaseId: purchase!.id });
  assert.deepEqual([after.tracked, after.stock, after.wantId], [false, 'have', item.wantId]);
});

test('undo puts the item back, once, as long as nothing else has changed it', () => {
  const home = startKitchen();
  const { item, opId: added } = home.add('شیر', { quantity: '۲', note: 'کم‌چرب' });
  const changes: Op[] = [
    { type: 'setStock', itemId: item.id, stock: 'low' },
    { type: 'setStock', itemId: item.id, stock: 'have' },
    { type: 'remove', itemId: item.id },
    { type: 'setTracked', itemId: item.id, tracked: false },
    { type: 'add', name: 'شیر', quantity: '۵' },
  ];
  for (const change of changes) {
    const { opId } = home.perform(change);
    home.clock.time += MINUTE;
    const undone = home.perform({ type: 'undo', opId });
    assert.equal(undone.status, 'undone');
    assert.deepEqual(undone.item, { ...item, updatedAt: home.clock.time });
    refused(home, { type: 'undo', opId }, 'cannot_undo');
    refused(home, { type: 'undo', opId: undone.opId }, 'cannot_undo');
  }
  refused(home, { type: 'undo', opId: added }, 'cannot_undo');
  refused(home, { type: 'undo', opId: 999 }, 'cannot_undo');
  // Another item is none of its business; a purchase has its own way back.
  const { opId } = home.perform({ type: 'remove', itemId: item.id });
  const bread = home.add('نان');
  refused(home, { type: 'undo', opId: home.buy(bread.item).opId }, 'cannot_undo');
  assert.equal(home.perform({ type: 'undo', opId }).item.wanted, true);
});

test('undoing the creation of an item hides it, and it can come back', () => {
  const home = startKitchen();
  const { item, opId } = home.add('شیر');
  const undone = home.perform({ type: 'undo', opId });
  assert.deepEqual([undone.item.tracked, undone.item.wanted, undone.item.stock], [false, false, 'have']);
  assert.deepEqual(home.getState().items, []);
  assert.deepEqual(home.history().map(({ type }) => type), ['undone', 'item_added']);
  const again = home.add('شیر');
  assert.deepEqual([again.status, again.item.id, again.item.stock], ['added', item.id, 'out']);
});

test('the history shows every purchase with its time, and which one was undone', () => {
  const home = startKitchen();
  const purchases = [1, 2, 3].map(() => {
    home.clock.time += MINUTE;
    return home.buy(home.add('شیر').item).purchase!;
  });
  home.clock.time += MINUTE;
  home.perform({ type: 'undoBuy', purchaseId: purchases[2]!.id });
  assert.deepEqual(
    home.history(true).map(({ type, itemName, at, voided }) => [type, itemName, at, voided]),
    [
      ['item_bought', 'شیر', START + 3 * MINUTE, true],
      ['item_bought', 'شیر', START + 2 * MINUTE, false],
      ['item_bought', 'شیر', START + MINUTE, false],
    ],
  );
  const all = home.history();
  assert.deepEqual([all.length, all[0]!.type], [7, 'purchase_undone']);
  const [item] = home.getState().items;
  assert.deepEqual([item!.buyCount, item!.lastBoughtAt], [2, START + 2 * MINUTE]);
  assert.deepEqual(home.getHistory({ limit: 2, onlyPurchases: false }), all.slice(0, 2));
});

test('there are at most 30 recent purchases, the newest first', () => {
  const home = startKitchen();
  for (let i = 0; i < 31; i++) {
    home.clock.time += 1;
    home.buy(home.add(`قلم ${i}`, { tracked: false }).item);
  }
  const { items, recentPurchases } = home.getState();
  assert.deepEqual([items.length, recentPurchases.length, recentPurchases[0]!.itemName], [31, 30, 'قلم 30']);
});

test('lengths are checked after cleaning', () => {
  const home = startKitchen();
  const longest = { name: 'ن'.repeat(60), quantity: '۱'.repeat(30), note: 'ی'.repeat(200) };
  const { item } = home.add(`  ${longest.name} `, { quantity: ` ${longest.quantity}`, note: `${longest.note}\n` });
  assert.deepEqual([item.name, item.quantity, item.note], Object.values(longest));

  const add = { type: 'add', name: 'شیر' } as const;
  for (const name of ['ن'.repeat(61), '', '  ', '\u200c', '\u0640\u0621']) refused(home, { ...add, name }, 'invalid_name');
  refused(home, { ...add, quantity: '۱'.repeat(31) }, 'invalid_quantity');
  refused(home, { ...add, note: 'ی'.repeat(201) }, 'invalid_note');
  refused(home, { type: 'remove', itemId: 999 }, 'item_not_found');
  refused(home, { type: 'undoBuy', purchaseId: 999 }, 'purchase_not_found');
  assert.equal(home.getTables().items.length, 1);
});

test('what is read stays the same object until something changes', () => {
  const home = startKitchen();
  home.add('شیر');
  const state = home.getState();
  assert.equal(home.getState(), state);
  assert.equal(home.getRecipes(), home.getRecipes());
  let told = 0;
  const stop = home.subscribe(() => told++);
  home.add('نان');
  assert.notEqual(home.getState(), state);
  stop();
  home.add('پنیر');
  assert.equal(told, 1);
});

test('old things are let go of when the app starts', () => {
  const home = startKitchen();
  const { item } = home.add('شیر');
  home.buy(item);
  home.perform({ type: 'setStock', itemId: item.id, stock: 'out' });
  assert.equal(home.getTables().lots.length, 1);
  const soon = startKitchen({ tables: home.getTables(), now: START + DAY });
  assert.equal(soon.getTables().lots.length, 1);
  const later = startKitchen({ tables: home.getTables(), now: START + 3 * DAY });
  assert.deepEqual([later.getTables().lots.length, later.getState().items.length], [0, 1]);
});
