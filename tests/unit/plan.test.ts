import assert from 'node:assert/strict';
import { test } from 'node:test';
import { draftPlan, type HomeItem, type PlanInput } from '../../core/plan.ts';
import type { Need, Recipe, Step } from '../../core/recipes.ts';
import { lastShopping, minutesNeeded, nightsBefore, schedule, USUAL_NIGHT, type Job } from '../../core/schedule.ts';
import { fromLocal, HOUR, isDay, MINUTE } from '../../core/time.ts';
import { localTime } from '../../core/quiet.ts';
import { cookbook } from '../../server/cookbook/index.ts';

const TEHRAN = 'Asia/Tehran';
const at = (day: number, time: string) => fromLocal(`2027-01-${String(day).padStart(2, '0')}`, time, TEHRAN);
const NOON = at(10, '13:00');

const job = (key: string, kind: Job['kind'], minutes: number, after: string[] = [], more: Partial<Job> = {}): Job => ({
  key,
  kind,
  minutes,
  after,
  oven: false,
  waits: 0,
  ...more,
});

test('local times survive a change of the clock', () => {
  assert.equal(localTime(fromLocal('2027-03-28', '12:00', 'Europe/Berlin'), 'Europe/Berlin'), '12:00');
  // 02:30 does not exist on that day.
  assert.equal(localTime(fromLocal('2027-03-28', '02:30', 'Europe/Berlin'), 'Europe/Berlin'), '03:30');
  assert.ok(isDay('2028-02-29') && !isDay('2027-02-29') && !isDay('2027-13-01') && !isDay('امروز'));
});

test('every step comes as late as it can, and the cook does one thing at a time', () => {
  const slots = schedule(
    [job('cut', 'hands', 10), job('stew', 'heat', 60, ['cut']), job('salad', 'hands', 15), job('serve', 'hands', 5, ['stew'])],
    NOON,
  );
  const minutes = (key: string) => [slots.get(key)!.start, slots.get(key)!.end].map((time) => (NOON - time) / MINUTE);
  assert.deepEqual(minutes('serve'), [5, 0]);
  assert.deepEqual(minutes('salad'), [20, 5]);
  assert.deepEqual(minutes('stew'), [65, 5]);
  assert.deepEqual(minutes('cut'), [75, 65]);
});

test('the dish that cannot wait is finished last', () => {
  const slots = schedule([job('stew', 'hands', 10, [], { waits: 60 }), job('omelette', 'hands', 10, [], { waits: 0 })], NOON);
  assert.equal(slots.get('omelette')!.end, NOON);
  assert.equal(slots.get('stew')!.end, slots.get('omelette')!.start);
});

test('there is one oven', () => {
  const slots = schedule([job('a', 'heat', 40, [], { oven: true }), job('b', 'heat', 30, [], { oven: true })], NOON);
  assert.ok(slots.get('b')!.end <= slots.get('a')!.start || slots.get('a')!.end <= slots.get('b')!.start);
});

test('nobody cooks at night, but beans soak through it', () => {
  const lunch = at(10, '12:00');
  const nights = nightsBefore(lunch, USUAL_NIGHT, TEHRAN);
  const slots = schedule([job('soak', 'rest', 480), job('cook', 'heat', 180, ['soak'])], lunch, nights);
  assert.equal(slots.get('cook')!.start, at(10, '09:00'));
  // Eight hours before would be 01:00.
  assert.equal(slots.get('soak')!.start, at(9, '23:00'));
});

test('who has breakfast early gets up for it', () => {
  const nights = nightsBefore(at(10, '06:30'), USUAL_NIGHT, TEHRAN);
  const slots = schedule([job('cook', 'hands', 60)], at(10, '06:30'), nights);
  assert.equal(slots.get('cook')!.start, at(10, '05:30'));
});

test('things are bought while the shops are open', () => {
  assert.equal(lastShopping(at(10, '12:00'), TEHRAN), at(10, '12:00'));
  assert.equal(lastShopping(at(10, '07:00'), TEHRAN), at(9, '21:00'));
  assert.equal(lastShopping(at(10, '23:00'), TEHRAN), at(10, '21:00'));
});

