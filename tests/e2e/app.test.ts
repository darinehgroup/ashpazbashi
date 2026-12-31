// The app as a whole: it opens without an account and without a network, keeps what is in it, and fits every screen.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import { launchBrowser } from '../helpers/browser.ts';
import { startKitchen } from '../helpers/kitchen.ts';
import { openApp, openPage, SETTINGS, startApp, stored } from '../helpers/pages.ts';
import { startSite } from '../helpers/site.ts';

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name, exact: true });
const composer = (page: Page) => page.getByRole('combobox', { name: 'افزودن به فهرست' });
const shopRow = (page: Page, name: string) => page.locator('li.item', { has: page.locator('h4', { hasText: name }) });
const background = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

async function addToList(page: Page, name: string) {
  await composer(page).fill(name);
  await composer(page).press('Enter');
  await shopRow(page, name).waitFor();
}

const focused = (page: Page) =>
  page.evaluate(() => {
    const element = document.activeElement!;
    return (element.getAttribute('aria-label') ?? (element as HTMLInputElement).labels?.[0]?.textContent ?? element.textContent)?.trim();
  });

test('it opens on today, asks for nothing, and keeps what is written down', async (t) => {
  const { page, url } = await startApp(t);
  await heading(page, 'امروز').waitFor();
  assert.equal(await page.locator('html').getAttribute('lang'), 'fa');
  assert.equal(await page.locator('html').getAttribute('dir'), 'rtl');
  assert.equal(await page.title(), 'امروز | آشپزباشی');
  assert.equal(await page.evaluate(() => document.fonts.check('16px "Vazirmatn Variable"', 'سبد')), true);
  assert.equal(await page.locator('input').count(), 0, 'no form stands before the app');
  const tabs = page.getByRole('navigation').getByRole('link');
  assert.deepEqual(await tabs.allTextContents(), ['امروز', 'غذاها', 'خرید', 'آشپزخانه']);
  assert.equal(await tabs.nth(0).getAttribute('aria-current'), 'page');

  await openPage(page, 'آشپزخانه');
  await page.getByText('هنوز قلمی در خانه ثبت نشده است').waitFor();
  assert.equal(await tabs.nth(3).getAttribute('aria-current'), 'page');
  await openPage(page, 'خرید');
  await addToList(page, 'شیر');
  await page.reload();
  await shopRow(page, 'شیر').waitFor();
  // Closed and opened again.
  const again = await page.context().newPage();
  await page.close();
  await again.goto(`${url}/#/home`);
  await again.locator('.zones').waitFor();
  await again.getByRole('group', { name: 'وضعیت شیر در خانه' }).waitFor();
});

test('once opened, it opens without a network too', async (t) => {
  const { page, site, url } = await startApp(t);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await openPage(page, 'خرید');
  await addToList(page, 'نان');
  await site.stop();
  await page.reload();
  await shopRow(page, 'نان').waitFor();
  // The parts that are loaded later are kept as well.
  await openPage(page, SETTINGS, 'پشتیبان');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'ساختن فایل پشتیبان' }).click();
  // Read to its end: a browser with one on its way takes half a minute to close.
  await (await download).path();
  assert.equal(page.url(), `${url}/#/settings/backup`);
});

test('two windows show the same kitchen', async (t) => {
  const { page, url } = await startApp(t, { hash: '#/shop' });
  const other = await page.context().newPage();
  await other.goto(`${url}/#/shop`);
  await composer(other).waitFor();
  await addToList(page, 'شیر');
  await shopRow(other, 'شیر').waitFor();
  await addToList(other, 'نان');
  await shopRow(page, 'نان').waitFor();
  const kitchen = await stored(page);
  assert.deepEqual(kitchen.getState().items.map(({ name }) => name).sort(), ['شیر', 'نان']);
});

test('where nothing can be kept, everything works and the page says so', async (t) => {
  const site = await startSite(t);
  const browser = await launchBrowser(t);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addInitScript(() => {
    IDBFactory.prototype.open = () => {
      throw new DOMException('not here', 'SecurityError');
    };
  });
  const page = await context.newPage();
  await page.goto(`${site.url}/#/shop`);
  await page.getByText('این مرورگر چیزی نگه نمی‌دارد').waitFor();
  await addToList(page, 'شیر');
});

