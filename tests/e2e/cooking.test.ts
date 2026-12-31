// The page of today, the cook in the middle of the bar, cooking step by step with its timers, and light or
// dark, as a member meets them in the browser. Needs `npm run build`.
import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import type { BrowserContextOptions, Page } from 'playwright-core';
import type { Plan } from '../../core/api.ts';
import { localDay } from '../../core/quiet.ts';
import { addDays } from '../../core/time.ts';
import { installClock, launchBrowser } from '../helpers/browser.ts';
import { type Kitchen, startKitchen, TEHRAN } from '../helpers/kitchen.ts';
import { openPage } from '../helpers/pages.ts';

const now = Date.now();
const today = localDay(now, TEHRAN);
const MINUTE = 60_000;

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name, exact: true });
const next = (page: Page) => page.locator('.stove-foot .button-basil');
const step = (page: Page) => page.locator('.stove-text');

async function start(t: TestContext, options: BrowserContextOptions = {}): Promise<{ kitchen: Kitchen; page: Page; url: string }> {
  const kitchen = await startKitchen(t, { now });
  const browser = await launchBrowser(t);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'fa-IR', serviceWorkers: 'block', ...options });
  const [name, value] = kitchen.maryam.split('=') as [string, string];
  await context.addCookies([{ name, value, url: kitchen.server.url }]);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(String(error)));
  // The server stops before the page does, which then looks for it.
  page.on('console', (message) => message.type() === 'error' && !/ERR_CONNECTION_REFUSED/.test(message.text()) && problems.push(message.text()));
  t.after(() => assert.deepEqual(problems, []));
  return { kitchen, page, url: kitchen.server.url };
}

test('today shows an idea that saves what spoils first, and leads into the recipes', { timeout: 60_000 }, async (t) => {
  const { kitchen, page, url } = await start(t);
  await kitchen.putAway({ name: 'اسفناج', amount: 500, unit: 'g', expiresOn: addDays(today, 1) });
  await page.goto(url);
  await page.getByText(/^(صبح|ظهر|عصر|شب) بخیر مریم!$/).waitFor();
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
  const { page, url } = await start(t);
  await page.goto(url);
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
  const { page, url } = await start(t);
  await page.goto(`${url}/#/cook/recipe/ghormeh-sabzi`);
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
  const { kitchen, page, url } = await start(t);
  await kitchen.putAway({ name: 'برنج', amount: 5, unit: 'kg' });
  const dishes = [
    { recipeId: 'kateh', servings: 4 },
    { recipeId: 'salad-shirazi', servings: 4 },
  ];
  const plan = await kitchen.plan({ dishes, day: addDays(today, 1), time: '20:00' });
  await page.goto(`${url}/#/cook/plan/${plan.id}`);
  await page.getByRole('link', { name: 'شروع پخت طبق خط زمانی' }).click();
  const tabs = page.getByRole('group', { name: 'غذاهای این سفره' }).getByRole('button');
  assert.equal(await tabs.count(), 2);

  const before = await step(page).textContent();
  await next(page).click();
  const isTicked = async () => (await kitchen.get<Plan>(`/api/plans/${plan.id}`)).tasks.filter(({ doneAt }) => doneAt !== null).length;
  await assert.doesNotReject(async () => {
    for (let i = 0; i < 40 && (await isTicked()) === 0; i++) await page.waitForTimeout(50);
    assert.equal(await isTicked(), 1);
  });
  // Opened again it goes on where it was.
  await page.reload();
  await step(page).waitFor();
  assert.notEqual(await step(page).textContent(), before);

  const party = page.getByRole('heading', { name: 'نوش جان!' });
  for (let i = 0; i < plan.tasks.length + 2 && !(await party.isVisible()); i++) await next(page).click();
  await party.waitFor();
  await page.getByRole('button', { name: 'پخته شد؛ از موجودی کم کن' }).click();
  await heading(page, 'امروز').waitFor();
  assert.equal((await kitchen.get<Plan>(`/api/plans/${plan.id}`)).status, 'cooked');
  assert.ok((await kitchen.item('برنج'))!.lots![0]!.amount! < 5);
});

test('light or dark is chosen on the page of the home, and stays after a reload', { timeout: 60_000 }, async (t) => {
  const { page, url } = await start(t, { colorScheme: 'light' });
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.goto(`${url}/#/more`);
  const choice = page.getByRole('group', { name: 'پوسته‌ی ظاهری' });
  assert.equal(await choice.getByRole('radio', { name: 'مثل دستگاه' }).isChecked(), true);
  assert.equal(await background(), 'rgb(255, 255, 255)');
  await choice.getByText('تیره').click();
  assert.equal(await background(), 'rgb(24, 17, 29)');
  await page.reload();
  await choice.waitFor();
  assert.equal(await choice.getByRole('radio', { name: 'تیره' }).isChecked(), true);
  assert.equal(await background(), 'rgb(24, 17, 29)');
  await choice.getByText('مثل دستگاه').click();
  assert.equal(await background(), 'rgb(255, 255, 255)');
});
