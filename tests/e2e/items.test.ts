// The items in the installed Chromium where things go wrong or others act too. Needs `npm run build`.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { type TestContext, test } from 'node:test';
import type { Page } from 'playwright-core';
import type { OpResult, State } from '../../core/api.ts';
import { installClock, launchBrowser } from '../helpers/browser.ts';
import {
  addMember,
  DAY,
  fakeClock,
  type OpInput,
  openSql,
  setupHome,
  START,
  startTestServer,
} from '../helpers/server.ts';

const ownCookie = async (page: Page) => (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join('; ');

/** A signed-in page of a new home, and another member who acts through the API. */
async function open(t: TestContext) {
  const clock = fakeClock(START);
  const server = await startTestServer(t, { clock });
  const cookie = await setupHome(server);
  const sql = openSql(t, server);
  const other = addMember(sql, 'علی');
  const browser = await launchBrowser(t);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const [name, value] = cookie.split('=') as [string, string];
  await context.addCookies([{ name, value, url: server.url }]);
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));

  /** An operation of the other member, or with mine of the signed-in one. */
  async function op(input: OpInput, mine = false): Promise<OpResult> {
    const response = await server.post('/api/ops', { opId: randomUUID(), ...input }, { cookie: mine ? cookie : other });
    assert.equal(response.status, 200);
    return (await response.json()) as OpResult;
  }
  const add = async (name: string, mine = false) =>
    (await op({ type: 'add', name, quantity: '', note: '', tracked: true }, mine)).item!;

  const toast = page.locator('.toast');
  const row = (itemName: string) => page.locator('li.item', { has: page.locator('h4', { hasText: itemName }) });
  const buy = (itemName: string) => page.getByRole('button', { name: `خریدم، ${itemName}` });
  const comeBack = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  /** A stream that never answers: the page keeps its list until it asks by itself. Call before goto. */
  const noLive = () => page.route('**/api/stream', () => {});
  const bar = page.locator('.net');
  /** Holds every operation of the page until release() is called, and keeps what was sent. */
  async function holdOps() {
    const sent: { type: string; purchaseId?: number }[] = [];
    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/api/ops', async (route) => {
      sent.push(route.request().postDataJSON());
      await released;
      await route.continue();
    });
    return { sent, release };
  }
  const purchases = () => sql.prepare('SELECT buyer_id AS buyer, voided_at IS NOT NULL AS voided FROM purchases').all();
  return { server, clock, page, op, add, toast, row, buy, comeBack, noLive, bar, holdOps, purchases, url: server.url };
}

test('a change of stock that cannot be sent is taken back, and trying again sends the same opId', async (t) => {
  const { page, add, toast, url } = await open(t);
  await add('شیر');
  await page.goto(`${url}/#/home`);
  const group = page.getByRole('group', { name: 'وضعیت شیر در خانه' });
  const pressed = (name: string) => group.getByRole('button', { name }).getAttribute('aria-pressed');
  await group.waitFor();
  const sent: string[] = [];
  page.on('request', (request) => request.url().endsWith('/api/ops') && sent.push(request.postData()!));
  await page.route('**/api/ops', (route) => route.abort());

  await group.getByRole('button', { name: 'داریم' }).click();
  const alert = page.getByRole('alert');
  await alert.getByText('تغییر شیر ذخیره نشد. دوباره امتحان کنید.').waitFor();
  assert.equal(await pressed('تمام شد'), 'true');
  assert.equal(await toast.count(), 0, 'no message about a change that did not happen');

  await page.unroute('**/api/ops');
  await alert.getByRole('button', { name: 'تلاش دوباره' }).click();
  await group.locator('[aria-pressed="true"]', { hasText: 'داریم' }).waitFor();
  await alert.waitFor({ state: 'detached' });
  assert.equal(sent.length, 2);
  assert.equal(sent[1], sent[0]);
});