const need = (name: string, amount: number, unit: Need['unit'], optional = false): Need => ({ name, amount, unit, optional });
const step = (id: string, minutes: number, uses: string[], more: Partial<Step> = {}): Step => ({
  id,
  kind: 'hands',
  minutes,
  text: id,
  after: [],
  part: '',
  uses,
  oven: false,
  ...more,
});

function dish(needs: Need[], steps: Step[], name = 'غذا'): Recipe {
  return { ...cookbook[0]!, id: name, name, serves: 4, waits: 0, with: [], needs, steps };
}

let nextId = 1;
const item = (name: string, more: Partial<HomeItem> = {}): HomeItem => ({
  id: nextId++,
  name,
  stock: 'have',
  tracked: true,
  wanted: false,
  lots: [],
  ...more,
});
const lot = (amount: number | null, unit: Need['unit'], more = {}) => ({
  place: 'cabinet' as const,
  amount,
  unit,
  expiresOn: null,
  guessed: false,
  ...more,
});

function plan(recipes: Recipe[], items: HomeItem[], more: Partial<PlanInput> = {}) {
  const dishes = recipes.map((recipe) => ({ recipe, servings: 4 }));
  return draftPlan({ dishes, serveAt: NOON, now: at(9, '10:00'), timezone: TEHRAN, night: USUAL_NIGHT, items, ...more });
}

const status = (draft: ReturnType<typeof plan>) => draft.needs.map(({ name, status, reason }) => [name, status, reason]);

test('tells what is missing, what is there and what to look for', () => {
  const recipe = dish(
    [need('برنج', 500, 'g'), need('مرغ', 1, 'kg'), need('ماست', 200, 'g'), need('نمک', 1, 'tsp'), need('زرشک', 30, 'g', true), need('شیر', 100, 'ml'), need('پیاز', 2, 'piece')],
    [step('cook', 30, ['برنج', 'مرغ', 'ماست', 'نمک', 'زرشک', 'شیر', 'پیاز'])],
  );
  const draft = plan(
    [recipe],
    [
      item('برنج', { lots: [lot(2, 'kg')] }),
      item('مرغ', { lots: [lot(400, 'g')] }),
      item('ماست', { stock: 'out', wanted: true }),
      item('شیر', { lots: [lot(1, 'l', { place: 'fridge', expiresOn: '2027-01-09' })] }),
      item('پیاز'),
    ],
  );
  assert.deepEqual(status(draft), [
    ['برنج', 'have', null],
    ['مرغ', 'buy', 'short'],
    ['ماست', 'buy', 'out'],
    ['نمک', 'check', 'staple'],
    ['زرشک', 'check', 'optional'],
    ['شیر', 'buy', 'expired'],
    ['پیاز', 'have', null],
  ]);
  assert.deepEqual(draft.needs[1]!.missing, { amount: 0.6, unit: 'kg' });
  assert.ok(draft.needs[2]!.listed);
  // 12:30 is the first use, and things are home half an hour before.
  assert.equal(draft.needs[1]!.buyBy, at(10, '12:00'));
  assert.equal(draft.late, false);
});

test('a guessed date only asks for a look, and other plans take their part first', () => {
  const recipe = dish([need('ماست', 200, 'g'), need('برنج', 500, 'g')], [step('cook', 30, ['ماست', 'برنج'])]);
  const items = [
    item('ماست', { lots: [lot(500, 'g', { place: 'fridge', expiresOn: '2027-01-05', guessed: true })] }),
    item('برنج', { lots: [lot(700, 'g')] }),
  ];
  assert.deepEqual(status(plan([recipe], items)), [
    ['ماست', 'check', 'stale'],
    ['برنج', 'have', null],
  ]);
  const second = plan([recipe], items, { reserved: [{ name: 'برنج', amount: 400, unit: 'g' }] });
  assert.deepEqual(second.needs[1]!.missing, { amount: 200, unit: 'g' });
});

