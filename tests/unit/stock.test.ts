import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Action, type Actor, applyAction, type ItemState, NEW_ITEM, type Stock } from '../../core/stock.ts';

const actor: Actor = { memberId: 2, now: 2000, wantId: 'new-want' };
const requested = { wanted: true, wantId: 'new-want', addedBy: 2, addedAt: 2000 };
const offList = { stock: 'have', wanted: false, wantId: null, quantity: '', note: '' } as const;

function item(stock: Stock, tracked: boolean, wanted: boolean): ItemState {
  return {
    stock,
    tracked,
    wanted,
    wantId: wanted ? 'old-want' : null,
    quantity: wanted ? '۲ بطری' : '',
    note: wanted ? 'کم‌چرب' : '',
    addedBy: 1,
    addedAt: 1000,
  };
}

// Every state the two rules allow.
const states = {
  'untracked, off the list': item('have', false, false),
  'untracked, on the list': item('have', false, true),
  'have, off the list': item('have', true, false),
  'have, on the list': item('have', true, true),
  low: item('low', true, true),
  out: item('out', true, true),
};
type StateName = keyof typeof states;
const names = Object.keys(states) as StateName[];

const bought = { stock: 'low', wantId: 'bought-want', quantity: '۱', note: 'ن', addedBy: 3 } as const;
const restored = { wanted: true, wantId: 'bought-want', quantity: '۱', note: 'ن', addedBy: 3 };

type Expected = { status: string; event?: string; next?: Partial<ItemState> };
const unchanged: Expected = { status: 'unchanged' };
const notTracked: Expected = { status: 'not_tracked' };
const notWanted: Expected = { status: 'not_wanted' };
const alreadyWanted: Expected = { status: 'already_wanted' };
const nowOut: Expected = {
  status: 'already_wanted',
  event: 'item_tracked',
  next: { tracked: true, stock: 'out' },
};
const removed: Expected = { status: 'changed', event: 'item_removed', next: offList };
const untracked: Expected = { status: 'changed', event: 'item_untracked', next: { ...offList, tracked: false } };
const purchase: Expected = { status: 'bought', event: 'item_bought', next: offList };
const onlyVoided: Expected = { status: 'undone', event: 'purchase_undone' };
const added = (next: Partial<ItemState> = {}): Expected => ({
  status: 'added',
  event: 'item_added',
  next: { ...requested, ...next },
});
const stock = (next: Partial<ItemState>): Expected => ({ status: 'changed', event: 'stock_changed', next });

/** For each action, what it does to each of the states above; next lists only what changes. */
const table: [name: string, action: Action, expected: Record<StateName, Expected>][] = [
  ['add tracked', { type: 'add', quantity: '', note: '', tracked: true }, {
    'untracked, off the list': added({ tracked: true, stock: 'out' }),
    'untracked, on the list': nowOut,
    'have, off the list': added(),
    'have, on the list': alreadyWanted,
    low: alreadyWanted,
    out: alreadyWanted,
  }],
  ['add untracked', { type: 'add', quantity: '', note: '', tracked: false }, {
    'untracked, off the list': added(),
    'untracked, on the list': alreadyWanted,
    'have, off the list': added(),
    'have, on the list': alreadyWanted,
    low: alreadyWanted,
    out: alreadyWanted,
  }],
  ['set have', { type: 'setStock', stock: 'have' }, {
    'untracked, off the list': notTracked,
    'untracked, on the list': notTracked,
    'have, off the list': unchanged,
    'have, on the list': unchanged,
    low: stock(offList),
    out: stock(offList),
  }],
  ['set low', { type: 'setStock', stock: 'low' }, {
    'untracked, off the list': notTracked,
    'untracked, on the list': notTracked,
    'have, off the list': stock({ ...requested, stock: 'low' }),
    'have, on the list': stock({ stock: 'low' }),
    low: unchanged,
    out: stock({ stock: 'low' }),
  }],
  ['set out', { type: 'setStock', stock: 'out' }, {
    'untracked, off the list': notTracked,
    'untracked, on the list': notTracked,
    'have, off the list': stock({ ...requested, stock: 'out' }),
    'have, on the list': stock({ stock: 'out' }),
    low: stock({ stock: 'out' }),
    out: unchanged,
  }],
  ['remove', { type: 'remove' }, {
    'untracked, off the list': unchanged,
    'untracked, on the list': removed,
    'have, off the list': unchanged,
    'have, on the list': removed,
    low: removed,
    out: removed,
  }],
  ['track', { type: 'setTracked', tracked: true }, {
    'untracked, off the list': { status: 'changed', event: 'item_tracked', next: { tracked: true } },
    'untracked, on the list': { status: 'changed', event: 'item_tracked', next: { tracked: true } },
    'have, off the list': unchanged,
    'have, on the list': unchanged,
    low: unchanged,
    out: unchanged,
  }],
  ['untrack', { type: 'setTracked', tracked: false }, {
    'untracked, off the list': unchanged,
    'untracked, on the list': untracked,
    'have, off the list': untracked,
    'have, on the list': untracked,
    low: untracked,
    out: untracked,
  }],
  ['buy', { type: 'buy', wantId: 'old-want' }, {
    'untracked, off the list': notWanted,
    'untracked, on the list': purchase,
    'have, off the list': notWanted,
    'have, on the list': purchase,
    low: purchase,
    out: purchase,
  }],
  ['buy an older request', { type: 'buy', wantId: 'older-want' }, {
    'untracked, off the list': notWanted,
    'untracked, on the list': notWanted,
    'have, off the list': notWanted,
    'have, on the list': notWanted,
    low: notWanted,
    out: notWanted,
  }],
  ['undo a purchase', { type: 'undoBuy', bought }, {
    'untracked, off the list': { ...onlyVoided, next: restored },
    'untracked, on the list': onlyVoided,
    'have, off the list': { ...onlyVoided, next: { ...restored, stock: 'low' } },
    'have, on the list': onlyVoided,
    low: onlyVoided,
    out: onlyVoided,
  }],
];