test('a purchase and an addition that get no answer wait, and are sent later with the same opId', async (t) => {
  const { server, page, add, row, buy, comeBack, purchases, url } = await open(t);
  await add('شیر');
  await page.goto(`${url}/#/shop`);
  await buy('شیر').waitFor();
  const sent: string[] = [];
  page.on('request', (request) => request.url().endsWith('/api/ops') && sent.push(request.postData()!));
  await page.route('**/api/ops', (route) => route.abort());

  await buy('شیر').click();
  await row('شیر').waitFor({ state: 'detached' });
  await page.locator('li.recent-item', { hasText: 'در انتظار ارسال' }).waitFor();
  await page.getByRole('combobox').fill('نان');
  await page.getByRole('combobox').press('Enter');
  await row('نان').getByText('در انتظار ارسال').waitFor();
  assert.equal(await page.getByRole('alert').count(), 0, 'waiting is not an error');
  assert.equal(purchases().length, 0);

  await page.unroute('**/api/ops');
  await comeBack();
  await page.getByText('در انتظار ارسال').first().waitFor({ state: 'detached' });
  await page.locator('.wait').first().waitFor({ state: 'detached' });
  assert.equal(purchases().length, 1);
  const state = (await (await server.request('/api/state', { cookie: await ownCookie(page) })).json()) as State;
  assert.deepEqual(state.items.filter((item) => item.name === 'نان').length, 1);
  // Every try of one operation is the same request.
  assert.equal(new Set(sent).size, 2);
});

test('a newer change of an item drops the offer to try the older one again', async (t) => {
  const { page, add, url } = await open(t);
  await add('شیر');
  await page.goto(`${url}/#/home`);
  const group = page.getByRole('group', { name: 'وضعیت شیر در خانه' });
  await page.route('**/api/ops', (route) => route.abort());
  await group.getByRole('button', { name: 'رو به اتمام' }).click();
  await page.getByRole('alert').waitFor();
  assert.equal(await group.getByRole('button', { name: 'تمام شد' }).getAttribute('aria-pressed'), 'true');
  await page.unroute('**/api/ops');
  await group.getByRole('button', { name: 'داریم' }).click();
  assert.equal(await page.getByRole('alert').count(), 0);
});

test('what another member did first is told', async (t) => {
  const { page, op, add, toast, row, buy, noLive, url } = await open(t);
  const milk = await add('شیر');
  const bread = await add('نان');
  await noLive();
  await page.goto(`${url}/#/shop`);
  await buy('شیر').waitFor();
  // Both happen while the page still shows the old list.
  await op({ type: 'buy', itemId: milk.id, wantId: milk.wantId! });
  await op({ type: 'remove', itemId: bread.id });

  await buy('شیر').click();
  await toast.getByText('قبلاً توسط علی خریده شد').waitFor();
  assert.equal(await toast.getByRole('button').count(), 0);
  // The answer is followed by a new GET /api/state, which shows both.
  await row('نان').waitFor({ state: 'detached' });
  assert.equal(await page.locator('li.recent-item').count(), 1);

  const rice = await add('برنج');
  await page.reload();
  await buy('برنج').waitFor();
  await op({ type: 'remove', itemId: rice.id });
  await buy('برنج').click();
  await toast.getByText('این قلم دیگر در فهرست نبود').waitFor();
  assert.equal(await page.locator('li.recent-item').count(), 1);
});

test('an undo the server refuses shows why, and changes nothing', async (t) => {
  const { page, clock, op, add, toast, row, buy, noLive, url } = await open(t);
  const milk = await add('شیر');
  // A live update after the clock has moved would take the purchase away before its button is pressed.
  await noLive();
  await page.goto(`${url}/#/home`);
  const group = page.getByRole('group', { name: 'وضعیت شیر در خانه' });
  // The other member must act after the server has this change, not only after the page shows it.
  const saved = page.waitForResponse('**/api/ops');
  await group.getByRole('button', { name: 'داریم' }).click();
  await toast.getByText('شیر: داریم، از فهرست برداشته شد').waitFor();
  await saved;
  await op({ type: 'setStock', itemId: milk.id, stock: 'low' });
  await toast.getByRole('button', { name: 'برگردان' }).click();
  await toast.getByText('دیگر نمی‌شود برگرداند، چون این قلم بعد از آن عوض شده است').waitFor();
  await page.locator('.home-item [aria-pressed="true"]', { hasText: 'رو به اتمام' }).waitFor();

  // More than a day after the purchase.
  await page.goto(`${url}/#/shop`);
  await buy('شیر').waitFor();
  const refreshed = page.waitForResponse('**/api/state');
  await buy('شیر').click();
  await (await refreshed).finished();
  await page.locator('li.recent-item').waitFor();
  clock.time += DAY + 1000;
  // The message of the buy lies over the row for a few seconds.
  await toast.waitFor({ state: 'detached', timeout: 15_000 });
  await page.getByRole('button', { name: 'خرید شیر را برگردان' }).click();
  await toast.getByText('بیش از ۲۴ ساعت از این خرید گذشته است').waitFor();
  await page.locator('li.recent-item').waitFor({ state: 'detached' });
  assert.equal(await row('شیر').count(), 0);
});

