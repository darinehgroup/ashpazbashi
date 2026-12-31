// The interface against the real server, in the installed Chromium. Needs `npm run build`.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import type { Browser, BrowserContextOptions, Page } from 'playwright-core';
import { installClock, launchBrowser } from '../helpers/browser.ts';
import { DAY, errorOf, fakeClock, setupHome, startTestServer, type TestServer, tempDir } from '../helpers/server.ts';
import { openPage, OUR_HOME, profile } from '../helpers/pages.ts';

/** A page with its own cookies. Problems it reports are checked when the test ends. */
async function freshPage(t: TestContext, browser: Browser, options: BrowserContextOptions = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  return page;
}

/** Collects script errors, CSP violations and requests to other hosts. */
function watch(page: Page, server: TestServer) {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => {
    // Chromium also logs every error status, such as the expected 401.
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(message.text());
  });
  page.on('request', (request) => {
    if (!request.url().startsWith(server.url)) problems.push(`foreign request: ${request.url()}`);
  });
  return problems;
}

async function start(t: TestContext, options: Parameters<typeof startTestServer>[1] = {}) {
  const server = await startTestServer(t, options);
  const browser = await launchBrowser(t);
  return { server, browser, link: `${server.url}/#/setup/${server.setupCode}` };
}

const homeName = (page: Page) => page.getByLabel('نام خانه');
const memberName = (page: Page) => page.getByLabel('نام شما');
const create = (page: Page) => page.getByRole('button', { name: 'ساختن خانه' });
const retry = (page: Page) => page.getByRole('button', { name: 'تلاش دوباره' });
const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name });
const logoutRow = (page: Page) => page.getByRole('button', { name: 'خروج از آشپزباشی در این دستگاه' });
const confirmLogout = (page: Page) => page.getByRole('button', { name: 'خارج می‌شوم' });

async function fillAndCreate(page: Page, home = 'خانه‌ی ما', member = 'مریم') {
  await homeName(page).fill(home);
  await memberName(page).fill(member);
  await create(page).click();
}

async function noSidewaysScroll(page: Page, where: string) {
  const extra = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.equal(extra, 0, `horizontal scroll: ${where}`);
}

const focused = (page: Page) =>
  page.evaluate(() => {
    const element = document.activeElement!;
    return element.getAttribute('aria-label') ?? (element as HTMLInputElement).labels?.[0]?.textContent ?? element.textContent;
  });

test('from the setup link to the shell, and out again', async (t) => {
  const { server, browser, link } = await start(t);
  const page = await freshPage(t, browser);
  const problems = watch(page, server);

  await page.goto(server.url);
  await heading(page, 'این خانه هنوز راه‌اندازی نشده است.').waitFor();
  await page.getByText('پیوند راه‌اندازی را از لاگ سرور باز کنید.').waitFor();
  assert.equal(await page.getByRole('button').count(), 0);

  await page.goto(link);
  await heading(page, 'به آشپزباشی خوش آمدید').waitFor();
  assert.equal(await page.title(), 'راه‌اندازی خانه | آشپزباشی');
  assert.equal(await page.locator('html').getAttribute('lang'), 'fa');
  assert.equal(await page.locator('html').getAttribute('dir'), 'rtl');
  await homeName(page).waitFor();
  assert.equal(await homeName(page).getAttribute('autocomplete'), 'off');
  assert.ok(page.url().includes(server.setupCode), 'the code stays in the address until the end');
  assert.equal(await page.evaluate(() => document.fonts.check('16px "Vazirmatn Variable"', 'سبد')), true);

  await fillAndCreate(page);
  await heading(page, 'امروز').waitFor();
  await page.getByText('خانه ساخته شد. شما مدیر خانه هستید.').waitFor();
  assert.equal(page.url(), `${server.url}/#/`);
  assert.equal(await focused(page), 'امروز');
  const tabs = page.getByRole('navigation', { name: 'بخش‌های آشپزباشی' }).getByRole('link');
  assert.deepEqual(await tabs.allTextContents(), ['امروز', 'غذاها', 'خرید', 'آشپزخانه']);
  assert.equal(await tabs.nth(0).getAttribute('aria-current'), 'page');

  await tabs.nth(3).click();
  await page.getByText('هنوز قلمی در خانه ثبت نشده است').waitFor();
  assert.equal(await tabs.nth(3).getAttribute('aria-current'), 'page');
  assert.equal(await tabs.nth(0).getAttribute('aria-current'), null);
  assert.equal(await page.title(), 'آشپزخانه | آشپزباشی');
  await profile(page).click();
  const card = page.getByRole('region', { name: 'اطلاعات خانه و عضویت' });
  assert.match((await card.textContent())!, /خانه‌ی ما.*مریم.*مدیر/);
  await page.goBack();
  await heading(page, 'آشپزخانه').waitFor();

  await page.reload();
  await page.getByText('هنوز قلمی در خانه ثبت نشده است').waitFor();

  // The used link in a fresh browser, and a made-up one: both say that the home exists.
  for (const address of [link, `${server.url}/#/setup/AAAA-AAAA-AAAA`]) {
    const other = await freshPage(t, browser);
    await other.goto(address);
    await heading(other, 'این خانه قبلاً ساخته شده است').waitFor();
    await other.getByText('برای ورود، از مدیر خانه پیوند دعوت بگیرید.').waitFor();
    assert.equal(await other.locator('input, button').count(), 0);
  }
  // A signed-in device goes straight to the page of today.
  await page.goto(link);
  await heading(page, 'امروز').waitFor();
  assert.equal(page.url(), `${server.url}/#/`);

  await openPage(page, OUR_HOME);
  await logoutRow(page).click();
  await page.getByRole('dialog', { name: 'خروج از حساب' }).getByText('از آشپزباشی در این دستگاه خارج می‌شوید؟').waitFor();
  await confirmLogout(page).click();
  await heading(page, 'برای ورود، از مدیر خانه پیوند دعوت بگیرید.').waitFor();
  await page.getByText('از این دستگاه خارج شدید.').waitFor();
  await page.goBack();
  await heading(page, 'برای ورود، از مدیر خانه پیوند دعوت بگیرید.').waitFor();
  assert.equal(await page.getByRole('navigation').count(), 0);
  await page.reload();
  await heading(page, 'برای ورود، از مدیر خانه پیوند دعوت بگیرید.').waitFor();
  assert.deepEqual(problems, []);
});

