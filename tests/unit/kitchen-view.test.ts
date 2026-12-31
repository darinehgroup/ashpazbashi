import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Item, RecipeCard } from '../../core/shapes.ts';
import type { PlanTask } from '../../core/plan.ts';
import { fromLocal } from '../../core/time.ts';
import { dayName, durationLabel, expiryLabel, fromPersian, toPersian, whenLabel } from '../../web/src/format.ts';
import { expiring, lotLabel, urgency } from '../../web/src/lots.ts';
import { byDay, byLabel, filterCount, findRecipes, nextMeal, NO_FILTERS, reasonLabel, toBuyLabel } from '../../web/src/meals.ts';

const TEHRAN = 'Asia/Tehran';
const TODAY = '2026-12-31';
const NOW = fromLocal(TODAY, '12:00', TEHRAN);

test('days of the Persian calendar go there and back', () => {
  assert.deepEqual(toPersian('2026-12-31'), { year: 1405, month: 10, day: 10 });
  assert.equal(fromPersian({ year: 1405, month: 10, day: 10 }), '2026-12-31');
  assert.equal(fromPersian({ year: 1406, month: 1, day: 1 }), '2027-03-21');
  assert.equal(fromPersian({ year: 1403, month: 12, day: 30 }), '2025-03-20', 'a leap year');
  assert.equal(fromPersian({ year: 1405, month: 12, day: 30 }), null, 'not a leap year');
  assert.equal(fromPersian({ year: 1405, month: 7, day: 31 }), null);
  for (let month = 1; month <= 12; month++) {
    const day = fromPersian({ year: 1407, month, day: 29 })!;
    assert.deepEqual(toPersian(day), { year: 1407, month, day: 29 });
  }
});

test('days and durations are said the way people say them', () => {
  assert.deepEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'].map((day) => dayName(day, TODAY)), ['دیروز', 'امروز', 'فردا', 'شنبه ۱۲ دی']);
  assert.equal(dayName('2027-04-01', TODAY), '۱۲ فروردین ۱۴۰۶');
  assert.deepEqual([45, 60, 80, 1500].map(durationLabel), ['۴۵ دقیقه', '۱ ساعت', '۱ ساعت و ۲۰ دقیقه', '۱ روز و ۱ ساعت']);
  assert.equal(expiryLabel('2027-01-01', TODAY), 'تا فردا');
  assert.equal(expiryLabel('2027-01-05', TODAY), 'تا ۵ روز دیگر');
  assert.equal(expiryLabel('2026-12-29', TODAY), '۲ روز از تاریخش گذشته');
  assert.equal(expiryLabel('2026-10-01', TODAY), 'تاریخش گذشته: پنجشنبه ۹ مهر');
  assert.equal(whenLabel(fromLocal('2027-01-01', '09:30', TEHRAN), NOW, TEHRAN), 'فردا ۰۹:۳۰');
  assert.equal(byLabel(fromLocal(TODAY, '18:30', TEHRAN), NOW, TEHRAN), 'امروز تا ۱۸:۳۰');
});

const lot = { id: 1, place: 'fridge' as const, amount: 500, unit: 'g' as const, expiresOn: '2027-01-01', guessed: false };
const item = (id: number, change: Partial<Item>) => ({ id, name: `قلم ${id}`, stock: 'have', ...change }) as Item;

test('a lot says where, how much and until when, and what of it is a guess', () => {
  assert.equal(lotLabel(lot, TODAY), 'یخچال · ۵۰۰ گرم · تا فردا');
  assert.equal(lotLabel({ ...lot, amount: null, unit: null, guessed: true }, TODAY), 'یخچال · حدوداً تا فردا');
  assert.equal(lotLabel({ ...lot, place: 'freezer', expiresOn: null }, TODAY), 'فریزر · ۵۰۰ گرم');
  assert.equal(urgency([lot, { ...lot, expiresOn: '2026-12-01' }], TODAY), 'over');
  assert.equal(urgency([{ ...lot, expiresOn: null }], TODAY), null);
});

test('what has to be used first comes in the order of its day', () => {
  const late = { ...lot, expiresOn: '2027-06-01' };
  const items = [
    item(1, { lots: [late, lot] }),
    item(2, { lots: [{ ...lot, expiresOn: '2026-12-30' }] }),
    item(3, { lots: [late] }),
    item(4, { lots: [lot], stock: 'out' }),
    item(5, { lots: [] }),
  ];
  assert.deepEqual(expiring(items, TODAY).map(({ item, day }) => [item.id, day]), [[2, '2026-12-30'], [1, '2027-01-01']]);
});

