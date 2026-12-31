import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Item, ItemEvent } from '../../core/api.ts';
import { NEW_ITEM } from '../../core/stock.ts';
import { count, dayLabel, recentLabel, timeLabel } from '../../web/src/format.ts';
import { byKind, homeItems, placesOf, shoppingList, suggestions } from '../../web/src/lists.ts';
import { sentence } from '../../web/src/sentences.ts';

let id = 0;
const item = (name: string, change: Partial<Item> = {}): Item => ({
  ...NEW_ITEM,
  id: ++id,
  name,
  tracked: true,
  updatedAt: 0,
  buyCount: 0,
  lastBoughtAt: null,
  ...change,
});
const names = (items: Item[]) => items.map(({ name }) => name);

test('the shopping list has the newest request first', () => {
  const items = [
    item('الف', { wanted: true, addedAt: 1 }),
    item('ب', { wanted: false }),
    item('پ', { wanted: true, addedAt: 3 }),
  ];
  assert.deepEqual(names(shoppingList(items)), ['پ', 'الف']);
});

test('the kitchen shows tracked items by their names in Persian order', () => {
  const items = [
    item('یخ'),
    item('پنیر'),
    item('تخم مرغ'),
    item('شیر', { stock: 'out', wanted: true }),
    item('هدیه', { tracked: false, wanted: true }),
  ];
  // پ comes before ت in the Persian alphabet, though not in Unicode.
  assert.deepEqual(names(homeItems(items)), ['پنیر', 'تخم مرغ', 'شیر', 'یخ']);
  // The search ignores what nameKey ignores, and matches inside a name.
  assert.deepEqual(names(homeItems(items, 'خممر')), ['تخم مرغ']);
  assert.deepEqual(names(homeItems(items, 'شي')), ['شیر']);
  assert.deepEqual(homeItems(items, 'زعفران'), []);
});

test('things of a kind stand together, and each stands where its lots are', () => {
  const items = [item('ران مرغ'), item('پیاز'), item('اسکاچ'), item('سیب‌زمینی'), item('شیر')];
  assert.deepEqual(
    byKind(items).map(({ kind, items }) => [kind, names(items)]),
    [
      ['produce', ['پیاز', 'سیب‌زمینی']],
      ['meat', ['ران مرغ']],
      ['dairy', ['شیر']],
      ['other', ['اسکاچ']],
    ],
  );
  const lot = { id: 1, amount: null, unit: null, expiresOn: null, guessed: false, addedAt: 0 };
  const lots = [
    { ...lot, place: 'freezer' as const },
    { ...lot, id: 2, place: 'fridge' as const },
  ];
  assert.deepEqual(placesOf(item('ران مرغ', { lots })), ['fridge', 'freezer']);
  // What is gone, or was never put away, is looked for where such things usually are.
  assert.deepEqual(placesOf(item('شیر', { stock: 'out', lots: lots.slice(0, 1) })), ['fridge']);
  assert.deepEqual(placesOf(item('شیر')), ['fridge']);
});

test('suggestions: not on the list, known, names that start with the text first, five at most', () => {
  const items = [
    item('آب شیرین', { buyCount: 9 }),
    item('شیر', { buyCount: 1 }),
    item('شیرینی', { tracked: false, buyCount: 3 }),
    item('شیر کاکائو', { wanted: true, buyCount: 20 }),
    item('شیر بادام', { tracked: false }),
    item('نان'),
  ];
  assert.deepEqual(names(suggestions(items, 'شي')), ['شیرینی', 'شیر', 'آب شیرین']);
  assert.deepEqual(suggestions(items, '   '), []);
  const many = Array.from({ length: 8 }, (_, i) => item(`چای ${i}`));
  assert.equal(suggestions(many, 'چای').length, 5);
});

const event = (type: ItemEvent['type'], detail: Partial<ItemEvent['detail']> = {}): ItemEvent => ({
  id: 1,
  type,
  memberId: 1,
  memberName: 'مریم',
  itemId: 1,
  itemName: 'برنج',
  at: 0,
  detail: {
    itemName: 'برنج',
    wantedBefore: false,
    wantedAfter: false,
    stockBefore: 'have',
    stockAfter: 'have',
    ...detail,
  },
});
const text = (of: ItemEvent) => sentence(of).map((part) => part.text).join('');

test('each event of the history is one sentence', () => {
  assert.equal(text(event('item_added', { wantedAfter: true })), 'مریم برنج را به فهرست اضافه کرد.');
  assert.equal(text(event('item_removed', { wantedBefore: true })), 'مریم برنج را از فهرست برداشت.');
  assert.equal(
    text(event('stock_changed', { wantedAfter: true, stockAfter: 'out' })),
    'مریم برنج را «تمام شده» کرد و به فهرست خرید افزود.',
  );
  assert.equal(
    text(event('stock_changed', { wantedBefore: true, wantedAfter: true, stockAfter: 'low' })),
    'مریم برنج را «رو به اتمام» کرد.',
  );
  assert.equal(
    text(event('stock_changed', { wantedBefore: true, stockAfter: 'have' })),
    'مریم برنج را «داریم» کرد و از فهرست خرید برداشت.',
  );
  assert.equal(text(event('item_bought', { quantity: '۲ کیسه' })), 'مریم برنج را خرید (۲ کیسه).');
  assert.equal(text(event('item_bought')), 'مریم برنج را خرید.');
  assert.equal(text(event('purchase_undone')), 'مریم خرید برنج را برگرداند.');
  assert.equal(text(event('item_untracked')), 'مریم برنج را از خانه برداشت.');
  assert.equal(text(event('item_tracked')), 'مریم برنج را به خانه اضافه کرد.');
  assert.equal(text(event('undone')), 'مریم کار قبلی‌اش روی برنج را برگرداند.');
});

test('dates and times are Persian, in the time zone of the home', () => {
  // 28 December 2026, 10:55 UTC is 14:25 in Tehran.
  const at = Date.UTC(2026, 11, 28, 10, 55);
  assert.equal(dayLabel(at, 'Asia/Tehran'), 'دوشنبه ۷ دی ۱۴۰۵');
  assert.equal(timeLabel(at, 'Asia/Tehran'), '۱۴:۲۵');
  assert.equal(recentLabel(at, at + 1000, 'Asia/Tehran'), 'امروز، ۱۴:۲۵');
  assert.equal(recentLabel(at, at + 20 * 60 * 60 * 1000, 'Asia/Tehran'), 'دیروز، ۱۴:۲۵');
  // Half past twelve at night in Tehran is still the day before in UTC.
  assert.equal(dayLabel(Date.UTC(2026, 11, 28, 21), 'Asia/Tehran'), 'سه‌شنبه ۸ دی ۱۴۰۵');
  assert.equal(count(4), '۴ قلم');
});
