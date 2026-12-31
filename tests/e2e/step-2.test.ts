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
import { openPage } from '../helpers/pages.ts';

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
  page.locator(selector).filter({ has: page.locator('h3 > bdi, h4 > bdi', { hasText: exactly(name) }) });
const shopRow = (page: Page, name: string) => row(page, 'li.item', name);
const homeRow = (page: Page, name: string) => row(page, 'li.home-item', name);
const recentRow = (page: Page, name: string) => row(page, 'li.recent-item', name);

const addBox = (page: Page) => page.getByRole('combobox', { name: 'افزودن به فهرست' });
const open = openPage;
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
  // The live stream stays open for as long as the page does.
  page.on('request', (request) => /\/api\/(?!stream)/.test(request.url()) && open.add(request));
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

/** The whole name is readable: nothing of it is cut off, and it does not run under the buttons of its row. */
async function nameFits(item: Locator, button: Locator, what: string) {
  const title = item.locator('h3, h4');
  const name = (await title.locator('bdi').first().boundingBox())!;
  const outer = (await item.boundingBox())!;
  const other = (await button.boundingBox())!;
  assert.ok(name.x >= outer.x - 0.5 && name.x + name.width <= outer.x + outer.width + 0.5, `${what}: name leaves its row`);
  const apart =
    name.x + name.width <= other.x + 0.5 || other.x + other.width <= name.x + 0.5 ||
    name.y + name.height <= other.y + 0.5 || other.y + other.height <= name.y + 0.5;
  assert.ok(apart, `${what}: name and button overlap`);
  const cut = await title.evaluate((element) => {
    const style = getComputedStyle(element);
    return style.overflowX !== 'visible' && element.scrollWidth > element.clientWidth;
  });
  assert.equal(cut, false, `${what}: name is cut off`);
}

/** Every part of the element is inside the width of the window. */
async function inside(locator: Locator, width: number, what: string) {
  const box = (await locator.boundingBox())!;
  assert.ok(box.x >= 0 && box.x + box.width <= width + 0.5, `${what} is outside the window`);
}

async function tabTo(page: Page, name: string | RegExp) {
  for (let i = 0; i < 120; i++) {
    await page.keyboard.press('Tab');
    const focused = await page.evaluate(() => {
      const element = document.activeElement as HTMLInputElement;
      return (element.ariaLabel ?? element.labels?.[0]?.textContent ?? element.textContent ?? '').trim();
    });
    if (typeof name === 'string' ? focused === name : name.test(focused)) return;
  }
  assert.fail(`Tab never reached "${name}"`);
}

