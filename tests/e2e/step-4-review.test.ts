// What the technical review of step 4 found on the screen, in the installed Chromium. Needs `npm run build`.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { type TestContext, test } from 'node:test';
import type { Page } from 'playwright-core';
import type { OpResult } from '../../core/api.ts';
import { launchBrowser } from '../helpers/browser.ts';
import { addMember, type OpInput, openSql, setupHome, startTestServer } from '../helpers/server.ts';

const CUT = 'اینترنت قطع است. آخرین فهرست را می‌بینید.';
const SENDING = 'در حال فرستادن…';
const STALE = 'به‌روزرسانی نشد؛ آخرین اطلاعات دریافت‌شده را می‌بینید.';

/** A signed-in phone with these items, and another member who acts through the API. */
async function open(t: TestContext, names: string[] = []) {
  const server = await startTestServer(t);
  const cookie = await setupHome(server);
  const other = addMember(openSql(t, server), 'علی');
  async function op(input: OpInput) {
    const response = await server.post('/api/ops', { opId: randomUUID(), ...input }, { cookie: other });
    return (await response.json()) as OpResult;
  }
  const items = [];
  for (const name of names) items.push((await op({ type: 'add', name, quantity: '', note: '', tracked: true })).item!);
  const browser = await launchBrowser(t);
  // The requests are intercepted here, which a service worker would get in the way of.
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const [name, value] = cookie.split('=') as [string, string];
  await context.addCookies([{ name, value, url: server.url }]);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.goto(`${server.url}/#/shop`);
  await page.locator(names.length ? 'li.item' : '.empty-title').first().waitFor();
  return { context, page, op, items };
}

const bar = (page: Page) => page.locator('.net');

async function add(page: Page, name: string) {
  await page.getByRole('combobox').fill(name);
  await page.getByRole('combobox').press('Enter');
}

/** Every title the bar has from here on, "" once it is gone. */
async function watchBar(page: Page) {
  await page.evaluate(() => {
    const seen: string[] = [];
    const look = () => {
      const title = document.querySelector('.net-title')?.textContent?.trim() ?? '';
      if (seen.at(-1) !== title) seen.push(title);
    };
    new MutationObserver(look).observe(document.body, { subtree: true, childList: true, characterData: true });
    look();
    Object.assign(window, { seen });
  });
  return () => page.evaluate(() => (window as unknown as { seen: string[] }).seen);
}

test('after "sending" the bar leaves, without showing the offline text again', async (t) => {
  const { context, page } = await open(t);
  // The fresh list is held back, so that the queue is empty well before the bar may leave.
  let release = () => {};
  let held: Promise<void> | null = null;
  await page.route('**/api/state', async (route) => {
    await held;
    await route.continue();
  });
  await context.setOffline(true);
  await add(page, 'پنیر');
  await bar(page).getByText('۱ کار در انتظار ارسال').waitFor();
  const titles = await watchBar(page);
  held = new Promise((resolve) => (release = resolve));
  const sent = page.waitForResponse('**/api/ops');
  await context.setOffline(false);
  await sent;
  await page.waitForTimeout(1000);
  await bar(page).getByText(SENDING).waitFor();
  release();
  await bar(page).waitFor({ state: 'detached' });
  assert.deepEqual(await titles(), [CUT, SENDING, '']);
});

test('a server that does not take what waits: no bar says "sending" for ever', async (t) => {
  const { context, page } = await open(t);
  await context.setOffline(true);
  await add(page, 'کره');
  await bar(page).waitFor();
  await page.route('**/api/ops', (route) => route.fulfill({ status: 500, json: { error: 'internal', message: 'x' } }));
  const titles = await watchBar(page);
  await context.setOffline(false);
  await bar(page).waitFor({ state: 'detached' });
  await page.locator('li.item').getByText('در انتظار ارسال').waitFor();
  assert.equal((await titles()).lastIndexOf(CUT), 0, 'connected again, so never "offline" a second time');

  // The next cut and return show "sending" as usual.
  await context.setOffline(true);
  await bar(page).getByText(CUT).waitFor();
  await page.unroute('**/api/ops');
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/ops', async (route) => {
    await held;
    await route.continue();
  });
  await context.setOffline(false);
  await bar(page).getByText(SENDING).waitFor();
  release();
  await bar(page).waitFor({ state: 'detached' });
  await page.locator('li.item').getByText('در انتظار ارسال').waitFor({ state: 'detached' });
});

for (const status of [500, 429]) {
  test(`a list answered with ${status} after reconnecting is said on the page, not as offline`, async (t) => {
    const { context, page } = await open(t, ['شیر']);
    let broken = false;
    await page.route('**/api/state', (route) =>
      broken ? route.fulfill({ status, json: { error: 'x', message: 'x' } }) : route.continue(),
    );
    // From before the cut on, so that no request held up by it can bring a good answer.
    broken = true;
    await context.setOffline(true);
    await bar(page).waitFor();
    await context.setOffline(false);
    await page.getByText(STALE).waitFor();
    await bar(page).waitFor({ state: 'detached' });
  });
}

for (const what of ['undoing the purchase', 'adding the item again']) {
  test(`${what} at once gives the row its buttons back`, async (t) => {
    const { page, op, items } = await open(t, ['شیر']);
    await op({ type: 'buy', itemId: items[0]!.id, wantId: items[0]!.wantId! });
    const button = page.getByRole('button', { name: 'خریدم، شیر' });
    // Bought by another member: the row stays for two seconds, without its button.
    await page.locator('li.recent-item').waitFor();
    assert.equal(await button.count(), 0);
    if (what === 'undoing the purchase') await page.getByRole('button', { name: 'خرید شیر را برگردان' }).click();
    else await add(page, 'شیر');
    // Well within those two seconds.
    await button.waitFor({ timeout: 700 });
  });
}