test('a backup brings the kitchen to another device, without the key of the AI', async (t) => {
  const kitchen = startKitchen({ now: Date.now() });
  kitchen.store({ name: 'برنج', amount: 5, unit: 'kg' });
  kitchen.add('شیر');
  const account = { apiKey: 'a-secret-key' };
  const { page, browser, url } = await startApp(t, { tables: kitchen.getTables(), account });
  await openPage(page, SETTINGS, 'پشتیبان');
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'ساختن فایل پشتیبان' }).click();
  const download = await downloading;
  assert.match(download.suggestedFilename(), /^ashpazbashi-\d{4}-\d\d-\d\d\.json$/);
  const path = await download.path();
  assert.ok(!readFileSync(path, 'utf8').includes(account.apiKey));

  const phone = await openApp(browser, url, { hash: '#/shop' });
  await addToList(phone, 'نان');
  await openPage(phone, SETTINGS, 'پشتیبان');
  const picker = phone.locator('input[type=file]');
  await picker.setInputFiles({ name: 'photo.json', mimeType: 'application/json', buffer: Buffer.from('{"some":"thing"}') });
  await phone.getByText('این فایل، پشتیبان آشپزباشی نیست.').waitFor();

  await picker.setInputFiles(path);
  const dialog = phone.getByRole('dialog', { name: 'برگرداندن اطلاعات' });
  await dialog.getByText('۲ قلم، ۰ برنامه و ۰ رسپی خودتان').waitFor();
  await dialog.getByRole('button', { name: 'نه، بماند' }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.ok((await stored(phone)).item('نان'), 'nothing has changed yet');
  await picker.setInputFiles(path);
  await dialog.getByRole('button', { name: 'برگردان' }).click();
  await phone.locator('.toast').getByText('اطلاعات از فایل پشتیبان برگشت.').waitFor();
  await phone.reload();
  await openPage(phone, 'خرید');
  await shopRow(phone, 'شیر').waitFor();
  assert.equal(await shopRow(phone, 'نان').count(), 0);
  assert.equal((await stored(phone)).item('برنج')!.lots[0]!.amount, 5);
});

test('the hours of sleep are set, and stay', async (t) => {
  const { page } = await startApp(t);
  await openPage(page, SETTINGS, 'ساعت خواب');
  const time = (name: string) => page.getByRole('combobox', { name, exact: true });
  // A browser cannot be woken up, so it does not offer to remind.
  assert.equal(await page.getByRole('switch').count(), 0);
  await time('از').selectOption('22:00');
  await time('تا').selectOption('22:00');
  await page.getByText('ساعت خوابی حساب نمی‌شود').waitFor();
  await time('تا').selectOption('06:30');
  await page.reload();
  assert.equal(await time('از').inputValue(), '22:00');
  await page.getByRole('link', { name: /تنظیمات/ }).click();
  await page.getByText('خواب از ۲۲:۰۰ تا ۶:۳۰').waitFor();
  assert.match((await focused(page))!, /^ساعت خواب/, 'back on the row that led there');
});

test('light or dark follows the device until one is chosen', async (t) => {
  const { page } = await startApp(t, { colorScheme: 'dark', reducedMotion: 'reduce', hash: '#/settings' });
  const DARK = 'rgb(24, 17, 29)';
  const LIGHT = 'rgb(255, 255, 255)';
  const choice = page.getByRole('group', { name: 'پوسته‌ی ظاهری' });
  assert.equal(await choice.getByRole('radio', { name: 'مثل دستگاه' }).isChecked(), true);
  assert.equal(await background(page), DARK);
  await choice.getByText('روشن').click();
  assert.equal(await background(page), LIGHT);
  await page.reload();
  await choice.waitFor();
  assert.equal(await choice.getByRole('radio', { name: 'روشن' }).isChecked(), true);
  assert.equal(await background(page), LIGHT);
  await choice.getByText('مثل دستگاه').click();
  assert.equal(await background(page), DARK);
  await page.emulateMedia({ colorScheme: 'light' });
  // The page hears of it at its next frame.
  await page.waitForFunction((light) => getComputedStyle(document.body).backgroundColor === light, LIGHT);
});

test('the way around with the keyboard only', async (t) => {
  const { page, url } = await startApp(t, { account: { apiKey: 'key' } });
  const tabTo = async (name: string) => {
    for (let i = 0; i < 20; i++) {
      await page.keyboard.press('Tab');
      if ((await focused(page)) === name) return;
    }
    assert.fail(`Tab never reached ${name}`);
  };
  await tabTo('رفتن به محتوای صفحه');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'content');
  assert.equal(page.url(), `${url}/#/`, 'the address belongs to the router');
  await page.keyboard.press('Shift+Tab');
  assert.equal(await focused(page), 'تنظیمات');
  await page.keyboard.press('Enter');
  await heading(page, 'تنظیمات').waitFor();
  assert.equal(await focused(page), 'تنظیمات');
  await page.keyboard.press('Tab');
  assert.match((await focused(page))!, /^هوش مصنوعی/);
  await page.keyboard.press('Enter');
  await heading(page, 'هوش مصنوعی').waitFor();

  await tabTo('قطع کردن و پاک کردن کلید');
  await page.keyboard.press('Enter');
  assert.equal(await focused(page), 'بماند');
  // The focus stays inside the dialog.
  await page.keyboard.press('Tab');
  assert.equal(await focused(page), 'پاک شود');
  await page.keyboard.press('Tab');
  assert.equal(await focused(page), 'بماند');
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  assert.equal(await focused(page), 'قطع کردن و پاک کردن کلید');
});