test('step 2: the shopping list, the state of the home and the history', { timeout: 240_000 }, async (t) => {
  const program = await startProgram(t);
  const browser = await launchBrowser(t);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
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
  await openPage(page, 'خرید');

  /** The card of an item in the kitchen while it has this state. */
  const STOCKS = { داریم: 'have', 'رو به اتمام': 'low', 'تمام شده': 'out' };
  const inGroup = (title: keyof typeof STOCKS, name: string) => row(page, `li.home-item[data-stock=${STOCKS[title]}]`, name);
  const timesOf = (name: string) =>
    recentRow(page, name).locator('time').evaluateAll((all) => all.map((time) => time.getAttribute('datetime')));

  await t.test('1. an empty list offers four names, and one tap adds one', async () => {
    await page.getByText('فهرست خرید خالی است').waitFor();
    assert.equal(await page.locator('li.item').count(), 0);
    assert.deepEqual(await page.locator('.starters button').allTextContents(), ['شیر', 'نان', 'تخم‌مرغ', 'برنج']);
    await page.getByRole('button', { name: 'نان', exact: true }).click();
    await shopRow(page, 'نان').getByText('تمام شده').waitFor();
  });

  await t.test('2. three spellings of milk make one row', async () => {
    await type(page, 'شير'); // with the Arabic yeh
    await shopRow(page, 'شیر').waitFor();
    await settled(page);
    for (const spelling of ['شیر', ' شیر ']) {
      await type(page, spelling);
      await toast(page).getByText('از قبل در فهرست است').waitFor();
      await settled(page);
      assert.equal(await shopRow(page, 'شیر').count(), 1);
      assert.equal(await page.locator('li.item').count(), 2);
    }
  });

  await t.test('3. details are shown, and an untracked item stays out of the home', async () => {
    const details = page.getByRole('button', { name: 'جزئیات' });
    await details.click();
    await addBox(page).fill('ماست');
    await page.getByLabel('مقدار').fill('۲ سطل');
    await page.getByLabel('یادداشت').fill('کم‌چرب');
    await addBox(page).press('Enter');
    await shopRow(page, 'ماست').getByText('۲ سطل', { exact: true }).waitFor();
    await shopRow(page, 'ماست').getByText('کم‌چرب', { exact: true }).waitFor();
    await details.click();
    await page.getByRole('switch', { name: 'در خانه پیگیری شود' }).click();
    await type(page, 'هدیه‌ی تولد');
    await shopRow(page, 'هدیه‌ی تولد').waitFor();
    await settled(page);
    await open(page, 'آشپزخانه');
    await homeRow(page, 'ماست').waitFor();
    assert.equal(await homeRow(page, 'هدیه‌ی تولد').count(), 0);
  });

  await t.test('4. a bought item leaves the list, with its buyer in the recent purchases', async () => {
    await open(page, 'خرید');
    await buy(page, 'شیر').click();
    await recentRow(page, 'شیر').getByText('مریم').waitFor();
    await settled(page);
    assert.equal(await shopRow(page, 'شیر').count(), 0);
    await open(page, 'آشپزخانه');
    await inGroup('داریم', 'شیر').waitFor();
  });

  await t.test('5. used up at home puts it on the list, also after a reload', async () => {
    await stock(page, 'شیر', 'تمام شد').click();
    for (const when of ['now', 'after a reload']) {
      await inGroup('تمام شده', 'شیر').waitFor();
      await open(page, 'خرید');
      await shopRow(page, 'شیر').getByText('تمام شده').waitFor();
      await settled(page);
      if (when === 'now') {
        await page.reload();
        await shopRow(page, 'شیر').getByText('تمام شده').waitFor();
      }
      await open(page, 'آشپزخانه');
    }
  });

  await t.test('6. in stock again takes it off the list without a purchase, and can be undone', async () => {
    await stock(page, 'شیر', 'رو به اتمام').click();
    await inGroup('رو به اتمام', 'شیر').waitFor();
    await stock(page, 'شیر', 'داریم').click();
    await inGroup('داریم', 'شیر').waitFor();
    await settled(page);
    await open(page, 'خرید');
    assert.equal(await shopRow(page, 'شیر').count(), 0);
    assert.equal(await recentRow(page, 'شیر').count(), 1, 'only the purchase of point 4');
    await toastUndo(page).click();
    await shopRow(page, 'شیر').getByText('رو به اتمام').waitFor();
    await settled(page);
    await shopRow(page, 'شیر').getByText('رو به اتمام').waitFor();
    assert.equal(await recentRow(page, 'شیر').count(), 1);
  });

  await t.test('7. a purchase undone from the recent ones brings the item back', async () => {
    const before = await timesOf('شیر');
    await buy(page, 'شیر').click();
    await recentRow(page, 'شیر').nth(1).waitFor();
    await settled(page);
    assert.equal(await shopRow(page, 'شیر').count(), 0);
    // The newest purchase is the first.
    await recentRow(page, 'شیر').first().getByRole('button', { name: 'برگردان' }).click();
    await shopRow(page, 'شیر').getByText('رو به اتمام').waitFor();
    await settled(page);
    await shopRow(page, 'شیر').getByText('رو به اتمام').waitFor();
    assert.deepEqual(await timesOf('شیر'), before);
  });

  await t.test('8. an item removed from the list can be brought back', async () => {
    await page.getByRole('button', { name: 'گزینه‌های هدیه‌ی تولد' }).click();
    await page.getByRole('button', { name: 'از فهرست بردار' }).click();
    await shopRow(page, 'هدیه‌ی تولد').waitFor({ state: 'detached' });
    await settled(page);
    assert.equal(await shopRow(page, 'هدیه‌ی تولد').count(), 0);
    await toastUndo(page).click();
    await shopRow(page, 'هدیه‌ی تولد').waitFor();
    await settled(page);
    assert.equal(await shopRow(page, 'هدیه‌ی تولد').count(), 1);
  });

  await t.test('9. the history has every purchase with buyer, time and day, the undone one apart', async () => {
    const bought: number[] = [];
    for (let i = 0; i < 3; i++) {
      await open(page, 'آشپزخانه');
      await stock(page, 'شیر', 'تمام شد').click();
      await open(page, 'خرید');
      bought.unshift(Date.now());
      await buy(page, 'شیر').click();
      await settled(page);
    }
    await open(page, 'خانه‌ی ما');
    await page.getByRole('link', { name: 'تاریخچه' }).click();
    await page.getByRole('heading', { level: 1, name: 'تاریخچه' }).waitFor();
    // Until this answer the list of the other filter may still be there.
    const filtered = page.waitForResponse((response) => response.url().includes('filter=purchases'));
    await page.getByText('خریدها', { exact: true }).click();
    await filtered;

    const inTehran = (options: Intl.DateTimeFormatOptions, at: number) =>
      new Intl.DateTimeFormat('fa-IR-u-ca-persian', { timeZone: 'Asia/Tehran', ...options }).format(at);
    const today = page.locator('section').filter({ has: page.locator('h2.day') }).first();
    const purchases = today.locator('li.event').filter({ hasText: 'مریم شیر را خرید' });
    await purchases.nth(4).waitFor();
    const valid = purchases.filter({ hasNotText: 'باطل شد' });
    assert.equal(await valid.count(), 4, 'point 4 and the three of now');
    assert.equal(await purchases.filter({ hasText: 'باطل شد' }).count(), 1, 'the purchase of point 7');

    const day = (await today.locator('h2.day').textContent())!;
    for (const part of [{ day: 'numeric' }, { month: 'long' }, { year: 'numeric' }] as const) {
      const wanted = inTehran(part, bought[0]!).match(/[\p{L}\p{N}]+/u)![0];
      assert.ok(day.includes(wanted), `"${day}" has no "${wanted}"`);
    }
    for (const [index, clicked] of bought.entries()) {
      const time = valid.nth(index).locator('time');
      const at = Date.parse((await time.getAttribute('datetime'))!);
      assert.ok(Math.abs(at - clicked) < 10_000, `purchase ${index} is ${at - clicked} ms off`);
      assert.equal(await time.textContent(), inTehran({ hour: '2-digit', minute: '2-digit' }, at));
    }
  });

  await t.test('10. a name that looks like HTML is only text', async () => {
    await open(page, 'خرید');
    await type(page, INJECTION);
    await shopRow(page, INJECTION).waitFor();
    await settled(page);
    assert.equal(await page.locator('img').count(), 0);
    await open(page, 'آشپزخانه');
    await page.getByRole('button', { name: /^کابینت/ }).click();
    await homeRow(page, INJECTION).waitFor();
    assert.equal(await page.locator('img').count(), 0);
    await open(page, 'خانه‌ی ما');
    await page.getByRole('link', { name: 'تاریخچه' }).click();
    await page.locator('li.event').filter({ hasText: INJECTION }).waitFor();
    assert.equal(await page.locator('img').count(), 0);
    assert.deepEqual(problems, []);
  });

  await t.test('11. the search finds by a part of the name, and offers to add what is missing', async () => {
    await open(page, 'آشپزخانه');
    const search = page.getByLabel('جست‌وجو در خانه');
    await search.fill('ماس');
    await homeRow(page, 'ماست').waitFor();
    assert.equal(await page.locator('li.home-item').count(), 1);
    await search.fill('زعفران');
    await page.getByRole('main').getByText('چیزی با این نام نیست').first().waitFor();
    assert.equal(await page.locator('li.home-item').count(), 0);
    await page.getByRole('button', { name: 'افزودن «زعفران» به فهرست خرید' }).click();
    await homeRow(page, 'زعفران').waitFor();
    await open(page, 'خرید');
    await shopRow(page, 'زعفران').waitFor();
    await settled(page);
  });

  await t.test('12. a suggestion is chosen with the down key and Enter', async () => {
    // Milk was bought last in point 9.
    assert.equal(await shopRow(page, 'شیر').count(), 0);
    await addBox(page).focus();
    await page.keyboard.type('شی');
    await page.getByRole('option', { name: /^شیر/ }).waitFor();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await shopRow(page, 'شیر').waitFor();
    await settled(page);
    assert.equal(await shopRow(page, 'شیر').count(), 1);
    assert.equal(await shopRow(page, 'شی').count(), 0);
  });

  const long = 'ب'.repeat(60);
  for (const [width, height, name] of [[320, 640, 'چای'], [390, 844, 'قند'], [1280, 800, 'نمک']] as const) {
    await t.test(`13. no sideways scroll, a long name and the keyboard alone at ${width}px`, async () => {
      const press = (key: 'Tab' | 'Enter') => page.keyboard.press(key);
      await page.setViewportSize({ width, height });
      await open(page, 'خرید');
      if (!(await shopRow(page, long).count())) await type(page, long);
      await shopRow(page, long).waitFor();
      await settled(page);
      await page.reload();
      await shopRow(page, long).waitFor();
      await noSidewaysScroll(page, `shop ${width}`);
      await inside(shopRow(page, long), width, `long row at ${width}`);
      await inside(buy(page, long), width, `buy button at ${width}`);
      await nameFits(shopRow(page, long), buy(page, long), `shop ${width}`);

      // From here on only the keyboard: add, buy, and change the state.
      await tabTo(page, 'افزودن به فهرست');
      await page.keyboard.type(name);
      await press('Enter');
      await shopRow(page, name).waitFor();
      await tabTo(page, `خریدم، ${name}`);
      await press('Enter');
      await recentRow(page, name).waitFor();
      await settled(page);
      assert.equal(await shopRow(page, name).count(), 0);

      await tabTo(page, 'آشپزخانه');
      await press('Enter');
      await tabTo(page, /^کابینت/);
      await press('Enter');
      await inGroup('داریم', name).waitFor();
      await noSidewaysScroll(page, `home ${width}`);
      await inside(homeRow(page, long), width, `long home row at ${width}`);
      for (const label of ['داریم', 'رو به اتمام', 'تمام شد']) {
        await inside(stock(page, long, label), width, `${label} at ${width}`);
        await nameFits(homeRow(page, long), stock(page, long, label), `home ${width}`);
      }
      // The link to what is stored of it and the three state buttons follow the menu of the row.
      await tabTo(page, `گزینه‌های ${name}`);
      for (let i = 0; i < 4; i++) await press('Tab');
      await press('Enter');
      await inGroup('تمام شده', name).waitFor();
      await settled(page);

      await tabTo(page, 'خانه‌ی ما و تنظیمات، مریم');
      await press('Enter');
      await page.getByRole('heading', { level: 1, name: 'خانه‌ی ما' }).waitFor();
      await noSidewaysScroll(page, `more ${width}`);
      await tabTo(page, 'تاریخچه');
      await press('Enter');
      await page.locator('li.event').filter({ hasText: long }).first().waitFor();
      await noSidewaysScroll(page, `history ${width}`);
    });
  }

  await t.test('no error, dialog or foreign request in all of this', () => {
    assert.deepEqual(problems, []);
  });
});
