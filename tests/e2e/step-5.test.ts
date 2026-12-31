// Step 5 from the outside: two separate profiles of the installed Chromium on the built app. The push
// services are stood in for twice: the server has the fake sender, and because a headless browser has
// none to subscribe with, pushManager gives a made-up subscription. The numbers are the points that the
// step has to prove. Needs `npm run build`.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { type TestContext, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Browser, BrowserContextOptions, Page } from 'playwright-core';
import type { PushMessage, SubscriptionRequest } from '../../core/api.ts';
import { launchBrowser } from '../helpers/browser.ts';
import { addMember, newSubscription, openSql, startTestServer, type TestServer } from '../helpers/server.ts';
import { openPage } from '../helpers/pages.ts';

const WINDOW_MS = 2500;
const TIMING = { pushWindowMs: WINDOW_MS, tickMs: 200, retryDelaysMs: [500, 1000], outageDelaysMs: [] };

/** Counts the questions for permission, and keeps one subscription per profile in its storage. */
function stubPush(subscription: SubscriptionRequest) {
  const counted = window as unknown as { asked: number };
  counted.asked = 0;
  const ask = Notification.requestPermission.bind(Notification);
  Notification.requestPermission = () => (counted.asked++, ask());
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

type Device = BrowserContextOptions & {
  /** Without it, the browser's own pushManager. */
  stub?: boolean;
  grant?: boolean;
  init?: () => void;
  cookie?: string;
};

async function newDevice(t: TestContext, browser: Browser, server: TestServer, problems: string[], device: Device = {}) {
  const { stub = true, grant = true, init, cookie, ...options } = device;
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, ...options });
  // Granting one permission refuses the others, so the clipboard of the invite card is named too.
  if (grant) await context.grantPermissions(['notifications', 'clipboard-read', 'clipboard-write'], { origin: server.url });
  if (stub) await context.addInitScript(stubPush, newSubscription());
  if (init) await context.addInitScript(init);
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

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name, exact: true });
const pushSwitch = (page: Page) => page.getByRole('switch', { name: 'نوتیفیکیشن' });
const quietSwitch = (page: Page) => page.getByRole('switch', { name: 'ساعت سکوت' });
const turnOn = (page: Page) => page.getByRole('button', { name: 'خبرم کن', exact: true });
const testButton = (page: Page) => page.getByRole('button', { name: 'خبر آزمایشی' });
const warning = (page: Page) => page.getByRole('heading', { name: /^آخرین خبر شما فرستاده نشد/ });
const asked = (page: Page) => page.evaluate(() => (window as unknown as { asked: number }).asked);
const focused = (page: Page) =>
  page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent);

async function openNews(page: Page) {
  await openPage(page, 'خانه‌ی ما');
  await page.getByRole('main').getByRole('link', { name: /^خبرها/ }).click();
  await heading(page, 'خبرها').waitFor();
}

async function add(page: Page, name: string) {
  const box = page.getByRole('combobox', { name: 'افزودن به فهرست' });
  await box.fill(name);
  await box.press('Enter');
}

async function noSidewaysScroll(page: Page, where: string) {
  const extra = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.equal(extra, 0, `horizontal scroll: ${where}`);
}

async function until(what: string, isTrue: () => boolean | Promise<boolean>, patience = 8000) {
  for (const start = Date.now(); !(await isTrue()); await sleep(100)) {
    if (Date.now() - start > patience) assert.fail(`not in time: ${what}`);
  }
}

