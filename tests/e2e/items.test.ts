// The shopping list and the shelves: buying, taking back, and the small menus.
import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import type { Page } from 'playwright-core';
import { DAY } from '../../core/time.ts';
import { installClock } from '../helpers/browser.ts';
import { startKitchen } from '../helpers/kitchen.ts';
import { openPage, SETTINGS, startApp, stored } from '../helpers/pages.ts';

/** The page of a kitchen that has these items on the list. */
async function open(t: TestContext, hash: string, ...names: string[]) {
  const kitchen = startKitchen({ now: Date.now() });
  for (const name of names) kitchen.add(name);
  const { page, url } = await startApp(t, { tables: kitchen.getTables(), hash });
  const toast = page.locator('.toast');
  return {
    page,
    url,
    toast,
    row: (name: string) => page.locator('li.item', { has: page.locator('h4', { hasText: name }) }),
    buy: (name: string) => page.getByRole('button', { name: `خریدم، ${name}` }),
    stock: (name: string) => page.getByRole('group', { name: `وضعیت ${name} در خانه` }),
    undo: toast.getByRole('button', { name: 'برگردان' }),
  };
}

const active = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent);

test('the whole way of an item: on the list, bought, at home, used up, and on the list again', async (t) => {
  const { page, toast, row, buy, stock, undo } = await open(t, '#/shop');
  const box = page.getByRole('combobox', { name: 'افزودن به فهرست' });
  await box.fill('شیر');
  await box.press('Enter');
  await buy('شیر').click();
  await toast.getByText('شیر خریده شد').waitFor();
  await row('شیر').waitFor({ state: 'detached' });
  await undo.click();
  await toast.getByText('خرید شیر برگردانده شد').waitFor();
  await buy('شیر').click();
  await page.locator('li.recent-item', { hasText: 'شیر' }).waitFor();

  await openPage(page, 'آشپزخانه');
  await stock('شیر').locator('[aria-pressed=true]', { hasText: 'داریم' }).waitFor();
  await stock('شیر').getByRole('button', { name: 'تمام شد' }).click();
  await toast.getByText('شیر: تمام شد، به فهرست خرید رفت').waitFor();
  await openPage(page, 'خرید');
  await row('شیر').waitFor();
  // The same name written differently is the same item.
  await box.fill(' شير ');
  await box.press('Enter');
  await toast.getByText('شیر از قبل در فهرست است').waitFor();
  assert.equal(await page.locator('li.item').count(), 1);

  await openPage(page, SETTINGS, 'تاریخچه');
  assert.deepEqual(await page.locator('li.event p:not(.voided-by)').allTextContents(), [
    'شیر: تمام شده؛ به فهرست خرید رفت.',
    'شیر خریده شد.',
    'خرید شیر برگردانده شد.',
    'شیر خریده شد.',
    'شیر به فهرست اضافه شد.',
  ]);
});

test('an undo that comes too late says why, and changes nothing', async (t) => {
  const { page, toast, buy } = await open(t, '#/shop', 'شیر');
  await installClock(page);
  // The kitchen takes the clock that it finds when it starts.
  await page.reload();
  await buy('شیر').click();
  // The message of the buy lies over the row for a few seconds.
  await page.clock.runFor(15_000);
  await toast.waitFor({ state: 'detached' });
  await page.clock.setSystemTime(Date.now() + DAY + 60_000);
  await page.getByRole('button', { name: 'خرید شیر را برگردان' }).click();
  await toast.getByText('بیش از ۲۴ ساعت از این خرید گذشته است').waitFor();
  assert.equal((await stored(page)).item('شیر')!.wanted, false);
});