const card = (id: string, change: Partial<RecipeCard>): RecipeCard => ({
  id,
  name: id,
  about: '',
  cuisine: 'iranian',
  style: 'traditional',
  course: 'main',
  tastes: ['sour'],
  protein: 'red',
  level: 'easy',
  serves: 4,
  keeps: { fridge: 3, freezer: 90 },
  waits: 0,
  with: [],
  handsMinutes: 10,
  totalMinutes: 25,
  missing: 2,
  rescues: [],
  foods: [],
  own: false,
  ...change,
});

test('recipes are found by words and by every kind of filter', () => {
  const cards = [
    card('قیمه', { totalMinutes: 150, foods: ['بادمجان', 'گوشت'] }),
    card('کشک بادمجان', { totalMinutes: 60, tastes: ['savory'], protein: 'none', missing: 3 }),
    card('رامن', { cuisine: 'asian', style: 'modern', tastes: ['hot'], missing: 0, keeps: { fridge: 0, freezer: 0 }, own: true }),
    card('پاستا', { cuisine: 'european', rescues: ['خامه'], level: 'hard', course: 'side' }),
  ];
  const find = (filters: object) => findRecipes(cards, { ...NO_FILTERS, ...filters }).map(({ id }) => id);
  assert.deepEqual(find({}), ['پاستا', 'رامن', 'قیمه', 'کشک بادمجان'], 'first what saves food, then the least to buy');
  assert.deepEqual(find({ query: 'بادمجان' }), ['کشک بادمجان', 'قیمه'], 'the name counts more than what is inside');
  assert.deepEqual(find({ query: 'بادمجان گوشت' }), ['قیمه']);
  assert.deepEqual(find({ time: '60', sort: 'quick' }), ['پاستا', 'رامن', 'کشک بادمجان']);
  assert.deepEqual(find({ time: 'long' }), ['قیمه']);
  assert.deepEqual(find({ taste: 'hot' }), ['رامن']);
  assert.deepEqual(find({ keeping: 'fresh' }), ['رامن']);
  assert.deepEqual(find({ cuisine: 'european' }), ['پاستا']);
  assert.deepEqual(find({ style: 'modern' }), ['رامن']);
  assert.deepEqual(find({ protein: 'none' }), ['کشک بادمجان']);
  assert.deepEqual(find({ level: 'hard', course: 'side' }), ['پاستا']);
  assert.deepEqual([find({ ready: true }), find({ rescue: true }), find({ own: true })], [['رامن'], ['پاستا'], ['رامن']]);
  assert.equal(filterCount({ ...NO_FILTERS, query: 'x', ready: true, sort: 'name', taste: 'hot', time: '30' }), 2);
});

test('the next meal leaves some time to cook', () => {
  const next = (time: string) => nextMeal(fromLocal(TODAY, time, TEHRAN), TEHRAN);
  assert.deepEqual(next('08:00'), { day: TODAY, time: '13:00' });
  assert.deepEqual(next('12:00'), { day: TODAY, time: '20:00' });
  assert.deepEqual(next('21:00'), { day: '2027-01-01', time: '13:00' });
});

test('what is missing is said in the amounts of a shop, and why', () => {
  assert.equal(toBuyLabel({ missing: { amount: 410, unit: 'g' } }), '۴۵۰ گرم');
  assert.equal(toBuyLabel({ missing: { amount: 2, unit: 'tbsp' } }), '');
  assert.equal(toBuyLabel({ missing: null }), '');
  assert.equal(reasonLabel({ reason: 'short', missing: { amount: 200, unit: 'g' } }), '۲۰۰ گرم کم است');
  assert.equal(reasonLabel({ reason: null, missing: null }), 'در خانه ثبت نشده');
});

test('steps stand under the local day on which they start', () => {
  const task = (key: string, day: string, time: string) => ({ key, startsAt: fromLocal(day, time, TEHRAN) }) as PlanTask;
  const days = byDay([task('a', TODAY, '23:30'), task('b', '2027-01-01', '00:30'), task('c', '2027-01-01', '09:00')], TEHRAN);
  assert.deepEqual(days.map(({ day, tasks }) => [day, tasks.map(({ key }) => key)]), [[TODAY, ['a']], ['2027-01-01', ['b', 'c']]]);
});