test('coming back to the app shows what others changed; a failed load can be tried again', async (t) => {
  const { page, add, row, comeBack, bar, url } = await open(t);
  /** The page also tries again by itself, which could take the button away before the click: only a click gets through. */
  async function onlyAfterTap() {
    await page.evaluate(() => {
      delete document.documentElement.dataset.tapped;
      const tapped = () => void (document.documentElement.dataset.tapped = 'yes');
      document.addEventListener('click', tapped, { capture: true, once: true });
    });
    await page.route('**/api/state', async (route) => {
      const tapped = await page.evaluate(() => document.documentElement.dataset.tapped === 'yes');
      await (tapped ? route.continue() : route.abort());
    });
  }
  await page.route('**/api/state', (route) => route.abort());
  await page.goto(`${url}/#/shop`);
  await page.getByRole('alert').getByText('فهرست بار نشد').waitFor();
  assert.equal(await page.locator('.starters').count(), 0, 'no starters while the list is unknown');
  await onlyAfterTap();
  await page.getByRole('button', { name: 'تلاش دوباره' }).click();
  await page.getByText('فهرست خرید خالی است').waitFor();
  await page.unroute('**/api/state');

  await add('شیر');
  await comeBack();
  await row('شیر').getByText('علی اضافه کرد').waitFor();

  // With data already there, it stays. A server that answers with an error is said on the page.
  await page.route('**/api/state', (route) =>
    route.fulfill({ status: 500, json: { error: 'internal', message: 'خطا' } }),
  );
  await comeBack();
  await page.getByText('به‌روزرسانی نشد؛ آخرین اطلاعات دریافت‌شده را می‌بینید.').waitFor();
  assert.equal(await row('شیر').count(), 1);

  // One that does not answer at all is said by the bar.
  await page.route('**/api/state', (route) => route.abort());
  await comeBack();
  await bar.getByText('به آشپزباشی وصل نمی‌شویم. آخرین فهرست را می‌بینید.').waitFor({ timeout: 10_000 });
  assert.equal(await row('شیر').count(), 1);
  await onlyAfterTap();
  await bar.getByRole('button', { name: 'تلاش دوباره' }).click();
  await bar.waitFor({ state: 'detached' });
  await page.unrouteAll({ behavior: 'wait' });
});

test('the message of a change at home lasts six seconds, and longer while its undo has the focus', async (t) => {
  const { page, add, toast, url } = await open(t);
  await add('شیر');
  await installClock(page);
  await page.goto(`${url}/#/home`);
  const group = page.getByRole('group', { name: 'وضعیت شیر در خانه' });
  await group.getByRole('button', { name: 'داریم' }).waitFor();
  // From here on only the test moves the clock of the page.
  await page.clock.pauseAt(Date.now() + 60_000);
  let refreshed = page.waitForResponse('**/api/state');
  await group.getByRole('button', { name: 'داریم' }).click();
  await (await refreshed).finished();
  // The keyboard did not do it, so nothing moves the focus or offers a jump.
  await toast.waitFor();
  assert.equal(await page.getByRole('button', { name: 'رفتن به پیام اخیر' }).count(), 0);
  await page.mouse.move(0, 0);
  await page.clock.runFor(5900);
  assert.equal(await toast.count(), 1);
  await page.clock.runFor(200);
  assert.equal(await toast.count(), 0);

  refreshed = page.waitForResponse('**/api/state');
  await group.getByRole('button', { name: 'تمام شد' }).press('Enter');
  await (await refreshed).finished();
  await toast.getByRole('button', { name: 'برگردان' }).focus();
  await page.clock.runFor(30_000);
  await toast.getByRole('button', { name: 'برگردان' }).press('Enter');
  await toast.getByText('تغییر وضعیت شیر برگردانده شد').waitFor();
  assert.equal(await group.getByRole('button', { name: 'داریم' }).getAttribute('aria-pressed'), 'true');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-pressed')), 'true');
});

test('the row menu and «از خانه بردار» work with the keyboard', async (t) => {
  const { page, add, toast, url } = await open(t);
  await add('شیر');
  await add('ماست');
  await page.goto(`${url}/#/home`);
  const toggle = page.getByRole('button', { name: 'گزینه‌های شیر' });
  const action = page.getByRole('button', { name: 'شیر را از خانه بردار' });
  await toggle.press('Enter');
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  await page.keyboard.press('Tab');
  assert.ok(await action.evaluate((button) => button === document.activeElement));
  await page.keyboard.press('Escape');
  assert.equal(await action.count(), 0);
  assert.ok(await toggle.evaluate((button) => button === document.activeElement));

  // A press elsewhere closes it too.
  await toggle.click();
  await page.getByRole('heading', { level: 1 }).click();
  assert.equal(await action.count(), 0);

  await toggle.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await toast.getByText('شیر از خانه و فهرست خرید برداشته شد').waitFor();
  assert.equal(await page.locator('li.home-item').count(), 1);
  await toast.getByRole('button', { name: 'برگردان' }).click();
  await toast.getByText('شیر به خانه برگشت').waitFor();
  assert.equal(await page.locator('li.home-item').count(), 2);
});

