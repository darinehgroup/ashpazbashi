// The page of today, the cook in the middle of the bar, and cooking step by step with its timers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import { localDay } from '../../core/quiet.ts';
import { addDays } from '../../core/time.ts';
import { installClock } from '../helpers/browser.ts';
import { startKitchen, TEHRAN } from '../helpers/kitchen.ts';
import { openPage, startApp, stored } from '../helpers/pages.ts';

const now = Date.now();
const today = localDay(now, TEHRAN);
const MINUTE = 60_000;

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name, exact: true });
const next = (page: Page) => page.locator('.stove-foot .button-basil');
const step = (page: Page) => page.locator('.stove-text');

test('today shows an idea that saves what spoils first, and leads into the recipes', { timeout: 60_000 }, async (t) => {
  const kitchen = startKitchen({ now });
  kitchen.store({ name: 'اسفناج', amount: 500, unit: 'g', expiresOn: addDays(today, 1) });
  const { page } = await startApp(t, { tables: kitchen.getTables() });
  await page.getByText(/^(صبح|ظهر|عصر|شب) بخیر!$/).waitFor();
  const idea = page.locator('.hero-dish');
  await idea.getByText('اسفناج را مصرف می‌کند').waitFor();

  // Another idea, and the same one is not shown twice in a row.
  const title = page.locator('.hero-title');
  const first = await title.textContent();
  await page.getByRole('button', { name: 'یک پیشنهاد دیگر' }).click();
  assert.notEqual(await title.textContent(), first);

  await page.getByRole('button', { name: /^زیر نیم ساعت/ }).click();
  await heading(page, 'غذاها').waitFor();
  assert.equal(await page.getByRole('button', { name: 'زیر نیم ساعت', exact: true }).getAttribute('aria-pressed'), 'true');
});

test('the cook in the bar opens his sheet, and gives the focus back', { timeout: 60_000 }, async (t) => {
  const { page } = await startApp(t);
  const cook = page.getByRole('navigation').getByRole('button', { name: 'چی بپزیم؟' });
  await cook.click();
  const sheet = page.getByRole('dialog', { name: 'چی بپزیم؟' });
  await sheet.waitFor();
  // Without a key for an AI there is no box to write to it.
  assert.equal(await sheet.getByRole('textbox').count(), 0);
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'detached' });
  assert.equal(await cook.evaluate((element) => element === document.activeElement), true);

  await cook.click();
  await sheet.getByRole('button', { name: /^با چیزهایی که داریم/ }).click();
  await heading(page, 'غذاها').waitFor();
  assert.equal(await page.getByRole('button', { name: 'همه را داری', exact: true }).getAttribute('aria-pressed'), 'true');
});

test('from a recipe to "enjoy": one step at a time, with a timer that goes on elsewhere', { timeout: 90_000 }, async (t) => {
  const { page, url } = await startApp(t, { hash: '#/cook/recipe/ghormeh-sabzi' });
  await installClock(page);
  await page.getByRole('group', { name: 'برای چند نفر' }).getByRole('button', { name: 'یکی بیشتر' }).click();
  await page.getByRole('link', { name: 'شروع پخت' }).click();
  await page.getByText('مرحله‌ی ۱ از ۹').waitFor();
  // The amounts are those for the number of people that was chosen: 150 grams for four.
  await page.getByText('لوبیا قرمز • ۱۹۰ گرم').or(page.getByText(/^لوبیا قرمز • ۱۸[۵-۹]/)).waitFor();
  assert.equal(await page.getByRole('navigation').count(), 0, 'nothing else to press by mistake');

  const first = await step(page).textContent();
  await next(page).click();
  await page.getByText('مرحله‌ی ۲ از ۹').waitFor();
  assert.notEqual(await step(page).textContent(), first);
  assert.equal(await step(page).evaluate((element) => element === document.activeElement), true, 'the new step is read out');
  await page.getByRole('button', { name: 'قبلی' }).click();
  assert.equal(await step(page).textContent(), first);
  await next(page).click();

  // Eight hours of soaking: it runs on over the other pages, and can be paused.
  const timer = page.getByRole('region', { name: 'تایمر این مرحله' });
  await timer.getByRole('button', { name: 'شروع' }).click();
  await page.clock.runFor(60 * MINUTE);
  await timer.getByText('۷:۰۰:۰۰').waitFor();
  await timer.getByRole('button', { name: 'نگه‌دار' }).click();
  await page.clock.runFor(10 * MINUTE);
  await timer.getByText('۷:۰۰:۰۰').waitFor();
  await timer.getByRole('button', { name: 'ادامه' }).click();
  await page.getByRole('link', { name: 'خروج از پخت' }).click();
  await heading(page, 'قورمه‌سبزی').waitFor();
  await openPage(page, 'خرید');
  const running = page.locator('.mini-timer');
  await running.getByRole('link', { name: 'قورمه‌سبزی، مرحله‌ی ۲' }).waitFor();
  await page.clock.fastForward(7 * 60 * MINUTE);
  await page.locator('.toast').getByText('تایمر «قورمه‌سبزی، مرحله‌ی ۲» تمام شد').waitFor();
  await running.getByText('تمام شد').waitFor();
  await running.getByRole('button', { name: /^برداشتن تایمر/ }).click();
  await running.waitFor({ state: 'detached' });

  await page.goto(`${url}/#/cook/recipe/ghormeh-sabzi/start`);
  for (let index = 1; index <= 9; index++) {
    await page.getByText(`مرحله‌ی ${index.toLocaleString('fa-IR')} از ۹`).waitFor();
    await next(page).click();
  }
  await page.getByRole('heading', { name: 'نوش جان!' }).waitFor();
  await page.getByText('این پخت برنامه‌ای نداشت؛ پس چیزی از موجودی آشپزخانه کم نشد.').waitFor();
});

test('cooking a plan of two dishes ticks its steps and empties the shelves at the end', { timeout: 90_000 }, async (t) => {
  const kitchen = startKitchen({ now });
  kitchen.store({ name: 'برنج', amount: 5, unit: 'kg' });
  const dishes = [
    { recipeId: 'kateh', servings: 4 },
    { recipeId: 'salad-shirazi', servings: 4 },
  ];
  const plan = kitchen.savePlan({ dishes, day: addDays(today, 1), time: '20:00' });
  const { page } = await startApp(t, { tables: kitchen.getTables(), hash: `#/cook/plan/${plan.id}` });
  await page.getByRole('link', { name: 'شروع پخت طبق خط زمانی' }).click();
  const tabs = page.getByRole('group', { name: 'غذاهای این سفره' }).getByRole('button');
  assert.equal(await tabs.count(), 2);

  const before = await step(page).textContent();
  await next(page).click();
  await page.waitForFunction((old) => document.querySelector('.stove-text')?.textContent !== old, before);
  assert.equal((await stored(page, now)).findPlan(plan.id)!.tasks.filter(({ doneAt }) => doneAt !== null).length, 1);
  // Opened again it goes on where it was.
  await page.reload();
  await step(page).waitFor();
  assert.notEqual(await step(page).textContent(), before);

  const party = page.getByRole('heading', { name: 'نوش جان!' });
  for (let i = 0; i < plan.tasks.length + 2 && !(await party.isVisible()); i++) await next(page).click();
  await party.waitFor();
  await page.getByRole('button', { name: 'پخته شد؛ از موجودی کم کن' }).click();
  await heading(page, 'امروز').waitFor();
  const after = await stored(page, now);
  assert.equal(after.findPlan(plan.id)!.status, 'cooked');
  assert.ok(after.item('برنج')!.lots[0]!.amount! < 5);
});