test('a setup link that is not valid shows no form', async (t) => {
  const { server, browser } = await start(t);
  const page = await freshPage(t, browser);
  await page.goto(`${server.url}/#/setup/AAAA-AAAA-AAAA`);
  await heading(page, 'این پیوند دیگر معتبر نیست').waitFor();
  await page.getByText('سرور را دوباره راه‌اندازی کنید').waitFor();
  assert.equal(await page.locator('input, button').count(), 0);
  // Changing only the hash, without a reload, checks the new code.
  await page.evaluate((code) => (location.hash = `#/setup/${code}`), server.setupCode);
  await homeName(page).waitFor();
});

test('the fields are checked before anything is sent', async (t) => {
  const { server, browser, link } = await start(t);
  const page = await freshPage(t, browser);
  let posts = 0;
  page.on('request', (request) => request.url().endsWith('/api/setup') && posts++);
  await page.goto(link);
  await homeName(page).waitFor();
  assert.equal(await page.locator('.field-error').count(), 0);

  await create(page).click();
  await page.getByText('نام خانه را بنویسید.').waitFor();
  await page.getByText('نام خود را بنویسید.').waitFor();
  assert.equal(await focused(page), 'نام خانه');
  assert.equal(await homeName(page).getAttribute('aria-invalid'), 'true');
  const describedBy = await homeName(page).getAttribute('aria-describedby');
  assert.equal(await page.locator(`[id="${describedBy}"]`).textContent(), 'نام خانه را بنویسید.');

  // A long name is not cut silently, and its message goes once the value is right.
  await homeName(page).fill('ا'.repeat(41));
  await page.getByText('نام خانه باید ۴۰ نویسه یا کمتر باشد.').waitFor();
  assert.equal((await homeName(page).inputValue()).length, 41);
  await memberName(page).fill('م'.repeat(31));
  await page.getByText('نام شما باید ۳۰ نویسه یا کمتر باشد.').waitFor();
  await homeName(page).fill('خانه');
  assert.equal(await homeName(page).getAttribute('aria-invalid'), null);
  await memberName(page).fill('   ');
  await create(page).click();
  await page.getByText('نام خود را بنویسید.').waitFor();
  assert.equal(await focused(page), 'نام شما');
  assert.equal(posts, 0);
  assert.equal((await errorOf(await server.request('/api/session'))).setupNeeded, true);
});

test('a slow request is sent only once', async (t) => {
  const { browser, link } = await start(t);
  const page = await freshPage(t, browser);
  let posts = 0;
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/setup', async (route) => {
    posts++;
    await held;
    await route.continue();
  });
  await page.goto(link);
  await fillAndCreate(page);
  const busy = page.getByRole('button', { name: 'در حال ساختن خانه…' });
  assert.equal(await busy.getAttribute('aria-disabled'), 'true');
  assert.equal(await homeName(page).getAttribute('readonly'), '');
  await busy.click({ force: true });
  await memberName(page).press('Enter');
  release();
  await heading(page, 'امروز').waitFor();
  assert.equal(posts, 1);
});