test('the history grows by pages, with one heading for each day', async (t) => {
  const { page, clock, add, url } = await open(t);
  for (let i = 0; i < 55; i++) {
    if (i === 3) clock.time += DAY;
    await add(`قلم ${i}`);
  }
  await page.goto(`${url}/#/more/history`);
  await page.locator('li.event').nth(49).waitFor();
  assert.equal(await page.locator('li.event').count(), 50);
  assert.equal(await page.locator('h2.day').count(), 1);

  const more = page.getByRole('button', { name: 'نمایش بیشتر' });
  await page.route('**/api/history*', (route) => route.abort());
  await more.click();
  await page.getByText('ادامه‌ی تاریخچه بار نشد.').waitFor();
  assert.equal(await page.locator('li.event').count(), 50);
  await page.unroute('**/api/history*');
  await page.getByRole('button', { name: 'تلاش دوباره' }).click();
  await page.locator('li.event').nth(54).waitFor();
  assert.equal(await page.locator('h2.day').count(), 2);
  assert.equal(await more.count(), 0);
  // The focus is on the first of the new events.
  assert.match((await page.evaluate(() => document.activeElement?.textContent))!, /قلم 4 را/);

  // Arrow keys move between the two filters.
  await page.getByRole('radio', { name: 'همه' }).focus();
  await page.keyboard.press('ArrowLeft');
  await page.getByText('هنوز خریدی ثبت نشده است').waitFor();
});

test('undoing a buy on its way leaves the purchase another member made first', async (t) => {
  const { page, op, add, toast, row, buy, holdOps, noLive, purchases, url } = await open(t);
  const milk = await add('شیر');
  await noLive();
  await page.goto(`${url}/#/shop`);
  await buy('شیر').waitFor();
  await op({ type: 'buy', itemId: milk.id, wantId: milk.wantId! });
  const { sent, release } = await holdOps();
  await buy('شیر').click();
  await toast.getByRole('button', { name: 'برگردان' }).click();
  const refreshed = page.waitForResponse('**/api/state');
  release();
  await toast.getByText('قبلاً توسط علی خریده شد').waitFor();
  await (await refreshed).finished();
  assert.deepEqual(sent.map((body) => body.type), ['buy']);
  assert.deepEqual(purchases().map((purchase) => ({ ...purchase })), [{ buyer: 2, voided: 0 }]);
  assert.equal(await row('شیر').count(), 0);
  assert.equal(await page.locator('li.recent-item').count(), 1);
});

test('a buy that waits offers no undo until the server has it', async (t) => {
  const { page, add, toast, row, buy, comeBack, holdOps, purchases, url } = await open(t);
  await add('شیر');
  await page.goto(`${url}/#/shop`);
  await page.route('**/api/ops', (route) => route.abort());
  await buy('شیر').click();
  const undo = page.getByRole('button', { name: 'خرید شیر را برگردان' });
  await page.locator('li.recent-item', { hasText: 'در انتظار ارسال' }).waitFor();
  assert.equal(await undo.count(), 0);

  await page.unroute('**/api/ops');
  const { sent, release } = await holdOps();
  await comeBack();
  // On its way again, it is still waiting.
  assert.equal(await undo.count(), 0);
  release();
  await undo.waitFor();
  // The message of the buy lies over the row for a few seconds.
  await toast.waitFor({ state: 'detached', timeout: 15_000 });
  await undo.click();
  await toast.getByText('خرید شیر برگردانده شد').waitFor();
  await row('شیر').waitFor();
  assert.deepEqual(sent.map((body) => body.type), ['buy', 'undoBuy']);
  assert.deepEqual(purchases().map((purchase) => ({ ...purchase })), [{ buyer: 1, voided: 1 }]);
});

test('the row menus stay inside the window, also where a long title wraps', async (t) => {
  const { page, add, url } = await open(t);
  await add('شیر');
  await add('دستمال کاغذی آشپزخانه‌ی سه‌لایه');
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
