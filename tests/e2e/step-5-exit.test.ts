// The exit test of step 5: its twelve points, one after the other, as Maryam (a) and Ali (b) meet them.
// Two processes of the installed Chromium on the built app; the server is the real one with the fake
// sender, a short window and short retries. A headless browser may have no push service to subscribe
// with: only then pushManager hands out a made-up subscription on an allowed host, and the output of the
// test says so. Not tested, by hand only: a real notification on a phone. Needs `npm run build`.
import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Browser, Page } from 'playwright-core';
import type { PushMessage, SubscriptionRequest } from '../../core/api.ts';
import { launchBrowser } from '../helpers/browser.ts';
import { newSubscription, openSql, startTestServer } from '../helpers/server.ts';
import { openPage } from '../helpers/pages.ts';

const WINDOW_MS = 3000;
const TIMING = { pushWindowMs: WINDOW_MS, tickMs: 200, retryDelaysMs: [1000, 2000], outageDelaysMs: [] };
/** Long enough for a window that began a moment ago to end, and for its news to be written. */
const AFTER_WINDOW_MS = WINDOW_MS + 1500;

/** Stands in for the push service of the browser: one subscription, kept in the storage of the profile. */
function madeUpPushService(subscription: SubscriptionRequest) {
  const KEY = 'test.subscribed';
  const made = () =>
    ({
      endpoint: subscription.endpoint,
      options: {},
      toJSON: () => ({ ...subscription, expirationTime: null }),
      unsubscribe: async () => (localStorage.removeItem(KEY), true),
    }) as unknown as PushSubscription;
  PushManager.prototype.getSubscription = async () => (localStorage.getItem(KEY) ? made() : null);
  PushManager.prototype.subscribe = async () => (localStorage.setItem(KEY, '1'), made());
}

/** Tells the test of every question for permission, and does not change the answer. */
function reportQuestions() {
  const report = () => (window as unknown as { permissionAsked(): void }).permissionAsked();
  const ask = Notification.requestPermission.bind(Notification);
  Notification.requestPermission = () => (report(), ask());
}

/** What pushManager.subscribe of this browser really says: 'yes', or why not. */
async function canSubscribe(browser: Browser, url: string): Promise<string> {
  const context = await browser.newContext();
  await context.grantPermissions(['notifications'], { origin: url });
  const page = await context.newPage();
  await page.goto(url);
  const answer = await page.evaluate(async () => {
    const { pushManager } = await navigator.serviceWorker.ready;
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
    const applicationServerKey = await crypto.subtle.exportKey('raw', pair.publicKey);
    const subscribed = pushManager.subscribe({ userVisibleOnly: true, applicationServerKey }).then(
      () => 'yes',
      (error) => String(error),
    );
    return Promise.race([
      subscribed,
      new Promise<string>((resolve) => setTimeout(() => resolve('no answer in 15 seconds'), 15_000)),
    ]);
  });
  await context.close();
  return answer;
}

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name, exact: true });
const tab = openPage;
const newsRow = (page: Page) => page.getByRole('main').getByRole('link', { name: /^خبرها/ });
const turnOn = (page: Page) => page.getByRole('button', { name: 'خبرم کن', exact: true });
const pushSwitch = (page: Page) => page.getByRole('switch', { name: 'نوتیفیکیشن' });
const quietSwitch = (page: Page) => page.getByRole('switch', { name: 'ساعت سکوت' });
const quietTime = (page: Page, which: 'شروع' | 'پایان') => page.getByRole('combobox', { name: `${which} ساعت سکوت` });
const warning = (page: Page) => page.getByRole('heading', { name: /^آخرین خبر شما فرستاده نشد/ });
const shopRow = (page: Page, name: string) =>
  page.locator('li.item').filter({ has: page.locator('h3 > bdi, h4 > bdi', { hasText: new RegExp(`^${name}$`) }) });

