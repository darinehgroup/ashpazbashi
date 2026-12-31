// The pantry, the recipes and the plans in the browser.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import { localDay } from '../../core/quiet.ts';
import { addDays } from '../../core/time.ts';
import { startKitchen, TEHRAN } from '../helpers/kitchen.ts';
import { openPage, startApp, stored } from '../helpers/pages.ts';

const now = Date.now();
const today = localDay(now, TEHRAN);

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name, exact: true });
const choice = (page: Page, name: string) => page.getByRole('combobox', { name, exact: true });
const toast = (page: Page, text: string) => page.locator('.toast').getByText(text);

test('the pantry shows what to use first, and an item can be corrected and used up', { timeout: 60_000 }, async (t) => {
  const kitchen = startKitchen({ now });
  kitchen.store(
    { name: 'اسفناج', amount: 500, unit: 'g', expiresOn: addDays(today, 1) },
    { name: 'ران مرغ', amount: 1.5, unit: 'kg', place: 'freezer' },
  );
  const { page } = await startApp(t, { tables: kitchen.getTables() });
  await page.getByRole('region', { name: /^زودتر مصرف کنید/ }).getByRole('link', { name: /^اسفناج/ }).waitFor();
  await openPage(page, 'آشپزخانه');
  await page.getByRole('button', { name: 'فریزر' }).click();
  assert.deepEqual(await page.locator('.home-item h3 > bdi').allTextContents(), ['ران مرغ']);
  await page.locator('.home-item').getByRole('link', { name: /موجودی ران مرغ/ }).click();
  await heading(page, 'ران مرغ').waitFor();
  await page.getByRole('button', { name: 'اصلاح' }).click();
  await choice(page, 'جا').selectOption('fridge');
  await page.getByRole('button', { name: 'ثبت', exact: true }).click();
  await page.getByText(/^یخچال · ۱٫۵ کیلو · حدوداً تا ۲ روز دیگر$/).waitFor();
  await page.getByRole('button', { name: 'تمام شد' }).click();
  await toast(page, 'تمام شد و به فهرست خرید رفت.').waitFor();
  const { stock, wanted, lots } = (await stored(page, now)).item('ران مرغ')!;
  assert.deepEqual([stock, wanted, lots], ['out', true, []]);
});

test('from the choice of dishes to a plan, its shopping, its steps and the empty pot', { timeout: 60_000 }, async (t) => {
  const kitchen = startKitchen({ now });
  kitchen.store({ name: 'برنج', amount: 5, unit: 'kg' }, { name: 'گوشت خورشتی', amount: 1, unit: 'kg', place: 'fridge', expiresOn: addDays(today, 3) });
  const hash = `#/cook/new?dishes=ghormeh-sabzi.6,chelo.6&day=${addDays(today, 2)}&time=20:00`;
  const { page } = await startApp(t, { tables: kitchen.getTables(), hash });
  await page.getByRole('heading', { name: 'خط زمانی پخت' }).waitFor();

  // One thing is taken from the shopping, and one that was only asked about goes on it.
  await page.getByRole('checkbox', { name: /^لیمو عمانی/ }).uncheck();
  await page.getByRole('checkbox', { name: /^نمک/ }).check();
  await page.getByRole('button', { name: /^ثبت برنامه و افزودن ۴ قلم/ }).click();
  await heading(page, 'قورمه‌سبزی، چلوی زعفرانی').waitFor();
  assert.match(page.url(), /#\/cook\/plan\/\d+$/);
  let after = await stored(page, now);
  assert.equal(after.item('لیمو عمانی'), undefined);
  assert.equal(after.item('نمک')!.wanted, true);

  // What is decided later can still go on the list.
  await page.getByRole('button', { name: 'افزودن ۱ قلم به فهرست خرید' }).click();
  await page.getByRole('button', { name: 'افزودن ۱ قلم به فهرست خرید' }).waitFor({ state: 'detached' });
  assert.equal((await stored(page, now)).item('لیمو عمانی')!.wanted, true);

  await page.getByRole('checkbox', { name: /لوبیا قرمز را بشویید/ }).check();
  await page.getByText(/^۱ از \S+ انجام شد$/).waitFor();
  await openPage(page, 'غذاها');
  await page.getByRole('link', { name: /^قورمه‌سبزی، چلوی زعفرانی/ }).click();
  await page.getByRole('button', { name: 'پخته شد' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'بله، پخته شد' }).click();
  await toast(page, 'نوش جان! موجودی خانه به‌روز شد.').waitFor();
  after = await stored(page, now);
  // 750 of the 1000 grams went into the pot, for six people.
  assert.equal(after.item('گوشت خورشتی')!.lots[0]!.amount, 0.25);
  assert.equal(after.item('سبزی قورمه')?.wanted ?? false, false, 'the rest of the shopping leaves the list');
});

test('the recipe bank is searched and filtered, and a dish leads to a plan with its sides', { timeout: 60_000 }, async (t) => {
  const { page } = await startApp(t, { hash: '#/cook' });
  const rows = page.locator('.recipe-row strong');
  await rows.first().waitFor();
  await page.getByRole('button', { name: 'فیلترها' }).click();
  await choice(page, 'آشپزی').selectOption('asian');
  await choice(page, 'ذائقه و طعم').selectOption('hot');
  await page.getByRole('button', { name: 'فیلترها (۲)' }).waitFor();
  const asian = await rows.count();
  assert.ok(asian > 1 && asian < 20, String(asian));
  await page.getByRole('button', { name: 'پاک کردن فیلترها' }).click();
  await page.getByLabel('جست‌وجو در رسپی‌ها').fill('قورمه');
  assert.equal(await rows.first().textContent(), 'قورمه‌سبزی');
  await rows.first().click();
  await heading(page, 'قورمه‌سبزی').waitFor();

  await page.getByRole('group', { name: 'برای چند نفر' }).getByRole('button', { name: 'یکی بیشتر' }).click();
  await page.getByText('۶۲۵ گرم').waitFor();
  await page.getByRole('button', { name: 'چلوی زعفرانی' }).click();
  await page.getByRole('link', { name: 'برای بعد بچین' }).click();
  await page.getByRole('group', { name: 'چلوی زعفرانی برای چند نفر' }).getByText('۵ نفر').waitFor();

  // The way back finds the list as it was left.
  await page.goBack();
  await heading(page, 'قورمه‌سبزی').waitFor();
  await page.getByRole('link', { name: 'بازگشت به غذاها' }).click();
  assert.equal(await page.getByLabel('جست‌وجو در رسپی‌ها').inputValue(), 'قورمه');
});

test('too late for a meal, the page says so and offers the first hour that works', { timeout: 60_000 }, async (t) => {
  const { page, url } = await startApp(t, { hash: `#/cook/new?dishes=ghormeh-sabzi.4&day=${addDays(today, -1)}&time=20:00` });
  await page.getByText('این ساعت گذشته است؛ ساعت دیگری انتخاب کنید.').waitFor();
  // Eleven hours of soaking and cooking never fit into the next half hour.
  const soon = new Date(now + 30 * 60_000);
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: TEHRAN, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(soon);
  await page.goto(`${url}/#/cook/new?dishes=ghormeh-sabzi.4&day=${localDay(soon.getTime(), TEHRAN)}&time=${time}`);
  await page.reload();
  await page.getByText('تا این ساعت همه چیز آماده نمی‌شود.').waitFor();
  await page.getByRole('button', { name: /^بگذار / }).click();
  await page.getByText('تا این ساعت همه چیز آماده نمی‌شود.').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: /^ثبت برنامه/ }).waitFor();
});