function assertRules(state: ItemState) {
  if (state.tracked && state.stock !== 'have') assert.equal(state.wanted, true, 'rule a');
  if (!state.tracked) assert.equal(state.stock, 'have', 'rule b');
  assert.equal(state.wantId !== null, state.wanted, 'wantId');
  if (!state.wanted) assert.equal(state.quantity + state.note, '', 'quantity and note');
}

/** Applies the action and checks what is true of every outcome. */
function run(before: ItemState, action: Action, by = actor) {
  const copy = structuredClone(before);
  const outcome = applyAction(before, action, by);
  assert.deepEqual(before, copy, 'the input does not change');
  assertRules(outcome.next);
  if (outcome.event) {
    const { quantity: _, ...detail } = outcome.event.detail;
    assert.deepEqual(detail, {
      wantedBefore: before.wanted,
      wantedAfter: outcome.next.wanted,
      stockBefore: before.stock,
      stockAfter: outcome.next.stock,
    });
  } else {
    assert.equal(outcome.next.wanted, before.wanted, 'the list never changes without an event');
  }
  return outcome;
}

for (const [actionName, action, expected] of table) {
  for (const name of names) {
    test(`${actionName}: ${name}`, () => {
      const { status, event, next = {} } = expected[name];
      const outcome = run(states[name], action);
      assert.equal(outcome.status, status);
      assert.equal(outcome.event?.type, event);
      assert.deepEqual(outcome.next, { ...states[name], ...next });
    });
  }
}

test('undo leads from every state back to every other', () => {
  for (const from of names) {
    for (const to of names) {
      const outcome = run(states[from], { type: 'undo', to: states[to] });
      assert.deepEqual(outcome.next, states[to]);
      assert.equal(outcome.status, from === to ? 'unchanged' : 'undone');
      assert.equal(outcome.event?.type, from === to ? undefined : 'undone');
    }
  }
});

test('add makes a new item: out when tracked, have when not', () => {
  const add = { type: 'add', quantity: '۲', note: 'ن' } as const;
  const tracked = run(NEW_ITEM, { ...add, tracked: true });
  assert.deepEqual(tracked.next, { ...requested, stock: 'out', tracked: true, quantity: '۲', note: 'ن' });
  const once = run(NEW_ITEM, { ...add, tracked: false });
  assert.deepEqual(once.next, { ...requested, stock: 'have', tracked: false, quantity: '۲', note: 'ن' });
});

test('add replaces a quantity or note only with one that is not empty', () => {
  const quantity = run(states.low, { type: 'add', quantity: '۵', note: '', tracked: true });
  assert.deepEqual(quantity.next, { ...states.low, quantity: '۵' });
  assert.equal(quantity.event, null);
  const note = run(states.low, { type: 'add', quantity: '', note: 'پرچرب', tracked: true });
  assert.deepEqual(note.next, { ...states.low, note: 'پرچرب' });
});

test('the event tells the quantity when there is one', () => {
  const quantityOf = (before: ItemState, action: Action) => run(before, action).event?.detail.quantity;
  assert.equal(quantityOf(NEW_ITEM, { type: 'add', quantity: '۵', note: '', tracked: true }), '۵');
  assert.equal(quantityOf(NEW_ITEM, { type: 'add', quantity: '', note: '', tracked: true }), undefined);
  assert.equal(quantityOf(states.low, { type: 'buy', wantId: 'old-want' }), '۲ بطری');
  // The item is on the list again with its own quantity; the event is about the purchase.
  assert.equal(quantityOf(states.low, { type: 'undoBuy', bought }), '۱');
  assert.equal(quantityOf(states.low, { type: 'undoBuy', bought: { ...bought, quantity: '' } }), undefined);
});

test('an item added once, removed and then tracked is at home and not on the list', () => {
  let state = run(NEW_ITEM, { type: 'add', quantity: '', note: '', tracked: false }).next;
  state = run(state, { type: 'remove' }).next;
  state = run(state, { type: 'setTracked', tracked: true }).next;
  assert.deepEqual(state, { ...NEW_ITEM, tracked: true, addedBy: 2, addedAt: 2000 });
});

test('undoing a purchase after the tracking ended brings the item back without a stock', () => {
  const { stock, wantId, quantity, note, addedBy } = states.low;
  let state = run(states.low, { type: 'buy', wantId: 'old-want' }).next;
  state = run(state, { type: 'setTracked', tracked: false }).next;
  state = run(state, { type: 'undoBuy', bought: { stock, wantId: wantId!, quantity, note, addedBy } }).next;
  assert.deepEqual(state, { ...states.low, tracked: false, stock: 'have' });
});

test('no chain of three actions breaks a rule', () => {
  const undos = names.map((name): Action => ({ type: 'undo', to: states[name] }));
  const actions = [...table.map(([, action]) => action), ...undos];
  for (const start of [NEW_ITEM, ...Object.values(states)]) {
    for (const a of actions) {
      const first = run(start, a).next;
      for (const b of actions) {
        const second = run(first, b).next;
        for (const c of actions) run(second, c);
      }
    }
  }
});
