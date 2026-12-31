// What the technical review of step 5 found, from the outside: the built app in the installed Chromium,
// the fake sender on the server, and a made-up pushManager. Needs `npm run build`.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { type TestContext, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Browser, Page, Route } from 'playwright-core';
import type { SubscriptionRequest } from '../../core/api.ts';
import { launchBrowser } from '../helpers/browser.ts';
import { addMember, newSubscription, openSql, startTestServer, type TestServer } from '../helpers/server.ts';

/** As in a real browser, every new subscription has an address of its own. */
function stubPush(subscription: SubscriptionRequest) {
  const KEY = 'test.endpoint';
  const made = (endpoint: string) =>
    ({
      endpoint,
      options: {},
      toJSON: () => ({ ...subscription, endpoint, expirationTime: null }),
      unsubscribe: async () => (localStorage.removeItem(KEY), true),
    }) as unknown as PushSubscription;
  PushManager.prototype.getSubscription = async () => {
    const endpoint = localStorage.getItem(KEY);
    return endpoint ? made(endpoint) : null;
  };
  PushManager.prototype.subscribe = async () => {
    const number = Number(localStorage.getItem('test.made')) + 1;
    localStorage.setItem('test.made', String(number));
    const endpoint = `${subscription.endpoint}-${number}`;
    localStorage.setItem(KEY, endpoint);
    return made(endpoint);
  };
}

const problems: string[] = [];

/** A profile of its own with the permission given; with a cookie, another device of that member. */
async function newDevice(t: TestContext, browser: Browser, server: TestServer, cookie?: string) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.grantPermissions(['notifications'], { origin: server.url });
  await context.addInitScript(stubPush, newSubscription());
  if (cookie) {
    const [name, value] = cookie.split('=') as [string, string];
    await context.addCookies([{ name, value, url: server.url }]);
  }
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (error) => problems.push(error.message));
  t.after(() => context.close().catch(() => {}));
  return { context, page };
}

const connected = (page: Page) => page.getByText('این دستگاه وصل است.');
const turnOn = (page: Page) => page.getByRole('button', { name: 'خبرم کن', exact: true });

/** A new home, and its admin with the notifications on. */
async function start(t: TestContext) {
  const server = await startTestServer(t, { timing: { pushWindowMs: 1000, tickMs: 100, retryDelaysMs: [300, 300] } });
  const browser = await launchBrowser(t);
  const device = await newDevice(t, browser, server);
  const { page, context } = device;
  await page.goto(`${server.url}/#/setup/${server.setupCode}`);
  await page.getByLabel('نام خانه').fill('خانه‌ی ما');
  await page.getByLabel('نام شما').fill('مریم');
  await page.getByRole('button', { name: 'ساختن خانه' }).click();
  await page.getByRole('heading', { level: 1, name: 'امروز' }).waitFor();
  await page.goto(`${server.url}/#/more/notifications`);
  await turnOn(page).click();
  await connected(page).waitFor();
  const cookie = (await context.cookies()).map((one) => `${one.name}=${one.value}`).join('; ');
  return { server, browser, sql: openSql(t, server), cookie, ...device };
}

test('a quiet-hours change that was not saved is kept until it is', { timeout: 120_000 }, async (t) => {
  const { page, sql } = await start(t);
  const saved = () => ({ ...sql.prepare('SELECT quiet_start AS start, quiet_end AS end FROM members').get()! });
  const from = page.getByRole('combobox', { name: 'شروع ساعت سکوت' });
  const to = page.getByRole('combobox', { name: 'پایان ساعت سکوت' });
  const failure = page.getByText('ذخیره نشد. ساعت قبلی سر جایش ماند.');
  const success = page.getByText('ذخیره شد');
  const retry = page.locator('.news-unsaved').getByRole('button', { name: 'تلاش دوباره' });
  const lost = (route: Route) => (route.request().method() === 'PATCH' ? route.abort() : route.continue());

  // One change is lost, and the next one gets through: the lost one must not be forgotten.
  await page.route('**/api/me/notifications', lost);
  await from.selectOption('23:00');
  await failure.waitFor();
  await page.unroute('**/api/me/notifications');
  await to.selectOption('08:00');
  for (let i = 0; saved().end !== '08:00'; i++) {
    assert.ok(i < 80, 'the second change is saved');
    await sleep(100);
  }
  await sleep(300);
  assert.equal(await success.count(), 0, 'not everything is saved');
  assert.equal(await failure.count(), 1);
  await retry.click();
  await success.waitFor();
  assert.deepEqual(saved(), { start: '23:00', end: '08:00' });
  assert.equal(await failure.count(), 0);

  // Two requests are lost one after the other: both changes are sent again.
  const held: Route[] = [];
  await page.route('**/api/me/notifications', (route) =>
    route.request().method() === 'PATCH' ? void held.push(route) : route.continue(),
  );
  await from.selectOption('21:00');
  for (let i = 0; held.length < 1; i++) {
    assert.ok(i < 80, 'the first request is out');
    await sleep(100);
  }
  await to.selectOption('06:00');
  await sleep(900);
  await held[0]!.abort();
  // The second choice stays on the screen while its own request is still out.
  for (let i = 0; held.length < 2; i++) {
    assert.ok(i < 80, 'the second request is out');
    await sleep(100);
  }
  await failure.waitFor();
  assert.equal(await to.inputValue(), '06:00');
  await held[1]!.abort();
  await sleep(300);
  assert.deepEqual([await from.inputValue(), await to.inputValue()], ['23:00', '08:00']);
  await page.unroute('**/api/me/notifications');
  await retry.click();
  await success.waitFor();
  assert.deepEqual(saved(), { start: '21:00', end: '06:00' });

  // Choosing the same field again takes the place of what was lost.
  await page.route('**/api/me/notifications', lost);
  await from.selectOption('20:00');
  await failure.waitFor();
  await page.unroute('**/api/me/notifications');
  await from.selectOption('19:00');
  await success.waitFor();
  assert.equal(await failure.count(), 0);
  assert.deepEqual(saved(), { start: '19:00', end: '06:00' });
  assert.deepEqual(problems, []);
});