test('a lost connection keeps the values and allows another try', async (t) => {
  const { browser, link } = await start(t);
  const page = await freshPage(t, browser);
  await page.route('**/api/codes/check', (route) => route.abort());
  await page.goto(link);
  await page.getByRole('alert').getByText('پیوند بررسی نشد. اتصال اینترنت را بررسی کنید.').waitFor();
  await page.unroute('**/api/codes/check');
  await retry(page).click();

  await page.route('**/api/setup', (route) => route.abort());
  await fillAndCreate(page);
  await page.getByRole('alert').getByText('ساختن خانه تأیید نشد. اتصال اینترنت را بررسی کنید.').waitFor();
  assert.equal(await homeName(page).inputValue(), 'خانه‌ی ما');
  assert.equal(await memberName(page).inputValue(), 'مریم');
  await page.unroute('**/api/setup');
  await retry(page).click();
  await heading(page, 'امروز').waitFor();
});

test('a lost answer is looked up before the home is made again', async (t) => {
  const { browser, link } = await start(t);
  const page = await freshPage(t, browser);
  let posts = 0;
  // The server does its work, but the answer never reaches the page.
  await page.route('**/api/setup', async (route) => {
    posts++;
    await route.fetch();
    await route.abort();
  });
  await page.goto(link);
  await fillAndCreate(page);
  await page.getByRole('alert').waitFor();
  await retry(page).click();
  await heading(page, 'امروز').waitFor();
  assert.equal(posts, 1);
});

// The tab has seen "not set up yet" before it learns otherwise; going back must not show that again.
for (const when of ['before the link is opened', 'while the form is open', 'while the form is open and then offline']) {
  test(`a home made elsewhere ${when}`, async (t) => {
    const { server, browser } = await start(t);
    const page = await freshPage(t, browser);
    await page.goto(server.url);
    await heading(page, 'این خانه هنوز راه‌اندازی نشده است.').waitFor();
    const openLink = () => page.evaluate((code) => (location.hash = `#/setup/${code}`), server.setupCode);

    if (when === 'before the link is opened') {
      await setupHome(server);
      await openLink();
    } else {
      await openLink();
      await homeName(page).waitFor();
      await setupHome(server);
      // The answer to the form is then the only thing that tells.
      if (when.endsWith('offline')) await page.route('**/api/session', (route) => route.abort());
      await fillAndCreate(page, 'خانه‌ی دیگر', 'علی');
    }
    await heading(page, 'این خانه قبلاً ساخته شده است').waitFor();
    await page.goBack();
    await heading(page, 'برای ورود، از مدیر خانه پیوند دعوت بگیرید.').waitFor();
  });
}

test('what the tab learned earlier does not override a valid link', async (t) => {
  const { server, browser } = await start(t);
  const page = await freshPage(t, browser);
  // The tab has seen a home; since then the data of the server was cleared.
  await page.route('**/api/session', (route) =>
    route.fulfill({ status: 401, json: { error: 'unauthenticated', message: 'وارد نشده‌اید.', setupNeeded: false } }),
  );
  await page.goto(server.url);
  await heading(page, 'برای ورود، از مدیر خانه پیوند دعوت بگیرید.').waitFor();
  await page.unroute('**/api/session');
  await page.evaluate((code) => (location.hash = `#/setup/${code}`), server.setupCode);
  await homeName(page).waitFor();
});

test('too many tries block the button until the server allows again', async (t) => {
  const clock = fakeClock();
  const { server, browser, link } = await start(t, { clock, limits: { attempts: { max: 2, windowMs: 60_000 } } });
  const page = await freshPage(t, browser);
  await installClock(page);
  await page.goto(link);
  await homeName(page).waitFor();

  for (let i = 0; i < 2; i++) await server.post('/api/codes/check', { kind: 'setup', code: 'AAAA' });
  await fillAndCreate(page);
  await page.getByRole('alert').getByText('تعداد تلاش‌ها زیاد است').waitFor();
  assert.equal(await retry(page).getAttribute('aria-disabled'), 'true');
  assert.equal(await homeName(page).inputValue(), 'خانه‌ی ما');

  // The same on a freshly opened link, where there is no form yet.
  const other = await freshPage(t, browser);
  await installClock(other);
  await other.goto(link);
  await heading(other, 'تعداد تلاش‌ها زیاد است').waitFor();
  await other.getByText('چند دقیقه‌ی دیگر دوباره امتحان کنید.').waitFor();
  assert.equal(await retry(other).getAttribute('aria-disabled'), 'true');

  clock.time += 61_000;
  await other.clock.runFor(61_000);
  assert.equal(await retry(other).getAttribute('aria-disabled'), null);
  await retry(other).click();
  await homeName(other).waitFor();

  await page.clock.runFor(61_000);
  await retry(page).click();
  await heading(page, 'امروز').waitFor();
});

