import assert from 'node:assert/strict';
import { test } from 'node:test';
import { amountLabel, convert, parseAmount, shoppingAmount } from '../../core/amounts.ts';
import { foodOf, isSameFood } from '../../core/foods.ts';
import { freshness, guessExpiry, sumLots, useUp } from '../../core/pantry.ts';

test('reads a quantity as people write it', () => {
  const cases: [string, ReturnType<typeof parseAmount>][] = [
    ['۲ کیلو', { amount: 2, unit: 'kg' }],
    ['نیم لیتر', { amount: 0.5, unit: 'l' }],
    ['یک بسته', { amount: 1, unit: 'pack' }],
    ['۱٫۵ کیلوگرم', { amount: 1.5, unit: 'kg' }],
    ['500 گرم', { amount: 500, unit: 'g' }],
    ['٦ تا', { amount: 6, unit: 'piece' }],
    ['۲ قاشق غذاخوری', { amount: 2, unit: 'tbsp' }],
    ['۲ بطری', null],
    ['یکی', null],
    ['کمی', null],
    ['', null],
    ['۰ کیلو', null],
    ['۹۹۹۹۹۹۹ گرم', null],
  ];
  for (const [text, amount] of cases) assert.deepEqual(parseAmount(text), amount, text);
});

test('compares units only when it is known how they relate', () => {
  assert.equal(convert({ amount: 2, unit: 'kg' }, 'g'), 2000);
  assert.equal(convert({ amount: 3, unit: 'tsp' }, 'tbsp'), 1);
  assert.equal(convert({ amount: 2, unit: 'piece' }, 'g'), null);
  assert.equal(convert({ amount: 2, unit: 'piece' }, 'g', { piece: 150 }), 300);
  assert.equal(convert({ amount: 1, unit: 'pack' }, 'g', { piece: 150 }), null);
  assert.equal(convert({ amount: 100, unit: 'ml' }, 'g', { ml: 0.5 }), 50);
});

test('writes amounts and rounds what is asked for in a shop', () => {
  assert.equal(amountLabel({ amount: 1250, unit: 'g' }), '۱٫۲۵ کیلو');
  assert.equal(amountLabel({ amount: 0.25, unit: 'kg' }), '۲۵۰ گرم');

  assert.equal(amountLabel({ amount: 0.5, unit: 'tsp' }), '۰٫۵ قاشق چای‌خوری');
  assert.deepEqual(shoppingAmount({ amount: 420, unit: 'g' }), { amount: 450, unit: 'g' });
  assert.deepEqual(shoppingAmount({ amount: 2.2, unit: 'piece' }), { amount: 3, unit: 'piece' });
  assert.equal(shoppingAmount({ amount: 2, unit: 'tbsp' }), null);
});

test('knows a food by the start of its name, unless the whole is something else', () => {
  assert.equal(foodOf('شیر کم‌چرب')?.name, 'شیر');
  assert.equal(foodOf('شیر نارگیل')?.name, 'شیر نارگیل');
  assert.equal(foodOf('تخم مرغ')?.name, 'تخم‌مرغ');
  assert.equal(foodOf('سیب زمینی')?.name, 'سیب‌زمینی');
  assert.equal(foodOf('مایع ظرفشویی'), undefined);
  assert.ok(isSameFood('گوشت گوسفندی', 'گوشت خورشتی'));
  assert.ok(!isSameFood('گوشت چرخ‌کرده', 'گوشت خورشتی'));
  assert.ok(!isSameFood('دستمال', 'اسکاچ'));
});

test('tells what is about to spoil', () => {
  assert.equal(guessExpiry('شیر', 'fridge', '2026-12-30'), '2027-01-04');
  assert.equal(guessExpiry('دستمال', 'cabinet', '2026-12-30'), null);
  assert.equal(freshness({ expiresOn: '2026-12-29' }, '2026-12-30'), 'over');
  assert.equal(freshness({ expiresOn: '2027-01-02' }, '2026-12-30'), 'soon');
  assert.equal(freshness({ expiresOn: '2027-01-03' }, '2026-12-30'), 'fresh');
  assert.equal(freshness({ expiresOn: null }, '2026-12-30'), null);
});

test('uses up the lot that spoils first', () => {
  const lot = { place: 'fridge', guessed: false } as const;
  const lots = [
    { ...lot, id: 1, amount: 1, unit: 'kg', expiresOn: '2027-01-05' },
    { ...lot, id: 2, amount: 300, unit: 'g', expiresOn: '2027-01-01' },
    { ...lot, id: 3, amount: null, unit: null, expiresOn: null },
  ] as const;
  assert.equal(sumLots(lots.slice(0, 2), 'g', 'برنج'), 1300);
  assert.equal(sumLots(lots, 'g', 'برنج'), null);
  assert.deepEqual(useUp(lots, { amount: 500, unit: 'g' }, 'برنج'), [
    { id: 2, amount: 0 },
    { id: 1, amount: 0.8 },
  ]);
});