test('every page fits small and wide screens and large text, with targets for a finger', { timeout: 120_000 }, async (t) => {
  const now = Date.now();
  const kitchen = startKitchen({ now });
  const today = kitchen.today();
  const long = 'دستمال کاغذی آشپزخانه‌ی سه‌لایه‌ی بسیار نرم';
  kitchen.store(
    { name: 'برنج', amount: 5, unit: 'kg' },
    { name: 'گوشت خورشتی', amount: 1, unit: 'kg', place: 'freezer' },
    { name: 'گوشت خورشتی', amount: 300, unit: 'g', place: 'fridge', expiresOn: today },
  );
  kitchen.add(long, { quantity: 'دو بسته‌ی بزرگ', note: 'ن'.repeat(80) });
  kitchen.add('شیر');
  kitchen.buy(kitchen.item('شیر')!);
  const plan = kitchen.savePlan({ dishes: [{ recipeId: 'ghormeh-sabzi', servings: 6 }], day: startKitchen({ now: now + 2 * 86_400_000 }).today(), time: '20:00' });
  const paths: [path: string, ready: string][] = [
    ['#/', '.hero-dish'],
    ['#/shop', 'li.item'],
    ['#/home', '.lots'],
    ['#/home/add', '.photo-buttons'],
    [`#/home/item/${kitchen.item('برنج')!.id}`, '.lot-actions'],
    ['#/cook', '.recipe-row'],
    ['#/cook/recipe/ghormeh-sabzi', '.recipe-steps'],
    ['#/cook/new?dishes=ghormeh-sabzi.6,chelo.6', '.timeline'],
    [`#/cook/plan/${plan.id}`, '.timeline'],
    [`#/cook/plan/${plan.id}/start`, '.stove-text'],
    ['#/cook/write', '.save-bar'],
    ['#/settings', '.appearance'],
    ['#/settings/ai', '.guide'],
    ['#/settings/reminders', '.when'],
    ['#/settings/backup', '.settings-part'],
    ['#/settings/history', 'li.event'],
  ];
  const site = await startSite(t);
  const browser = await launchBrowser(t);
  const looks = [{ width: 320, zoom: 1 }, { width: 390, zoom: 2 }, { width: 1280, zoom: 1 }];
  const wrong: string[] = [];
  await Promise.all(
    looks.map(async ({ width, zoom }) => {
      const page = await openApp(browser, site.url, { tables: kitchen.getTables(), account: { apiKey: 'key' }, viewport: { width, height: 800 } });
      for (const [path, ready] of paths) {
        await page.goto(`${site.url}/${path}`);
        await page.locator(ready).first().waitFor();
        await page.evaluate((size) => (document.documentElement.style.fontSize = size), `${zoom * 100}%`);
        const { extra, small } = await page.evaluate(() => {
          // A link in the middle of a sentence is as high as its line, and a buy button reaches over its whole row.
          const targets = [...document.querySelectorAll<HTMLElement>('main :is(a, button, select, summary, label.button)')];
          const low = targets.filter((element) => {
            const { width, height } = element.getBoundingClientRect();
            return width > 0 && height < 43.5 && !element.closest('p, .guide, .buy-button');
          });
          const { scrollWidth, clientWidth } = document.documentElement;
          return { extra: scrollWidth - clientWidth, small: low.map((element) => element.textContent) };
        });
        if (extra > 0) wrong.push(`${path} is ${extra}px too wide at ${width}px, text at ${zoom * 100}%`);
        if (small.length) wrong.push(`${path} at ${width}px has small targets: ${small.join(' | ')}`);
      }
    }),
  );
  assert.deepEqual(wrong, []);
});

test('the tabs move to a column on the right at exactly 900px', async (t) => {
  const { page } = await startApp(t, { viewport: { width: 899, height: 800 } });
  const nav = page.getByRole('navigation');
  const bottom = (await nav.boundingBox())!;
  // A bar that floats a little above the end of the screen, in the middle.
  assert.ok(bottom.width <= 374 && Math.abs(bottom.x + bottom.width / 2 - 899 / 2) <= 1);
  assert.equal(Math.round(bottom.y + bottom.height), 788);
  assert.ok(bottom.height >= 72);

  await page.setViewportSize({ width: 900, height: 800 });
  const side = (await nav.boundingBox())!;
  assert.equal(side.width, 248);
  const content = (await page.getByRole('main').boundingBox())!;
  assert.ok(side.x >= content.x + content.width, 'the tabs are to the right of the content');
});