test('a device that the server has dropped subscribes anew, also when the member has another one', { timeout: 120_000 }, async (t) => {
  const { server, browser, sql, cookie, page: first } = await start(t);
  const { page: second } = await newDevice(t, browser, server, cookie);
  await second.goto(`${server.url}/#/more/notifications`);
  await connected(second).waitFor();
  const held = (page: Page) => page.evaluate(() => localStorage.getItem('test.endpoint'));
  const rows = () => sql.prepare('SELECT endpoint FROM push_subscriptions').all().map((row) => row.endpoint as string).sort();
  const both = [(await held(first))!, (await held(second))!];
  assert.deepEqual(rows(), [...both].sort());

  // The push service answers 410 for one of the two, and the other one gets the news.
  sql.prepare('UPDATE members SET quiet_enabled = 0').run();
  const other = addMember(sql, 'سارا');
  server.push.failNext(1, 'gone');
  const op = { opId: randomUUID(), type: 'add', name: 'شیر' };
  assert.equal((await server.post('/api/ops', op, { cookie: other })).status, 200);
  for (let i = 0; server.push.attempts.length < 2; i++) {
    assert.ok(i < 80, 'the news is sent');
    await sleep(100);
  }
  const dead = server.push.attempts.find((attempt) => !attempt.result.ok)!.target.endpoint;
  const alive = both.find((endpoint) => endpoint !== dead)!;
  assert.deepEqual(rows(), [alive]);

  const dropped = both[0] === dead ? first : second;
  await dropped.reload();
  await connected(dropped).waitFor();
  for (let i = 0; rows().length < 2; i++) {
    assert.ok(i < 80, 'connected again');
    await sleep(100);
  }
  await sleep(500);
  const renewed = (await held(dropped))!;
  assert.notEqual(renewed, dead, 'a new subscription');
  assert.deepEqual(rows(), [alive, renewed].sort(), 'and the dead address is not kept');
  assert.deepEqual(problems, []);
});

test('a device whose registration was lost on the way is connected at the next opening', { timeout: 120_000 }, async (t) => {
  const { server, browser, sql, cookie } = await start(t);
  const { page } = await newDevice(t, browser, server, cookie);
  await page.route('**/api/push/subscriptions', (route) => route.abort());
  await page.goto(`${server.url}/#/more/notifications`);
  await page.getByText('این دستگاه هنوز وصل نیست.').waitFor();
  const made = await page.evaluate(() => localStorage.getItem('test.endpoint'));
  assert.ok(made);
  await page.unroute('**/api/push/subscriptions');
  await page.reload();
  await connected(page).waitFor();
  const held = await page.evaluate(() => localStorage.getItem('test.endpoint'));
  const rows = sql.prepare('SELECT endpoint FROM push_subscriptions').all().map((row) => row.endpoint);
  assert.equal(rows.length, 2);
  assert.ok(rows.includes(held!), 'the server has what the browser holds');
  assert.deepEqual(problems, []);
});

test('the settings are read again when the server is back', { timeout: 120_000 }, async (t) => {
  const { context, page } = await start(t);
  await page.waitForFunction(() => localStorage.getItem('sabad.state.v1') !== null);
  const down = async () => {
    await context.route('**/api/**', (route) => route.abort());
    await page.reload();
    await page.locator('.net').waitFor({ timeout: 10_000 });
    assert.equal(await connected(page).count(), 0, 'nothing has been read');
  };
  const up = () => context.unroute('**/api/**');

  // By itself.
  await down();
  await up();
  await connected(page).waitFor({ timeout: 12_000 });

  // With the button of the bar.
  await down();
  await up();
  await page.locator('.net-retry').click();
  await connected(page).waitFor();
  assert.equal(await page.getByText('تنظیم خبرها دریافت نشد.').count(), 0);
});

test('one address that keeps failing does not set off a stream of requests', { timeout: 120_000 }, async (t) => {
  const { context, page } = await start(t);
  await page.waitForFunction(() => localStorage.getItem('sabad.state.v1') !== null);
  let asked = 0;
  context.on('request', (request) => {
    if (/\/api\/(state|me\/notifications)$/.test(request.url())) asked++;
  });
  for (const path of ['**/api/me/notifications', '**/api/state']) {
    await context.route(path, (route) => route.abort());
    await page.reload();
    await sleep(2000);
    asked = 0;
    await sleep(5000);
    assert.ok(asked <= 20, `${path}: ${asked} requests in five seconds`);
    await context.unroute(path);
  }
  await connected(page).waitFor({ timeout: 12_000 });
});
