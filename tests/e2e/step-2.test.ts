// Step 2 from the outside: the real program in its own process, met through the installed Chromium.
// The numbers are the points that the step has to prove. Needs `npm run build`.
import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { type AddressInfo, createServer } from 'node:net';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import type { Locator, Page } from 'playwright-core';
import { launchBrowser } from '../helpers/browser.ts';
import { tempDir } from '../helpers/server.ts';

const ROOT = join(import.meta.dirname, '../..');
const INJECTION = '<img src=x onerror=alert(1)>';

async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}

async function startProgram(t: TestContext) {
  const port = await freePort();
  const child: ChildProcess = spawn(process.execPath, ['server/main.ts'], {
    cwd: ROOT,
    env: { PATH: process.env.PATH, PORT: String(port), DATA_DIR: tempDir(t) },
  });
  t.after(() => void child.kill('SIGKILL'));
  let stdout = '';
  child.stdout!.on('data', (chunk) => (stdout += chunk));
  child.stderr!.resume();
  const url = `http://localhost:${port}`;
  for (let i = 0; !(await fetch(`${url}/api/health`).then((r) => r.ok, () => false)); i++) {
    if (i > 200 || child.exitCode !== null) assert.fail('the server did not start');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return { url, link: stdout.match(/http\S+\/#\/setup\/\S+/)![0] };
}

const exactly = (text: string) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);

/** The row of one item, in the list that the selector names. */
const row = (page: Page, selector: string, name: string) =>
  page.locator(selector).filter({ has: page.locator('h3 > bdi', { hasText: exactly(name) }) });
const shopRow = (page: Page, name: string) => row(page, 'li.item', name);
const homeRow = (page: Page, name: string) => row(page, 'li.home-item', name);
const recentRow = (page: Page, name: string) => row(page, 'li.recent-item', name);
const group = (page: Page, title: string) => page.getByRole('region', { name: new RegExp(`^${title}`) });

const addBox = (page: Page) => page.getByRole('combobox', { name: 'افزودن به فهرست' });
/** Opens a tab and waits for it; the address changes a moment before the screen does. */
async function open(page: Page, name: string) {
  await page.getByRole('navigation').getByRole('link', { name }).click();
  await page.getByRole('heading', { level: 1, name }).waitFor();
}
const toast = (page: Page) => page.locator('.toast');
const toastUndo = (page: Page) => toast(page).getByRole('button', { name: 'برگردان' });
const buy = (page: Page, name: string) => page.getByRole('button', { name: `خریدم، ${name}`, exact: true });
const stock = (page: Page, name: string, label: string) =>
  page.getByRole('group', { name: `وضعیت ${name} در خانه` }).getByRole('button', { name: label });

async function type(page: Page, text: string) {
  await addBox(page).fill(text);
  await addBox(page).press('Enter');
}

const busy = new WeakMap<Page, Set<unknown>>();

/** Keeps the API requests of a page that have no answer yet. */
function trackRequests(page: Page) {
  const open = new Set<unknown>();
  busy.set(page, open);
  page.on('request', (request) => request.url().includes('/api/') && open.add(request));
  page.on('requestfinished', (request) => open.delete(request));
  page.on('requestfailed', (request) => open.delete(request));
}

/** Waits until the server has taken everything, so a reload shows what it has. */
async function settled(page: Page) {
  // Two quiet looks: the next change of the queue starts right after an answer.
  for (let quiet = 0, i = 0; quiet < 2; i++) {
    assert.ok(i < 100, 'the requests never ended');
    await page.waitForTimeout(100);
    quiet = busy.get(page)!.size === 0 ? quiet + 1 : 0;
  }
}

async function noSidewaysScroll(page: Page, where: string) {
  const extra = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.equal(extra, 0, `horizontal scroll: ${where}`);
}

/** Every part of the element is inside the width of the window. */
async function inside(locator: Locator, width: number, what: string) {
  const box = (await locator.boundingBox())!;
  assert.ok(box.x >= 0 && box.x + box.width <= width + 0.5, `${what} is outside the window`);
}

async function tabTo(page: Page, name: string) {
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab');
    const focused = await page.evaluate(() => {
      const element = document.activeElement as HTMLInputElement;
      return (element.ariaLabel ?? element.labels?.[0]?.textContent ?? element.textContent ?? '').trim();
    });
    if (focused === name) return;
  }
  assert.fail(`Tab never reached "${name}"`);
}

test('step 2: the shopping list, the state of the home and the history', { timeout: 240_000 }, async (t) => {
  const program = await startProgram(t);
  const browser = await launchBrowser(t);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  trackRequests(page);
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => {
    // Chromium logs the expected 401 of a signed-out device as an error.
    const expected = message.text().startsWith('Failed to load resource') && message.text().includes('401');
    if (message.type() === 'error' && !expected) problems.push(message.text());
  });
  page.on('dialog', (dialog) => (problems.push(`dialog: ${dialog.message()}`), void dialog.dismiss()));
  page.on('request', (request) => !request.url().startsWith(program.url) && problems.push(`foreign: ${request.url()}`));

  await page.goto(program.link);
  await page.getByLabel('نام خانه').fill('خانه‌ی ما');
  await page.getByLabel('نام شما').fill('مریم');
  await page.getByRole('button', { name: 'ساختن خانه' }).click();

  // 1) An empty list offers four names; one tap adds one.
  await page.getByText('فهرست خرید خالی است').waitFor();
  assert.deepEqual(await page.locator('.starters button').allTextContents(), ['شیر', 'نان', 'تخم‌مرغ', 'برنج']);
  await page.getByRole('button', { name: 'نان', exact: true }).click();
  await shopRow(page, 'نان').getByText('تمام شده').waitFor();
  await shopRow(page, 'نان').getByText('مریم اضافه کرد').waitFor();

  // 2) Three spellings make one row.
  for (const spelling of ['شير', 'شیر', ' شیر ']) await type(page, spelling);
  await toast(page).getByText('شیر از قبل در فهرست است').waitFor();
  await settled(page);
  assert.equal(await shopRow(page, 'شیر').count(), 1);
  assert.equal(await page.locator('li.item').count(), 2);
  assert.equal(await addBox(page).inputValue(), '');
  assert.ok(await addBox(page).evaluate((box) => box === document.activeElement), 'the focus stays in the box');

  // 3) Details, and a one-off purchase.
  const details = page.getByRole('button', { name: 'جزئیات' });
  await details.click();
  await addBox(page).fill('ماست');
  await page.getByLabel('مقدار').fill('۲ سطل');
  await page.getByLabel('یادداشت').fill('کم‌چرب');
  await addBox(page).press('Enter');
  await shopRow(page, 'ماست').getByText('۲ سطل').waitFor();
  await shopRow(page, 'ماست').getByText('کم‌چرب').waitFor();
  assert.equal(await details.getAttribute('aria-expanded'), 'false');
  await details.click();
  assert.equal(await page.getByLabel('مقدار').inputValue(), '');
  await page.getByRole('switch', { name: 'در خانه پیگیری شود' }).click();
  await page.getByText('این خرید موردی است و در خانه ثبت نمی‌شود.').waitFor();
  await type(page, 'هدیه‌ی تولد');
  await shopRow(page, 'هدیه‌ی تولد').waitFor();
  assert.equal(await shopRow(page, 'هدیه‌ی تولد').locator('.status').count(), 0);
  await details.click();
  assert.equal(await page.getByRole('switch').isChecked(), true);
  await details.click();
  await open(page, 'خانه');
  await homeRow(page, 'ماست').waitFor();
  assert.equal(await homeRow(page, 'هدیه‌ی تولد').count(), 0);

  // 4) Bought: off the list, into the recent purchases, and in stock at home.
  await open(page, 'خرید');
  await buy(page, 'شیر').click();
  await toast(page).getByText('شیر خریده شد').waitFor();
  await recentRow(page, 'شیر').getByText('مریم').waitFor();
  assert.equal(await shopRow(page, 'شیر').count(), 0);
  await settled(page);
  await open(page, 'خانه');
  await group(page, 'داریم').locator('h3 > bdi', { hasText: exactly('شیر') }).waitFor();

  // 5) Out of it again, and still so after a reload.
  await stock(page, 'شیر', 'تمام شد').click();
  await toast(page).getByText('شیر: تمام شد، به فهرست خرید رفت').waitFor();
  await group(page, 'تمام شده').locator('h3 > bdi', { hasText: exactly('شیر') }).waitFor();
  await homeRow(page, 'شیر').getByText('در فهرست خرید').waitFor();
  await open(page, 'خرید');
  await shopRow(page, 'شیر').getByText('تمام شده').waitFor();
  await settled(page);
  await page.reload();
  await shopRow(page, 'شیر').getByText('تمام شده').waitFor();

  // 6) Running low, then in stock: no purchase is recorded; the message undoes it.
  await open(page, 'خانه');
  await stock(page, 'شیر', 'رو به اتمام').click();
  assert.equal(await stock(page, 'شیر', 'رو به اتمام').getAttribute('aria-pressed'), 'true');
  await stock(page, 'شیر', 'داریم').click();
  await toast(page).getByText('شیر: داریم، از فهرست برداشته شد').waitFor();
  await open(page, 'خرید');
  assert.equal(await shopRow(page, 'شیر').count(), 0);
  assert.equal(await recentRow(page, 'شیر').count(), 1);
  await toastUndo(page).click();
  await shopRow(page, 'شیر').getByText('رو به اتمام').waitFor();
  await toast(page).getByText('تغییر وضعیت شیر برگردانده شد').waitFor();

  // 7) Bought, then undone from the recent purchases.
  await settled(page);
  await buy(page, 'شیر').click();
  await recentRow(page, 'شیر').nth(1).waitFor();
  await settled(page);
  await recentRow(page, 'شیر').first().getByRole('button', { name: 'خرید شیر را برگردان' }).click();
  await shopRow(page, 'شیر').getByText('رو به اتمام').waitFor();
  await toast(page).getByText('خرید شیر برگردانده شد').waitFor();
  await settled(page);
  assert.equal(await recentRow(page, 'شیر').count(), 1);

  // 8) Removed from the list, and back.
  await page.getByRole('button', { name: 'گزینه‌های هدیه‌ی تولد' }).click();
  await page.getByRole('button', { name: 'هدیه‌ی تولد را از فهرست بردار' }).click();
  await toast(page).getByText('هدیه‌ی تولد از فهرست برداشته شد').waitFor();
  assert.equal(await shopRow(page, 'هدیه‌ی تولد').count(), 0);
  await toastUndo(page).click();
  await shopRow(page, 'هدیه‌ی تولد').waitFor();

  // 9) Three purchases of milk in the history, and the undone one set apart.
  for (let i = 0; i < 3; i++) {
    await open(page, 'خانه');
    await stock(page, 'شیر', 'تمام شد').click();
    await open(page, 'خرید');
    await buy(page, 'شیر').click();
    await settled(page);
  }
  const before = Date.now();
  await open(page, 'بیشتر');
  await page.getByRole('link', { name: 'تاریخچه' }).click();
  await page.getByRole('heading', { level: 1, name: 'تاریخچه' }).waitFor();
  await page.getByText('خریدها', { exact: true }).click();
  const purchases = page.locator('li.event').filter({ hasText: 'مریم شیر را خرید' });
  await purchases.nth(3).waitFor();
  assert.equal(await purchases.filter({ hasNotText: 'باطل شد' }).count(), 4); // scenario 4 and these three
  assert.equal(await purchases.filter({ hasText: 'باطل شد' }).count(), 1);
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('fa-IR-u-ca-persian', { timeZone: 'Asia/Tehran', ...options }).format(before);
  const day = await page.locator('h2.day').first().textContent();
  for (const part of [{ weekday: 'long' }, { day: 'numeric' }, { month: 'long' }, { year: 'numeric' }] as const) {
    assert.ok(day!.includes(format(part).replace(/[^\p{L}\p{N}‌]/gu, '')), `${day} has ${format(part)}`);
  }
  const newest = purchases.first().locator('time');
  const at = new Date((await newest.getAttribute('datetime'))!);
  assert.ok(Math.abs(at.getTime() - before) < 60_000);
  assert.equal(
    await newest.textContent(),
    new Intl.DateTimeFormat('fa-IR', { timeZone: 'Asia/Tehran', hour: '2-digit', minute: '2-digit' }).format(at),
  );
  // Back to "more", with the focus where it was.
  await page.getByRole('link', { name: 'بازگشت به بیشتر' }).click();
  await page.getByRole('link', { name: 'تاریخچه' }).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'تاریخچه');

  // 10) A name that looks like HTML is only text.
  await open(page, 'خرید');
  await type(page, INJECTION);
  await shopRow(page, INJECTION).waitFor();
  await settled(page);
  assert.equal(await page.locator('main img').count(), 0);
  await open(page, 'خانه');
  await homeRow(page, INJECTION).waitFor();
  assert.equal(await page.locator('main img').count(), 0);

  // 11) Search, and adding what was not found.
  const search = page.getByLabel('جست‌وجو در خانه');
  await search.fill('ماس');
  await homeRow(page, 'ماست').waitFor();
  assert.equal(await page.locator('li.home-item').count(), 1);
  await search.fill('زعفران');
  await page.getByText('چیزی با این نام نیست').first().waitFor();
  await page.getByRole('button', { name: 'افزودن «زعفران» به فهرست خرید' }).click();
  await homeRow(page, 'زعفران').getByText('در فهرست خرید').waitFor();
  await page.getByRole('button', { name: 'پاک کردن' }).click();
  await open(page, 'خرید');
  await shopRow(page, 'زعفران').waitFor();

  // 12) A suggestion, chosen with the keyboard. Milk was bought last, so it is not on the list.
  assert.equal(await shopRow(page, 'شیر').count(), 0);
  await addBox(page).fill('شی');
  await page.getByRole('option', { name: /^شیر/ }).waitFor();
  await addBox(page).press('Escape');
  assert.equal(await page.getByRole('option').count(), 0);
  assert.equal(await addBox(page).inputValue(), 'شی');
  await addBox(page).press('ArrowDown');
  await addBox(page).press('ArrowDown');
  await addBox(page).press('Enter');
  await shopRow(page, 'شیر').waitFor();
  assert.equal(await shopRow(page, 'شی').count(), 0);

  // 13) Three widths, a long name, and the keyboard alone.
  const long = 'ب'.repeat(60);
  await type(page, long);
  await shopRow(page, long).waitFor();
  await settled(page);
  for (const [width, height, name] of [[320, 640, 'چای'], [390, 844, 'قند'], [1280, 800, 'نمک']] as const) {
    await page.setViewportSize({ width, height });
    await page.reload();
    await shopRow(page, long).waitFor();
    await noSidewaysScroll(page, `shop ${width}`);
    await inside(buy(page, long), width, `buy button at ${width}`);
    await inside(shopRow(page, long), width, `long row at ${width}`);

    // Add, then buy.
    await tabTo(page, 'افزودن به فهرست');
    await page.keyboard.type(name);
    await page.keyboard.press('Enter');
    await shopRow(page, name).waitFor();
    await tabTo(page, `خریدم، ${name}`);
    await page.keyboard.press('Enter');
    await toast(page).getByText(`${name} خریده شد`).waitFor();
    await settled(page);
    // The focus moves on to the next item, with a short way to the message.
    assert.match((await page.evaluate(() => document.activeElement?.getAttribute('aria-label')))!, /^خریدم، /);
    await tabTo(page, 'رفتن به پیام اخیر');
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'برگردان');

    await tabTo(page, 'خانه');
    await page.keyboard.press('Enter');
    await homeRow(page, long).waitFor();
    await noSidewaysScroll(page, `home ${width}`);
    await inside(stock(page, long, 'داریم'), width, `stock button at ${width}`);
    await inside(stock(page, long, 'تمام شد'), width, `stock button at ${width}`);
    await stock(page, name, 'داریم').focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await group(page, 'تمام شده').locator('h3 > bdi', { hasText: exactly(name) }).waitFor();
    // The focus follows the item to its new group.
    const focused = await page.evaluate(() => document.activeElement?.closest('li')?.querySelector('h3 bdi')?.textContent);
    assert.equal(focused, name);
    assert.equal(await stock(page, name, 'تمام شد').getAttribute('aria-pressed'), 'true');

    await open(page, 'بیشتر');
    await page.getByRole('link', { name: 'تاریخچه' }).click();
    await page.locator('li.event').first().waitFor();
    await noSidewaysScroll(page, `history ${width}`);
    await open(page, 'خرید');
  }

  assert.deepEqual(problems, []);
});