test('the message of a change at home lasts six seconds, and longer while its undo has the focus', async (t) => {
  const { page, toast, stock, undo } = await open(t, '#/home', 'شیر');
  await installClock(page);
  await page.clock.pauseAt(Date.now() + 60_000);
  await stock('شیر').getByRole('button', { name: 'داریم' }).click();
  await toast.waitFor();
  // The keyboard did not do it, so nothing moves the focus or offers a jump.
  assert.equal(await page.getByRole('button', { name: 'رفتن به پیام اخیر' }).count(), 0);
  await page.mouse.move(0, 0);
  await page.clock.runFor(5900);
  assert.equal(await toast.count(), 1);
  await page.clock.runFor(200);
  assert.equal(await toast.count(), 0);

  await stock('شیر').getByRole('button', { name: 'تمام شد' }).press('Enter');
  await undo.focus();
  await page.clock.runFor(30_000);
  await undo.press('Enter');
  await toast.getByText('تغییر وضعیت شیر برگردانده شد').waitFor();
  assert.equal(await stock('شیر').getByRole('button', { name: 'داریم' }).getAttribute('aria-pressed'), 'true');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-pressed')), 'true');
});

test('the row menu and «از خانه بردار» work with the keyboard', async (t) => {
  const { page, toast, undo } = await open(t, '#/home', 'شیر', 'ماست');
  const toggle = page.getByRole('button', { name: 'گزینه‌های شیر' });
  const action = page.getByRole('button', { name: 'شیر را از خانه بردار' });
  await toggle.press('Enter');
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  await page.keyboard.press('Tab');
  assert.equal(await active(page), 'شیر را از خانه بردار');
  await page.keyboard.press('Escape');
  assert.equal(await action.count(), 0);
  assert.equal(await active(page), 'گزینه‌های شیر');

  // A press elsewhere closes it too.
  await toggle.click();
  await page.getByRole('heading', { level: 1 }).click();
  assert.equal(await action.count(), 0);

  await toggle.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await toast.getByText('شیر از خانه و فهرست خرید برداشته شد').waitFor();
  assert.equal(await page.locator('li.home-item').count(), 1);
  await undo.click();
  await toast.getByText('شیر به خانه برگشت').waitFor();
  assert.equal(await page.locator('li.home-item').count(), 2);
});

test('the history grows by pages, with one heading for each day', async (t) => {
  const now = Date.now();
  const kitchen = startKitchen({ now: now - DAY });
  for (let i = 0; i < 55; i++) {
    if (i === 3) kitchen.clock.time = now;
    kitchen.add(`قلم ${i}`);
  }
  const { page } = await startApp(t, { tables: kitchen.getTables(), hash: '#/settings/history' });
  const events = page.locator('li.event');
  await events.nth(49).waitFor();
  assert.equal(await events.count(), 50);
  assert.equal(await page.locator('h2.day').count(), 1);
  const more = page.getByRole('button', { name: 'نمایش بیشتر' });
  await more.click();
  await events.nth(54).waitFor();
  assert.equal(await page.locator('h2.day').count(), 2);
  assert.equal(await more.count(), 0);
  // The focus is on the first of the new events.
  assert.match((await active(page))!, /قلم 4 به/);

  // Arrow keys move between the two filters.
  await page.getByRole('radio', { name: 'همه' }).focus();
  await page.keyboard.press('ArrowLeft');
  await page.getByText('هنوز خریدی ثبت نشده است').waitFor();
});

test('the row menus stay inside the window, also where a long title wraps', { timeout: 60_000 }, async (t) => {
  const { page, url } = await open(t, '#/shop', 'شیر', 'دستمال کاغذی آشپزخانه‌ی سه‌لایه');
  const outside: string[] = [];
  for (const [hash, list] of [['#/shop', 'li.item'], ['#/home', 'li.home-item']] as const) {
    await page.goto(`${url}/${hash}`);
    await page.locator(list).first().waitFor();
    for (const fontSize of ['16px', '24px', '32px']) {
      await page.evaluate((size) => (document.documentElement.style.fontSize = size), fontSize);
      for (const width of [320, 360, 390, 480, 560, 580, 600, 700, 900, 1024, 1280]) {
        await page.setViewportSize({ width, height: 844 });
        for (const toggle of await page.getByRole('button', { name: /^گزینه‌های/ }).all()) {
          await toggle.press('Enter');
          const box = (await page.locator('.row-menu-panel').boundingBox())!;
          if (box.x < 0 || box.x + box.width > width) {
            outside.push(`${hash} ${width}px ${fontSize}: ${Math.round(box.x)}..${Math.round(box.x + box.width)}`);
          }
          await toggle.press('Escape');
        }
      }
    }
  }
  assert.deepEqual(outside, []);
});