test('the first screen while and after the server does not answer', async (t) => {
  const { server, browser } = await start(t);
  const page = await freshPage(t, browser);
  await installClock(page);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/session', async (route) => {
    await held;
    await route.abort();
  });
  await page.goto(server.url);
  await heading(page, 'آشپزباشی').waitFor();
  assert.equal(await page.getByRole('status').textContent(), 'در حال آماده‌سازی آشپزباشی');
  await page.clock.runFor(3100);
  await page.getByText('در حال آماده‌سازی…').waitFor();
  release();
  const failed = page.getByRole('alert').getByText('آشپزباشی باز نشد. دوباره امتحان کنید.');
  await failed.waitFor();
  await retry(page).click();
  await failed.waitFor();
  await page.context().setOffline(true);
  await page.getByText('برای باز کردن آشپزباشی به اینترنت وصل شوید.').waitFor();
  await page.unroute('**/api/session');
  // Back on a network the app asks again by itself.
  await page.context().setOffline(false);
  await heading(page, 'این خانه هنوز راه‌اندازی نشده است.').waitFor();
});

/** Opens the page of a new home. */
async function signedInPage(t: TestContext, browser: Browser, server: TestServer, options: BrowserContextOptions = {}) {
  const page = await freshPage(t, browser, options);
  await page.goto(`${server.url}/#/setup/${server.setupCode}`);
  await fillAndCreate(page);
  await heading(page, 'امروز').waitFor();
  await openPage(page, OUR_HOME);
  return page;
}

test('logout that fails stays in the dialog', async (t) => {
  const { server, browser } = await start(t);
  const page = await signedInPage(t, browser, server);
  await page.route('**/api/logout', (route) => route.abort());
  await logoutRow(page).click();
  await confirmLogout(page).click();
  await page.getByRole('dialog').getByRole('alert').getByText('خروج انجام نشد. اتصال اینترنت را بررسی کنید.').waitFor();
  await page.unroute('**/api/logout');
  await page.getByRole('dialog').getByRole('button', { name: 'تلاش دوباره' }).click();
  await page.getByText('از این دستگاه خارج شدید.').waitFor();
});

test('a session that has ended leads to the signed-out screen', async (t) => {
  const clock = fakeClock();
  const { server, browser } = await start(t, { clock });
  const page = await signedInPage(t, browser, server);

  // Noticed on coming back to the app.
  clock.time += 91 * DAY;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await heading(page, 'برای ورود، از مدیر خانه پیوند دعوت بگیرید.').waitFor();
});

test('any 401 leads to the signed-out screen, even when the home cannot be checked', async (t) => {
  const { server, browser } = await start(t);
  const page = await signedInPage(t, browser, server);
  await page.context().clearCookies();
  await page.route('**/api/session', (route) => route.abort());
  await logoutRow(page).click();
  await confirmLogout(page).click();
  await heading(page, 'وضعیت خانه مشخص نشد. دوباره امتحان کنید.').waitFor();
  await page.unroute('**/api/session');
  await retry(page).click();
  await heading(page, 'برای ورود، از مدیر خانه پیوند دعوت بگیرید.').waitFor();
});

test('a warning stays while the internet is off', async (t) => {
  const { server, browser } = await start(t);
  const page = await signedInPage(t, browser, server);
  await page.context().setOffline(true);
  const bar = page.locator('.net');
  await bar.getByText('اینترنت قطع است. آخرین فهرست را می‌بینید.').waitFor();
  await page.context().setOffline(false);
  await bar.waitFor({ state: 'detached' });
});

test('after a restart the home stays and no new link appears', async (t) => {
  const dataDir = join(tempDir(t), 'data');
  const first = await startTestServer(t, { dataDir });
  const cookie = await setupHome(first);
  await first.close();
  const second = await startTestServer(t, { dataDir });
  assert.equal(second.setupLink, undefined);
  assert.equal((await second.request('/api/session', { cookie })).status, 200);
});