async function openNews(page: Page) {
  await tab(page, 'خانه‌ی ما');
  await newsRow(page).click();
  await heading(page, 'خبرها').waitFor();
}

async function add(page: Page, name: string) {
  const box = page.getByRole('combobox', { name: 'افزودن به فهرست' });
  await box.fill(name);
  await box.press('Enter');
  await shopRow(page, name).waitFor();
}

async function until(what: string, isTrue: () => boolean | Promise<boolean>, patience = 10_000) {
  for (const start = Date.now(); !(await isTrue()); await sleep(50)) {
    if (Date.now() - start > patience) assert.fail(`not in time: ${what}`);
  }
}

/** Goes there with the Tab key alone. */
async function tabTo(page: Page, target: ReturnType<typeof pushSwitch>, what: string) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  for (let presses = 0; presses < 40; presses++) {
    await page.keyboard.press('Tab');
    if (await target.evaluate((element) => element === document.activeElement)) return;
  }
  assert.fail(`the Tab key does not reach ${what}`);
}

test('step 5, exit: news and notifications for two members', { timeout: 300_000 }, async (t: TestContext) => {
  let server = await startTestServer(t, { timing: TIMING });
  const { url } = server;
  const sql = openSql(t, server);

  type Row = { kind: string; status: string; attempts: number; payload: string };
  /** What is written down for a member, oldest first. */
  const deliveries = (name: string, kind: 'news' | 'test' = 'news') =>
    (
      sql
        .prepare(
          `SELECT d.kind, d.status, d.attempts, d.payload FROM deliveries d JOIN members m ON m.id = d.member_id
           WHERE m.name = ? AND d.kind = ? ORDER BY d.id`,
        )
        .all(name, kind) as Row[]
    ).map(({ payload, ...row }) => ({ ...row, ...(JSON.parse(payload) as PushMessage) }));
  const bodies = (name: string) => deliveries(name).map((one) => one.body);
  const settings = (name: string) => ({
    ...sql
      .prepare(
        `SELECT notify_push AS push, quiet_enabled AS quiet, quiet_start AS start, quiet_end AS end
         FROM members WHERE name = ?`,
      )
      .get(name)!,
  });
  const lastEvent = () => sql.prepare('SELECT coalesce(max(id), 0) AS id FROM events').get()!.id as number;
  /** The events after this one, and how long they took from first to last. */
  const eventsAfter = (id: number) => {
    const rows = sql.prepare('SELECT * FROM events WHERE id > ? ORDER BY id').all(id);
    const times = rows.map((row) => Number(row.created_at));
    return { count: rows.length, took: Math.max(...times) - Math.min(...times) };
  };

  const problems: string[] = [];
  const questions = { a: 0, b: 0 };
  const browserA = await launchBrowser(t);
  const real = await canSubscribe(browserA, url);
  t.diagnostic(
    real === 'yes'
      ? 'pushManager.subscribe works in this browser: the subscriptions are real'
      : `pushManager.subscribe does not work in this browser (${real}): the subscriptions are made up`,
  );
  async function newMember(browser: Browser, who: 'a' | 'b') {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    // Granting one permission refuses the others, so the clipboard of the invite card is named too.
    await context.grantPermissions(['notifications', 'clipboard-read', 'clipboard-write'], { origin: url });
    await context.exposeFunction('permissionAsked', () => void questions[who]++);
    await context.addInitScript(reportQuestions);
    if (real !== 'yes') await context.addInitScript(madeUpPushService, newSubscription());
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', (error) => problems.push(`${who}: ${error.message}`));
    return { context, page };
  }
  const { page: a, context: aContext } = await newMember(browserA, 'a');
  const { page: b } = await newMember(await launchBrowser(t), 'b');

  await a.goto(`${url}/#/setup/${server.setupCode}`);
  await a.getByLabel('نام خانه').fill('خانه‌ی ما');
  await a.getByLabel('نام شما').fill('مریم');
  await a.getByRole('button', { name: 'ساختن خانه' }).click();
  await heading(a, 'امروز').waitFor();
  await openPage(a, 'خرید');
  await tab(a, 'خانه‌ی ما');
  await a.getByRole('main').getByRole('link', { name: 'اعضا و دعوت' }).click();
  await a.getByRole('button', { name: 'ساختن پیوند دعوت' }).click();
  const invite = (await a.locator('.invite-card .link').textContent())!;
  // The page holds one back who leaves a link that was not copied.
  await a.getByRole('button', { name: 'کپی' }).click();
  // The link is made with the configured port, which a test server does not have.
  await b.goto(`${url}/${new URL(invite).hash}`);
  await b.getByLabel('نام شما').fill('علی');
  await b.getByRole('button', { name: 'ورود به خانه' }).click();
  await heading(b, 'امروز').waitFor();
  await openPage(b, 'خرید');

  await t.test('1: "notify me" turns the switch on, and nothing asked for permission before', async () => {
    await openNews(a);
    await turnOn(a).waitFor();
    assert.equal(await pushSwitch(a).count(), 0);
    assert.equal(questions.a, 0);
    await turnOn(a).click();
    await a.getByText('نوتیفیکیشن روشن است', { exact: true }).first().waitFor();
    await a.getByText('این دستگاه وصل است.').waitFor();
    assert.equal(await pushSwitch(a).isChecked(), true);
    assert.equal(questions.a, 1);
  });

  // Ali wants news too: only then does it mean something that he gets none about himself. And at night
  // the quiet hours that are on from the start would hold everything back.
  await openNews(b);
  await turnOn(b).click();
  await b.getByText('این دستگاه وصل است.').waitFor();
  for (const [page, name] of [[a, 'مریم'], [b, 'علی']] as const) {
    await quietSwitch(page).click();
    await until(`no quiet hours for ${name}`, () => settings(name).quiet === 0 && settings(name).push === 1);
  }
  await tab(b, 'خرید');

  await t.test('2: three items within the window are one piece of news, for the other member only', async () => {
    const before = lastEvent();
    for (const name of ['شیر', 'نان', 'پنیر']) await add(b, name);
    await until('three events', () => eventsAfter(before).count === 3);
    assert.ok(eventsAfter(before).took < WINDOW_MS, 'within the window');
    assert.equal(deliveries('مریم').length, 0, 'nothing before the window ends');
    await until('the news', () => deliveries('مریم').length > 0);
    await sleep(AFTER_WINDOW_MS);
    assert.deepEqual(
      deliveries('مریم').map(({ title, body, status }) => ({ title, body, status })),
      [{ title: 'آشپزباشی · علی', body: 'لازم: شیر، نان، پنیر', status: 'sent' }],
    );
    assert.equal(server.push.attempts.length, 1);
    assert.deepEqual(bodies('علی'), []);
  });

  await t.test('3: an item that comes and goes within the window is no news', async () => {
    const before = lastEvent();
    await add(b, 'ماست');
    await shopRow(b, 'ماست').getByRole('button', { name: 'گزینه‌های ماست' }).click();
    await b.getByRole('button', { name: 'ماست را از فهرست بردار' }).click();
    await until('both events', () => eventsAfter(before).count === 2);
    assert.ok(eventsAfter(before).took < WINDOW_MS, 'within the window');
    await sleep(AFTER_WINDOW_MS);
    assert.equal(deliveries('مریم').length, 1);
  });

  await t.test('4: what was bought is one piece of news', async () => {
    await shopRow(b, 'شیر').locator('.buy-button').click();
    await until('the news', () => deliveries('مریم').length > 1);
    await sleep(1000);
    assert.deepEqual(bodies('مریم').slice(1), ['خریده شد: شیر']);
  });

  await t.test('5: no news about what one did oneself', async () => {
    await tab(a, 'خرید');
    await add(a, 'برنج');
    // Ali gets it, so the window has ended for Maryam as well.
    await until('the news for the other', () => deliveries('علی').length === 1);
    assert.deepEqual(bodies('علی'), ['لازم: برنج']);
    await sleep(1000);
    assert.equal(deliveries('مریم').length, 2);
  });

  await t.test('6: the quiet hours hold the news back, and turning them off lets it go', async () => {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Tehran',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(Date.now());
    const half = Number(parts.slice(0, 2)) * 2 + (Number(parts.slice(3)) >= 30 ? 1 : 0);
    const time = (steps: number) =>
      `${String(Math.floor((steps % 48) / 2)).padStart(2, '0')}:${steps % 2 ? '30' : '00'}`;
    const [start, end] = [time(half), time(half + 4)];
    await openNews(a);
    await quietSwitch(a).click();
    await quietTime(a, 'شروع').selectOption(start);
    await quietTime(a, 'پایان').selectOption(end);
    await until('the quiet hours are saved', () => {
      const now = settings('مریم');
      return now.quiet === 1 && now.start === start && now.end === end;
    });
    await add(b, 'کره');
    await sleep(AFTER_WINDOW_MS);
    assert.equal(deliveries('مریم').length, 2, 'held back');
    await quietSwitch(a).click();
    await until('the news that waited', () => deliveries('مریم').length > 2);
    await sleep(1000);
    assert.deepEqual(bodies('مریم').slice(2), ['لازم: کره']);
  });

  await t.test('7: a restart within the window neither loses nor repeats the news', async () => {
    const before = lastEvent();
    await add(b, 'چای');
    await until('the event', () => eventsAfter(before).count === 1);
    const old = server;
    const sentByOld = old.push.attempts.length;
    await old.close();
    assert.equal(deliveries('مریم').length, 3, 'the server went before the window ended');
    server = await startTestServer(t, { timing: TIMING, dataDir: old.dataDir, port: Number(new URL(url).port) });
    await until('the news', () => deliveries('مریم').length > 3);
    await sleep(AFTER_WINDOW_MS);
    assert.deepEqual(bodies('مریم').slice(3), ['لازم: چای']);
    assert.equal(old.push.attempts.length, sentByOld);
    assert.equal(server.push.attempts.length, 1);
    // The pages find the new server by themselves.
    for (const page of [a, b]) await page.locator('.net').waitFor({ state: 'detached', timeout: 20_000 });
  });

  await t.test('8: after three failed attempts the member is told, and nobody else', async () => {
    const before = server.push.attempts.length;
    server.push.failNext(3);
    await add(b, 'قند');
    await until('the third attempt', () => deliveries('مریم').at(-1)!.status === 'failed');
    assert.deepEqual(
      deliveries('مریم').slice(4).map(({ body, attempts }) => ({ body, attempts })),
      [{ body: 'لازم: قند', attempts: 3 }],
    );
    assert.equal(server.push.attempts.length, before + 3);
    await tab(a, 'خانه‌ی ما');
    await a.getByRole('main').getByRole('link', { name: 'خبرهای آشپزخانه، آخرین خبر فرستاده نشد' }).waitFor();
    await newsRow(a).locator('.row-warning svg').waitFor();
    await newsRow(a).click();
    await warning(a).waitFor();

    await tab(b, 'خانه‌ی ما');
    await newsRow(b).waitFor();
    await sleep(1000);
    assert.equal(await newsRow(b).locator('.row-warning').count(), 0);
    assert.doesNotMatch((await newsRow(b).getAttribute('aria-label'))!, /فرستاده نشد/);
    await newsRow(b).click();
    await b.getByText('این دستگاه وصل است.').waitFor();
    assert.equal(await warning(b).count(), 0);
    await tab(b, 'خرید');
  });

  await t.test('9: a test message, and help when it did not arrive', async () => {
    await a.getByRole('button', { name: 'خبر آزمایشی' }).click();
    await a.getByText(/رسید؟$/).waitFor();
    assert.deepEqual(
      deliveries('مریم', 'test').map(({ title, body, status }) => ({ title, body, status })),
      [{ title: 'آشپزباشی', body: 'این یک خبر آزمایشی است', status: 'sent' }],
    );
    await a.getByRole('button', { name: 'نه، نرسید' }).click();
    await a.getByRole('heading', { name: 'این‌ها را ببینید' }).waitFor();
    assert.equal(await a.locator('.news-not li').count(), 3);
    await a.getByText('می‌توانید خبرهای خانه را با پیامک هم بگیرید.').waitFor();
    assert.equal(deliveries('علی', 'test').length, 0);
  });

  await t.test('10: a push message becomes a notification with its title and text', async () => {
    const cdp = await aContext.newCDPSession(a);
    let registrationId = '';
    cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
      registrationId = registrations.find((one) => !one.isDeleted)?.registrationId ?? registrationId;
    });
    await cdp.send('ServiceWorker.enable');
    await until('the registration', () => registrationId !== '');
    const message = { title: 'آشپزباشی', body: 'لازم: شیر، نان\nخریده شد: تخم‌مرغ' };
    const data = JSON.stringify({ ...message, tag: 'sabad-news', url: '/' });
    await cdp.send('ServiceWorker.deliverPushMessage', { origin: url, registrationId, data });
    // Headless, a list that is read at once after showing comes back empty, and stays so.
    await sleep(2000);
    const shown = await a.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      return (await registration.getNotifications()).map(({ title, body }) => ({ title, body }));
    });
    assert.deepEqual(shown, [message]);
  });

  await t.test('11: no news once the switch is off', async () => {
    const before = deliveries('مریم').length;
    await pushSwitch(a).click();
    await turnOn(a).waitFor();
    await until('it is saved', () => settings('مریم').push === 0);
    await add(b, 'عسل');
    await sleep(AFTER_WINDOW_MS);
    assert.equal(deliveries('مریم').length, before);
  });

  await t.test('12: no sideways scrolling, and every switch moves with the keyboard', async () => {
    async function fitsEverywhere(state: string) {
      for (const width of [320, 390, 1280]) {
        await a.setViewportSize({ width, height: 844 });
        const extra = await a.evaluate(() => {
          const { scrollWidth, clientWidth } = document.documentElement;
          const outside = [...document.querySelectorAll('.news *')].filter((element) => {
            const box = element.getBoundingClientRect();
            return !element.closest('.visually-hidden') && box.width > 0 && (box.left < -1 || box.right > clientWidth + 1);
          });
          return { scroll: scrollWidth - clientWidth, outside: outside.map((element) => element.className || element.tagName) };
        });
        assert.deepEqual(extra, { scroll: 0, outside: [] }, `${state} at ${width}px`);
      }
      await a.setViewportSize({ width: 390, height: 844 });
    }
    await fitsEverywhere('off');
    await tabTo(a, turnOn(a), 'the button');
    await a.keyboard.press('Enter');
    await a.getByText('این دستگاه وصل است.').waitFor();
    await until('on is saved', () => settings('مریم').push === 1);

    await tabTo(a, quietSwitch(a), 'the switch of the quiet hours');
    await a.keyboard.press('Space');
    await quietTime(a, 'شروع').waitFor();
    await until('quiet hours on is saved', () => settings('مریم').quiet === 1);
    await fitsEverywhere('on, with quiet hours');
    await tabTo(a, quietSwitch(a), 'the switch of the quiet hours');
    await a.keyboard.press('Space');
    await until('quiet hours off is saved', () => settings('مریم').quiet === 0);
    assert.equal(await quietSwitch(a).isChecked(), false);

    await tabTo(a, pushSwitch(a), 'the switch of the notifications');
    await a.keyboard.press('Space');
    await turnOn(a).waitFor();
    await until('off is saved', () => settings('مریم').push === 0);
  });

  assert.deepEqual(problems, []);
});