test('the same food in two dishes is bought once, for the plates that were asked for', () => {
  const a = dish([need('پیاز', 1, 'piece')], [step('a', 10, ['پیاز'])], 'الف');
  const b = dish([need('پیاز قرمز', 300, 'g')], [step('b', 10, ['پیاز قرمز'])], 'ب');
  const draft = draftPlan({
    dishes: [{ recipe: a, servings: 8 }, { recipe: b, servings: 4 }],
    serveAt: NOON,
    now: at(9, '10:00'),
    timezone: TEHRAN,
    night: USUAL_NIGHT,
    items: [],
  });
  assert.equal(draft.needs.length, 1);
  assert.deepEqual([draft.needs[0]!.name, draft.needs[0]!.amount, draft.needs[0]!.unit], ['پیاز', 4, 'piece']);
  assert.deepEqual(draft.needs[0]!.dishes, ['الف', 'ب']);
});

test('meat from the freezer starts to thaw the evening before, or in cold water when time is short', () => {
  const recipe = dish([need('گوشت خورشتی', 500, 'g')], [step('cook', 60, ['گوشت خورشتی'])]);
  const items = [item('گوشت', { lots: [lot(1, 'kg', { place: 'freezer' })] })];
  const slow = plan([recipe], items);
  assert.equal(slow.tasks[0]!.kind, 'thaw');
  assert.equal(slow.tasks[0]!.startsAt, at(9, '23:00'));
  assert.match(slow.tasks[0]!.text, /یخچال/);
  const fast = plan([recipe], items, { now: at(10, '08:00') });
  assert.equal(fast.tasks[0]!.startsAt, at(10, '10:00'));
  assert.match(fast.tasks[0]!.text, /آب سرد/);
  assert.equal(fast.late, false);
});

test('a meal that is too soon says when it could be ready', () => {
  const recipe = dish([need('نخود', 200, 'g')], [step('cook', 90, ['نخود'], { kind: 'heat' })]);
  const draft = plan([recipe], [item('نخود')], { now: at(10, '12:10') });
  assert.equal(draft.late, true);
  assert.equal(draft.soonest, at(10, '13:45'));
  // With something to buy there is also the way to the shop.
  assert.equal(plan([recipe], [], { now: at(10, '12:10') }).soonest, at(10, '14:15'));
});

test('reminds only when the cook has been free, and says what belongs in the fridge meanwhile', () => {
  const recipe = dish(
    [],
    [
      step('stew', 120, [], { kind: 'heat' }),
      step('cut', 10, [], { after: ['stew'] }),
      step('fry', 10, [], { after: ['cut'] }),
    ],
  );
  const draft = plan([recipe], [], { serveAt: at(10, '07:30') });
  assert.deepEqual(draft.tasks.map(({ remind }) => remind), [true, true, false]);
  assert.deepEqual(draft.tasks.map(({ chill }) => chill), [true, false, false]);
  assert.equal(draft.tasks[0]!.endsAt, at(9, '23:00'));
});

test('herbs for next week are not bought today', () => {
  const recipe = dish([need('ریحان', 20, 'g'), need('برنج', 500, 'g')], [step('cook', 10, ['ریحان', 'برنج'])]);
  const draft = plan([recipe], [], { now: at(2, '10:00') });
  assert.deepEqual(draft.needs.map(({ notBefore }) => notBefore), ['2027-01-07', null]);
});

test('the whole cookbook can be planned for one table, without the cook being in two places', () => {
  const dishes = cookbook.slice(0, 8).map((recipe) => ({ recipe, servings: 6 }));
  const draft = draftPlan({ dishes, serveAt: NOON, now: at(5, '10:00'), timezone: TEHRAN, night: USUAL_NIGHT, items: [] });
  const busy = draft.tasks.filter(({ kind }) => kind === 'hands');
  busy.forEach((task, index) => assert.ok(!index || busy[index - 1]!.endsAt <= task.startsAt));
  assert.ok(draft.tasks.every(({ endsAt }) => endsAt <= NOON));
  for (const { kind, startsAt } of draft.tasks) {
    if (kind !== 'rest') assert.ok(localTime(startsAt, TEHRAN) >= '07:00' && localTime(startsAt, TEHRAN) < '23:00');
  }
  assert.ok(NOON - draft.tasks[0]!.startsAt < 48 * HOUR);
  assert.equal(minutesNeeded([]), 0);
});