test('step 5: the news page and the notifications', { timeout: 300_000 }, async (t) => {
  const server = await startTestServer(t, { timing: TIMING });
  const sql = openSql(t, server);
  const subscriptions = (name: string) =>
    sql
      .prepare('SELECT count(*) AS n FROM push_subscriptions p JOIN members m ON m.id = p.member_id WHERE m.name = ?')
      .get(name)!.n as number;
  const sent = () =>
    server.push.attempts.map((attempt) => ({
      ...(attempt.delivery.payload as PushMessage),
      memberId: attempt.delivery.memberId,
      kind: attempt.delivery.kind,
    }));
  const problems: string[] = [];
  const browser = await launchBrowser(t);
  const { page: a, context: aContext } = await newDevice(t, browser, server, problems);
  const { page: b, context: bContext } = await newDevice(t, await launchBrowser(t), server, problems);

  await a.goto(`${server.url}/#/setup/${server.setupCode}`);
  await a.getByLabel('نام خانه').fill('خانه‌ی ما');
  await a.getByLabel('نام شما').fill('مریم');
  await a.getByRole('button', { name: 'ساختن خانه' }).click();
  await heading(a, 'امروز').waitFor();
  await openPage(a, 'خرید');
  await openPage(a, 'خانه‌ی ما');
  await a.getByRole('main').getByRole('link', { name: 'اعضا و دعوت' }).click();
  await a.getByRole('button', { name: 'ساختن پیوند دعوت' }).click();
  const invite = (await a.locator('.invite-card .link').textContent())!;
  await a.getByRole('button', { name: 'کپی' }).click();
  // The link is made with the configured port, which a test server does not have.
  await b.goto(`${server.url}/${new URL(invite).hash}`);
  await b.getByLabel('نام شما').fill('علی');
  await b.getByRole('button', { name: 'ورود به خانه' }).click();
  await heading(b, 'امروز').waitFor();
  await openPage(b, 'خرید');
  await a.goto(`${server.url}/#/`);

  // 1: off at first, and nothing asks for the permission before the tap.
  await openPage(a, 'خانه‌ی ما');
  await a.getByRole('link', { name: 'خبرهای آشپزخانه، خاموش' }).click();
  await heading(a, 'خبرها').waitFor();
  assert.equal(await focused(a), 'خبرها');
  await a.getByRole('figure', { name: 'نمونه‌ی خبر' }).waitFor();
  await a.getByText('شب‌ها از ۲۲:۳۰ تا ۷:۳۰ خبری نمی‌آید.').waitFor();
  assert.equal(await a.getByRole('switch').count(), 0, 'only one thing to do while off');
  assert.equal(await testButton(a).count(), 0);
  assert.equal(await asked(a), 0);
  await turnOn(a).click();
  await a.getByText('این دستگاه وصل است.').waitFor();
  assert.equal(await pushSwitch(a).isChecked(), true);
  assert.equal(await pushSwitch(a).evaluate((element) => element === document.activeElement), true);
  assert.equal(await asked(a), 1);
  assert.equal(subscriptions('مریم'), 1);
  // Whatever the time of day is, the quiet hours must not hold the news of the next points back.
  await quietSwitch(a).click();
  await a.getByText('خبرها در هر ساعتی می‌آیند.').waitFor();
  await a.getByText('ذخیره شد').waitFor();
  assert.equal(await a.getByRole('combobox').count(), 0, 'no times while off');

  // 2: three things within the window are one notification, and none for who added them.
  for (const name of ['شیر', 'نان', 'پنیر']) await add(b, name);
  await until('the news of three items', () => server.push.attempts.length === 1);
  await sleep(1000);
  assert.equal(server.push.attempts.length, 1);
  assert.equal(sent()[0]!.title, 'آشپزباشی · علی');
  assert.equal(sent()[0]!.body, 'لازم: شیر، نان، پنیر');
  assert.equal(subscriptions('علی'), 0);

  // 8: three failed attempts show on the page and the row of that member only.
  server.push.failNext(3);
  await add(b, 'قند');
  await until('three attempts', () => server.push.attempts.length === 4);
  await a.getByRole('link', { name: 'بازگشت به خانه‌ی ما' }).click();
  await a.getByRole('link', { name: 'خبرهای آشپزخانه، آخرین خبر فرستاده نشد' }).waitFor();
  assert.equal(await a.evaluate(() => document.activeElement?.getAttribute('data-row')), 'notifications');
  await openNews(a);
  await warning(a).waitFor();
  assert.match((await warning(a).textContent())!, /\(امروز [۰-۹]{1,2}:[۰-۹]{2}\)\.$/);
  await a.getByText('سرویس نوتیفیکیشن جواب نداد.').waitFor();
  assert.equal(await testButton(a).count(), 1, 'the test has one place');
  assert.equal(await a.locator('.news-alert').getByRole('button', { name: 'خبر آزمایشی' }).count(), 1);
  await openNews(b);
  await turnOn(b).waitFor();
  assert.equal(await warning(b).count(), 0);
  await openPage(b, 'خرید');

  // 9: a test, and both answers to "did it arrive?".
  await testButton(a).click();
  await a.getByText('خبر آزمایشی فرستاده شد. رسید؟').waitFor();
  assert.equal(await focused(a), 'خبر آزمایشی فرستاده شد. رسید؟');
  assert.equal(sent().filter((one) => one.kind === 'test').length, 1);
  await a.getByRole('button', { name: 'نه، نرسید' }).click();
  await a.getByText('می‌توانید خبرهای خانه را با پیامک هم بگیرید.').waitFor();
  assert.equal(await focused(a), 'این‌ها را ببینید');
  assert.equal(await a.locator('.news-not li').count(), 3);
  await a.getByRole('button', { name: 'دوباره امتحان می‌کنم' }).click();
  await testButton(a).click();
  await a.getByRole('button', { name: 'بله، رسید' }).click();
  await a.getByText('خوب است. خبرها به این دستگاه می‌رسند.').waitFor();
  // After five seconds the warning is gone and the button is back under the switch.
  await warning(a).waitFor({ state: 'detached' });
  await a.locator('.news-good').waitFor({ state: 'detached' });
  await testButton(a).click();
  await a.getByRole('button', { name: 'بله، رسید' }).click();
  await a.locator('.news-good').waitFor({ state: 'detached' });
  // The fourth test in ten minutes.
  await testButton(a).click();
  await a.getByRole('alert').getByText('سه خبر آزمایشی فرستاده‌اید').waitFor();
  assert.equal(await testButton(a).getAttribute('aria-disabled'), 'true');

  // 10: a push message to the service worker becomes a notification; a tap leads to the shopping tab.
  const cdp = await aContext.newCDPSession(a);
  let registrationId = '';
  cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
    registrationId = registrations.find((one) => !one.isDeleted)?.registrationId ?? registrationId;
  });
  await cdp.send('ServiceWorker.enable');
  await until('the registration', () => registrationId !== '');
  const push = (data: string) =>
    cdp.send('ServiceWorker.deliverPushMessage', { origin: server.url, registrationId, data });
  /** Headless, a list that is read at once after showing comes back empty, and stays so. */
  const notifications = async () => {
    await sleep(2000);
    return a.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      return (await registration.getNotifications()).map(({ title, body, dir, lang }) => ({ title, body, dir, lang }));
    });
  };
  await push(JSON.stringify({ title: 'آشپزباشی', body: 'لازم: شیر', tag: 'sabad-news', url: '/#/shop' }));
  assert.deepEqual(await notifications(), [{ title: 'آشپزباشی', body: 'لازم: شیر', dir: 'rtl', lang: 'fa' }]);
  await push('not json');
  const bodies = (await notifications()).map((one) => one.body);
  assert.ok(bodies.includes('فهرست خرید عوض شد'), 'the general notification');
  assert.ok(bodies.includes('لازم: شیر'), 'and the unread one stays');
  const worker = aContext.serviceWorkers()[0]!;
  await worker.evaluate(async () => {
    // The types of this file are those of a page, not of a worker.
    const scope = globalThis as unknown as {
      registration: ServiceWorkerRegistration;
      NotificationEvent: new (type: string, init: object) => Event;
      dispatchEvent(event: Event): void;
    };
    const [notification] = await scope.registration.getNotifications();
    try {
      scope.dispatchEvent(new scope.NotificationEvent('notificationclick', { notification }));
    } catch {
      // An event made by hand cannot be waited for; what the handler does has started by then.
    }
  });
  await heading(a, 'فهرست خرید').waitFor();
  await until('the focus on the title', async () => (await focused(a)) === 'فهرست خرید');

  // 6: within the quiet hours nothing is sent; turning them off lets the same news through.
  await openNews(a);
  await quietSwitch(a).click();
  const [from, to] = await a.evaluate(() => {
    const now = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Tehran',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(Date.now());
    const half = Number(now.slice(0, 2)) * 2 + (Number(now.slice(3)) >= 30 ? 1 : 0);
    const time = (steps: number) =>
      `${String(Math.floor((steps % 48) / 2)).padStart(2, '0')}:${steps % 2 ? '30' : '00'}`;
    return [time(half), time(half + 4)];
  });
  await a.getByRole('combobox', { name: 'شروع ساعت سکوت' }).selectOption(from!);
  await a.getByRole('combobox', { name: 'پایان ساعت سکوت' }).selectOption(to!);
  await a.getByText('الان ساعت سکوت است.').waitFor();
  await a.getByText('ذخیره شد').waitFor();
  const before = server.push.attempts.length;
  await add(b, 'کره');
  await sleep(WINDOW_MS + 1500);
  assert.equal(server.push.attempts.length, before);
  await quietSwitch(a).click();
  await until('the news that waited', () => server.push.attempts.length === before + 1);
  assert.equal(sent().at(-1)!.body, 'لازم: کره');

  // Equal times are said and not saved.
  await quietSwitch(a).click();
  await a.getByRole('combobox', { name: 'پایان ساعت سکوت' }).selectOption(from!);
  await a.getByText('ساعت شروع و پایان یکی است. یکی را عوض کنید.').waitFor();
  const quiet = () => sql.prepare(`SELECT quiet_enabled AS enabled, quiet_end AS end FROM members WHERE name = 'مریم'`).get()!;
  await until('the switch is saved', () => quiet().enabled === 1);
  await sleep(1000);
  assert.deepEqual({ ...quiet() }, { enabled: 1, end: to }, 'the switch is saved, the equal times are not');
  // A save that fails puts the old time back, and can be tried again.
  await a.route('**/api/me/notifications', (route) =>
    route.request().method() === 'PATCH' ? route.abort() : route.continue(),
  );
  await a.getByRole('combobox', { name: 'پایان ساعت سکوت' }).selectOption('12:00');
  await a.getByText('ذخیره نشد. ساعت قبلی سر جایش ماند.').waitFor();
  assert.equal(await a.getByRole('combobox', { name: 'پایان ساعت سکوت' }).inputValue(), to);
  // And so does the switch.
  await pushSwitch(a).click();
  await a.getByText('خاموش نشد. اتصال اینترنت را بررسی کنید.').waitFor();
  assert.equal(await pushSwitch(a).isChecked(), true);
  await a.unroute('**/api/me/notifications');
  await a.locator('.news-unsaved').getByRole('button', { name: 'تلاش دوباره' }).click();
  await a.getByText('ذخیره شد').waitFor();
  assert.equal(sql.prepare(`SELECT quiet_end AS end FROM members WHERE name = 'مریم'`).get()!.end, '12:00');
  await quietSwitch(a).click();
  await a.getByText('خبرها در هر ساعتی می‌آیند.').waitFor();

  // 12: no sideways scrolling at any width, and the switches move with the keyboard.
  for (const width of [320, 390, 1280]) {
    await a.setViewportSize({ width, height: 844 });
    await noSidewaysScroll(a, `the news page at ${width}px`);
  }
  await a.setViewportSize({ width: 320, height: 640 });
  await a.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  await noSidewaysScroll(a, 'the news page at 320px with text at 200%');
  await a.evaluate(() => (document.documentElement.style.fontSize = ''));
  await a.setViewportSize({ width: 390, height: 844 });
  await quietSwitch(a).press(' ');
  await a.getByRole('combobox', { name: 'شروع ساعت سکوت' }).waitFor();
  await a.getByText('ذخیره شد').waitFor();
  await quietSwitch(a).press(' ');
  await a.getByText('خبرها در هر ساعتی می‌آیند.').waitFor();

  // Without a connection the values stay to be seen, and nothing can be changed.
  await aContext.setOffline(true);
  await a.getByText('اینترنت قطع است. تنظیم خبرها با وصل شدن دوباره باز می‌شود.').first().waitFor();
  assert.equal(await pushSwitch(a).getAttribute('aria-disabled'), 'true');
  assert.equal(await testButton(a).getAttribute('aria-disabled'), 'true');
  await pushSwitch(a).click({ force: true });
  assert.equal(await pushSwitch(a).isChecked(), true);
  await aContext.setOffline(false);
  await a.locator('.net').waitFor({ state: 'detached' });

  // 11: off with the keyboard; no news after that. And back again.
  await pushSwitch(a).press(' ');
  await turnOn(a).waitFor();
  await a.getByText('نوتیفیکیشن خاموش شد.').waitFor();
  await until('the device is taken off', () => subscriptions('مریم') === 0);
  const count = server.push.attempts.length;
  await add(b, 'چای');
  await sleep(WINDOW_MS + 1500);
  assert.equal(server.push.attempts.length, count);
  await a.getByRole('button', { name: 'برگردان' }).click();
  await a.getByText('این دستگاه وصل است.').waitFor();
  assert.equal(subscriptions('مریم'), 1);

  // A lost subscription is made again when the app opens, without a question.
  await a.evaluate(() => localStorage.removeItem('test.subscribed'));
  sql.prepare('DELETE FROM push_subscriptions').run();
  await a.reload();
  await until('connected again', () => subscriptions('مریم') === 1);
  await a.getByText('این دستگاه وصل است.').waitFor();
  assert.equal(await asked(a), 0);

  // The same member on other devices.
  const cookie = (await aContext.cookies()).map((one) => `${one.name}=${one.value}`).join('; ');
  const other = async (device: Device) => {
    const { page } = await newDevice(t, browser, server, problems, { cookie, ...device });
    await page.goto(`${server.url}/#/more/notifications`);
    await page.getByText('این دستگاه هنوز وصل نیست.').waitFor();
    return page;
  };
  const connect = (page: Page) => page.getByRole('button', { name: 'در این دستگاه هم خبرم کن' });

  const undecided = await other({
    grant: false,
    init: () => {
      Object.defineProperty(Notification, 'permission', { get: () => 'default' });
      Notification.requestPermission = async () => 'default';
    },
  });
  await connect(undecided).click();
  await undecided.getByText('اجازه داده نشد. هر وقت خواستید دوباره امتحان کنید.').waitFor();
  assert.equal(await testButton(undecided).count(), 0);

  const denied = await other({
    grant: false,
    init: () => void Object.defineProperty(Notification, 'permission', { get: () => 'denied' }),
  });
  await denied.getByText('اجازه‌ی نوتیفیکیشن برای این برنامه بسته است.').waitFor();
  assert.equal(await connect(denied).count(), 0);

  const old = await other({ stub: false, init: () => void delete (window as { PushManager?: unknown }).PushManager });
  await old.getByText('این مرورگر نوتیفیکیشن را پشتیبانی نمی‌کند.').waitFor();

  const iphone = await other({
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1',
  });
  await iphone.getByText('اول برنامه را به صفحه‌ی اصلی اضافه کنید').waitFor();
  await iphone.getByRole('link', { name: 'راهنمای نصب' }).click();
  await heading(iphone, 'راهنمای نصب').waitFor();

  // The browser's own pushManager: headless, it has no push service to subscribe with.
  const own = await other({ stub: false });
  await connect(own).click();
  await own.getByText('این مرورگر نتوانست به سرویس نوتیفیکیشن وصل شود.').waitFor({ timeout: 30_000 });
  assert.equal(subscriptions('مریم'), 1);

  // Signing out takes the device off, on the server and in the browser.
  await a.getByRole('link', { name: 'بازگشت به خانه‌ی ما' }).click();
  await a.getByRole('button', { name: 'خروج از آشپزباشی در این دستگاه' }).click();
  await a.getByRole('button', { name: 'خارج می‌شوم' }).click();
  await until('signed out', async () => (await a.getByRole('navigation').count()) === 0);
  assert.equal(subscriptions('مریم'), 0);
  await until('unsubscribed', async () => (await a.evaluate(() => localStorage.getItem('test.subscribed'))) === null);

  // 7: the server goes within the window; after the restart the news comes exactly once.
  await openNews(b);
  await turnOn(b).click();
  await b.getByText('این دستگاه وصل است.').waitFor();
  await quietSwitch(b).click();
  await b.getByText('ذخیره شد').waitFor();
  const third = addMember(sql, 'سارا');
  const op = { opId: randomUUID(), type: 'add', name: 'زعفران' };
  assert.equal((await server.post('/api/ops', op, { cookie: third })).status, 200);
  const early = server.push.attempts.length;
  await server.close();
  const again = await startTestServer(t, { timing: TIMING, dataDir: server.dataDir });
  await until('the news after the restart', () => again.push.attempts.length === 1);
  await sleep(1000);
  assert.equal(server.push.attempts.length, early);
  assert.equal(again.push.attempts.length, 1);
  assert.equal((again.push.attempts[0]!.delivery.payload as PushMessage).body, 'لازم: زعفران');

  assert.deepEqual(problems, []);
});