test('the whole way with the keyboard only', async (t) => {
  const { server, browser, link } = await start(t);
  const page = await freshPage(t, browser);
  const problems = watch(page, server);
  const tabTo = async (name: string) => {
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab');
      if ((await focused(page))?.trim() === name) return;
    }
    assert.fail(`Tab never reached ${name}`);
  };

  await page.goto(link);
  await homeName(page).waitFor();
  await tabTo('نام خانه');
  await page.keyboard.type('خانه‌ی ما');
  await page.keyboard.press('Enter'); // the next field, not an error
  assert.equal(await focused(page), 'نام شما');
  assert.equal(await page.locator('.field-error').count(), 0);
  await page.keyboard.type('مریم');
  await page.keyboard.press('Enter');
  await heading(page, 'امروز').waitFor();

  await tabTo('رفتن به محتوای صفحه');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'content');
  assert.equal(page.url(), `${server.url}/#/`);

  // The picture of the member stands in the header, before the content.
  await page.keyboard.press('Shift+Tab');
  assert.equal(await focused(page), 'خانه‌ی ما و تنظیمات، مریم');
  await page.keyboard.press('Enter');
  await logoutRow(page).waitFor();
  await tabTo('خروج از آشپزباشی در این دستگاه');
  await page.keyboard.press('Enter');
  assert.equal(await focused(page), 'می‌مانم');
  // The focus stays inside the dialog.
  await page.keyboard.press('Tab');
  assert.equal(await focused(page), 'خارج می‌شوم');
  await page.keyboard.press('Tab');
  assert.equal(await focused(page), 'می‌مانم');
  await page.keyboard.press('Shift+Tab');
  assert.equal(await focused(page), 'خارج می‌شوم');
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  assert.equal(await focused(page), 'خروج از آشپزباشی در این دستگاه');

  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await heading(page, 'برای ورود، از مدیر خانه پیوند دعوت بگیرید.').waitFor();
  assert.deepEqual(problems, []);
});

for (const [width, height] of [[320, 640], [390, 844], [1280, 800]] as const) {
  test(`long names and large text fit at ${width}px`, async (t) => {
    const { browser, link } = await start(t);
    const page = await freshPage(t, browser, { viewport: { width, height } });
    const enlarge = () => page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
    await page.goto(link);
    await homeName(page).waitFor();
    await noSidewaysScroll(page, 'setup');
    await create(page).click();
    await enlarge();
    await noSidewaysScroll(page, 'setup errors, large text');
    await fillAndCreate(page, 'خ'.repeat(40), 'م'.repeat(30));
    await heading(page, 'امروز').waitFor();
    await noSidewaysScroll(page, 'today, large text');
    for (const tab of ['غذاها', 'خرید', 'آشپزخانه', OUR_HOME]) {
      await openPage(page, tab);
      await noSidewaysScroll(page, `${tab}, large text`);
    }
    // The message about the new home lies above the tabs for five seconds; with large text it covers the row.
    await page.locator('.toast').waitFor({ state: 'detached', timeout: 8000 });
    // What gets the focus is scrolled clear of the tab bar.
    await logoutRow(page).focus();
    const row = (await logoutRow(page).boundingBox())!;
    const tabs = (await page.getByRole('navigation').boundingBox())!;
    // Within a pixel: scroll positions are rounded.
    if (width < 900) assert.ok(row.y + row.height <= tabs.y + 1, 'the focused row is not under the tabs');
    await logoutRow(page).click();
    await noSidewaysScroll(page, 'dialog, large text');
    const box = (await confirmLogout(page).boundingBox())!;
    assert.ok(box.x >= 0 && box.x + box.width <= width && box.height >= 44);
  });
}

test('the tabs move to a column on the right at exactly 900px', async (t) => {
  const { server, browser } = await start(t);
  const page = await signedInPage(t, browser, server, { viewport: { width: 899, height: 800 } });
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
  await page.setViewportSize({ width: 1440, height: 900 });
  assert.ok((await page.locator('.home-card').boundingBox())!.width <= 720);
});

test('dark mode and reduced motion follow the device', async (t) => {
  const { server, browser } = await start(t);
  const page = await freshPage(t, browser, { colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.route('**/api/session', () => {});
  await page.goto(server.url);
  await page.locator('.dots i').first().waitFor();
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(24, 17, 29)');
  assert.equal(await page.locator('.dots i').first().evaluate((dot) => getComputedStyle(dot).animationName), 'none');
  await page.emulateMedia({ colorScheme: 'light' });
  // The page hears of it at its next frame.
  await page.waitForFunction(() => getComputedStyle(document.body).backgroundColor === 'rgb(255, 255, 255)');
});
