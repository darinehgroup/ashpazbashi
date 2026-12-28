// The acceptance of the whole product: Maryam (a) and Ali (b), each in a process of the installed Chromium,
// go through "out, on the list, news, bought, at home, news" with nothing but what the pages show them.
// The server is the real one with the fake sender and a short window. The subscriptions are made up,
// because a headless browser may have no push service. Needs `npm run build`.
import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import type { Page } from 'playwright-core';
import type { PushMessage, SubscriptionRequest } from '../../core/api.ts';
import { launchBrowser } from '../helpers/browser.ts';
import { newSubscription, startTestServer } from '../helpers/server.ts';

const TIMING = { pushWindowMs: 4000, tickMs: 200 };
/** What the product promises between two devices. */
const soon = { timeout: 2000 };

/** Stands in for the push service of the browser. */
function madeUpPushService(subscription: SubscriptionRequest) {
  let subscribed = false;
  const made = {
    endpoint: subscription.endpoint,
    options: {},
    toJSON: () => ({ ...subscription, expirationTime: null }),
    unsubscribe: async () => !(subscribed = false),
  } as unknown as PushSubscription;
  PushManager.prototype.getSubscription = async () => (subscribed ? made : null);
  PushManager.prototype.subscribe = async () => ((subscribed = true), made);
}

async function newDevice(t: TestContext, url: string, problems: string[]): Promise<Page> {
  const browser = await launchBrowser(t);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  // Granting one permission refuses the others, so all that the pages may use are named.
  await context.grantPermissions(['notifications', 'clipboard-read', 'clipboard-write'], { origin: url });
  await context.addInitScript(madeUpPushService, newSubscription());
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (error) => problems.push(error.message));
  return page;
}

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name, exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const shopRow = (page: Page, name: string) =>
  page.locator('li.item').filter({ has: page.locator('h3 > bdi', { hasText: new RegExp(`^${name}$`) }) });

async function open(page: Page, tab: string, row?: string) {
  await page.getByRole('navigation').getByRole('link', { name: tab }).click();
  if (row) await page.getByRole('main').getByRole('link', { name: new RegExp(`^${row}`) }).click();
  await heading(page, row ?? tab).waitFor();
}

async function turnOnNews(page: Page) {
  await open(page, 'بیشتر', 'خبرها');
  await button(page, 'خبرم کن').click();
  await page.getByText('این دستگاه وصل است.').waitFor();
  // On from the start; at night they would hold the news back until the morning.
  await page.getByRole('switch', { name: 'ساعت سکوت' }).click();
  await page.getByText('خبرها در هر ساعتی می‌آیند.').first().waitFor();
}

/** The history as the member reads it, newest first. */
async function history(page: Page): Promise<{ text: string; at: number; shown: string }[]> {
  await open(page, 'بیشتر', 'تاریخچه');
  await page.locator('li.event').first().waitFor();
  return page.locator('li.event').evaluateAll((events) =>
    events.map((event) => {
      const time = event.querySelector('time')!;
      return { text: event.querySelector('p')!.textContent!, at: Date.parse(time.dateTime), shown: time.textContent! };
    }),
  );
}

test('acceptance: two members and the whole cycle of an item', { timeout: 180_000 }, async (t) => {
  const start = Date.now();
  const server = await startTestServer(t, { timing: TIMING });
  const { url } = server;
  const problems: string[] = [];
  const [a, b] = await Promise.all([newDevice(t, url, problems), newDevice(t, url, problems)]);

  /** What was sent to a member, oldest first. */
  const newsOf = (memberId: number) =>
    server.push.attempts
      .filter(({ delivery }) => delivery.memberId === memberId)
      .map(({ delivery }) => (delivery.payload as PushMessage).body);
  async function newsArrives(memberId: number, expected: string[]) {
    for (let i = 0; i < 100 && newsOf(memberId).length < expected.length; i++) await a.waitForTimeout(100);
    // Nothing else comes after it.
    await a.waitForTimeout(TIMING.pushWindowMs + 1000);
    assert.deepEqual(newsOf(memberId), expected);
  }

  // Maryam makes the home with the link that the server printed, and an invite.
  await a.goto(`${url}/#/setup/${server.setupCode}`);
  await a.getByLabel('نام خانه').fill('خانه‌ی ما');
  await a.getByLabel('نام شما').fill('مریم');
  await button(a, 'ساختن خانه').click();
  await heading(a, 'خرید').waitFor();
  await open(a, 'بیشتر', 'اعضا و دعوت');
  await button(a, 'ساختن پیوند دعوت').click();
  const invite = (await a.locator('.invite-card .link').textContent())!;
  await button(a, 'کپی').click();

  // Ali joins. The link is made with the configured port, which a test server does not have.
  await b.goto(`${url}/${new URL(invite).hash}`);
  await b.getByLabel('نام شما').fill('علی');
  await button(b, 'ورود به خانه').click();
  await heading(b, 'خرید').waitFor();

  await turnOnNews(a);
  await turnOnNews(b);
  await open(b, 'خرید');

  // Maryam adds milk, buys it, and later finds the bottle empty.
  await open(a, 'خرید');
  const box = a.getByRole('combobox', { name: 'افزودن به فهرست' });
  await box.fill('شیر');
  await box.press('Enter');
  await shopRow(a, 'شیر').locator('.buy-button').click();
  await b.locator('li.recent-item', { hasText: 'شیر' }).waitFor();
  await shopRow(b, 'شیر').waitFor({ state: 'detached' });
  await open(a, 'خانه');
  await a.getByRole('group', { name: 'وضعیت شیر در خانه' }).getByRole('button', { name: 'تمام شد' }).click();

  await shopRow(b, 'شیر').waitFor(soon);
  await newsArrives(2, ['لازم: شیر']);
  assert.deepEqual(newsOf(1), [], 'nobody gets news about themselves');

  // Ali buys it.
  await shopRow(b, 'شیر').locator('.buy-button').click();
  const have = a.getByRole('region', { name: /^داریم/ });
  await have.getByRole('heading', { name: /^شیر/ }).waitFor(soon);
  await newsArrives(1, ['خریده شد: شیر']);
  assert.equal(newsOf(2).length, 1);

  // Both read the same story, with the names and the times.
  const story = [
    'علی شیر را خرید.',
    'مریم شیر را «تمام شده» کرد و به فهرست خرید افزود.',
    'مریم شیر را خرید.',
    'مریم شیر را به فهرست اضافه کرد.',
    'علی به خانه پیوست.',
  ];
  const clock = new Intl.DateTimeFormat('fa-IR', { timeZone: 'Asia/Tehran', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  for (const page of [a, b]) {
    const events = await history(page);
    assert.deepEqual(events.map(({ text }) => text).slice(0, story.length), story);
    for (const { at, shown } of events) {
      assert.ok(at >= start && at <= Date.now());
      assert.equal(shown, clock.format(at));
    }
  }
  assert.deepEqual(problems, []);
});
