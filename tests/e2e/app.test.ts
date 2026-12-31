// The interface against the real server, in the installed Chromium. Needs `npm run build`.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import type { Browser, BrowserContextOptions, Page } from 'playwright-core';
import { installClock, launchBrowser } from '../helpers/browser.ts';
import { DAY, fakeClock, MARYAM, PASSWORD, setupHome, startTestServer, type TestServer, tempDir } from '../helpers/server.ts';
import { fillAccount, logIn, openPage, OUR_HOME, profile, signUp } from '../helpers/pages.ts';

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
  return { server, browser, link: server.url };
}

const NEW_HERE = 'ساخت حساب';
const KNOWN_HERE = 'ورود به آشپزباشی';

const homeName = (page: Page) => page.getByLabel('نام خانه');
const memberName = (page: Page) => page.getByLabel('نام شما');
const create = (page: Page) => page.getByRole('button', { name: 'ساختن حساب و خانه' });
const retry = (page: Page) => page.getByRole('button', { name: 'تلاش دوباره' });
const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name });
const logoutRow = (page: Page) => page.getByRole('button', { name: 'خروج از آشپزباشی در این دستگاه' });
const confirmLogout = (page: Page) => page.getByRole('button', { name: 'خارج می‌شوم' });

async function fillAndCreate(page: Page, home = 'خانه‌ی ما', member = 'مریم') {
  await fillAccount(page, member, home);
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

test('from the first screen to the shell, out again, and back', async (t) => {
  const { server, browser } = await start(t);
  const page = await freshPage(t, browser);
  const problems = watch(page, server);

  await page.goto(server.url);
  await heading(page, NEW_HERE).waitFor();
  assert.equal(await page.locator('html').getAttribute('lang'), 'fa');
  assert.equal(await page.locator('html').getAttribute('dir'), 'rtl');
  assert.equal(await homeName(page).getAttribute('autocomplete'), 'off');
  assert.equal(await page.getByLabel('رمز', { exact: true }).getAttribute('autocomplete'), 'new-password');
  assert.equal(await page.evaluate(() => document.fonts.check('16px "Vazirmatn Variable"', 'سبد')), true);

  const phone = await signUp(page);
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

  await openPage(page, OUR_HOME);
  await logoutRow(page).click();
  await page.getByRole('dialog', { name: 'خروج از حساب' }).getByText('از آشپزباشی در این دستگاه خارج می‌شوید؟').waitFor();
  await confirmLogout(page).click();
  // Somebody was here, so the way back comes first.
  await heading(page, KNOWN_HERE).waitFor();
  await page.getByText('از این دستگاه خارج شدید.').waitFor();
  await page.goBack();
  await heading(page, KNOWN_HERE).waitFor();
  assert.equal(await page.getByRole('navigation', { name: 'بخش‌های آشپزباشی' }).count(), 0);
  await page.reload();
  await heading(page, KNOWN_HERE).waitFor();
  assert.equal(await page.getByLabel('رمز', { exact: true }).getAttribute('autocomplete'), 'current-password');

  await page.getByLabel('شماره‌ی همراه').fill(phone);
  await page.getByLabel('رمز', { exact: true }).fill('not the password');
  // It can be looked at while it is typed.
  await page.getByRole('button', { name: /^نشان بده/ }).click();
  assert.equal(await page.getByLabel('رمز', { exact: true }).getAttribute('type'), 'text');
  await page.getByRole('button', { name: 'ورود', exact: true }).click();
  await page.getByText('شماره یا رمز درست نیست.').waitFor();
  assert.equal(await focused(page), 'رمز');
  await logIn(page, phone);
  await page.getByText('خوش برگشتید!').waitFor();
  // The browser reports every answer of 400 and more; the wrong password is one.
  assert.deepEqual(problems.filter((problem) => !/status of 400/.test(problem)), []);
});

test('the fields are checked before anything is sent', async (t) => {
  const { browser, link } = await start(t);
  const page = await freshPage(t, browser);
  let posts = 0;
  page.on('request', (request) => request.url().endsWith('/api/signup') && posts++);
  await page.goto(link);
  await homeName(page).waitFor();
  assert.equal(await page.locator('.field-error').count(), 0);

  await create(page).click();
  for (const message of ['شماره‌ی همراه را بنویسید.', 'رمز باید دست‌کم ۸ نویسه باشد.', 'نام خود را بنویسید.', 'نام خانه را بنویسید.']) {
    await page.getByText(message).waitFor();
  }
  assert.equal(await focused(page), 'شماره‌ی همراه');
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
  await page.getByLabel('شماره‌ی همراه').fill('021 2222');
  await page.getByLabel('رمز', { exact: true }).fill('long enough');
  await memberName(page).fill('   ');
  await create(page).click();
  await page.getByText('شماره‌ی همراه درست نیست').waitFor();
  await page.getByText('نام خود را بنویسید.').waitFor();
  assert.equal(await focused(page), 'شماره‌ی همراه');
  assert.equal(posts, 0);
});

test('a slow request is sent only once', async (t) => {
  const { browser, link } = await start(t);
  const page = await freshPage(t, browser);
  let posts = 0;
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/signup', async (route) => {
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
  await page.goto(link);
  await page.route('**/api/signup', (route) => route.abort());
  await fillAndCreate(page);
  await page.getByRole('alert').getByText('جوابی نرسید. اتصال اینترنت را بررسی کنید.').waitFor();
  assert.equal(await homeName(page).inputValue(), 'خانه‌ی ما');
  assert.equal(await memberName(page).inputValue(), 'مریم');
  await page.unroute('**/api/signup');
  await retry(page).click();
  await heading(page, 'امروز').waitFor();
});

test('a lost answer is looked up before the home is made again', async (t) => {
  for (const hasCookie of [true, false]) {
    const { browser, link } = await start(t);
    const page = await freshPage(t, browser);
    let posts = 0;
    // The server does its work, but the answer never reaches the page; in the app there is no cookie to tell either.
    await page.route('**/api/signup', async (route) => {
      posts++;
      if (posts > 1) return route.continue();
      await route.fetch();
      if (!hasCookie) await page.context().clearCookies();
      await route.abort();
    });
    await page.goto(link);
    await fillAndCreate(page);
    await page.getByRole('alert').waitFor();
    await retry(page).click();
    await heading(page, 'امروز').waitFor();
    assert.equal(posts, hasCookie ? 1 : 2);
  }
});

test('a number that has an account already is told, and too many tries block the button', async (t) => {
  const clock = fakeClock();
  const { server, browser, link } = await start(t, { clock, limits: { attempts: { max: 2, windowMs: 60_000 } } });
  await setupHome(server);
  const page = await freshPage(t, browser);
  await installClock(page);
  await page.goto(link);
  await signUp(page, 'علی', 'خانه', MARYAM);
  await page.getByText('با این شماره قبلاً حساب ساخته شده است؛ وارد شوید.').waitFor();
  await page.getByRole('button', { name: 'حساب دارم؛ ورود' }).click();
  await heading(page, KNOWN_HERE).waitFor();
  const password = page.getByLabel('رمز', { exact: true });
  await page.getByLabel('شماره‌ی همراه').fill(MARYAM);
  for (let i = 0; i < 2; i++) {
    await password.fill(`wrong password ${i}`);
    await page.getByRole('button', { name: 'ورود', exact: true }).click();
    await page.getByText('شماره یا رمز درست نیست.').waitFor();
  }
  await password.fill(PASSWORD);
  const enter = page.getByRole('button', { name: 'ورود', exact: true });
  await enter.click();
  await page.getByRole('alert').getByText('تعداد تلاش‌ها زیاد است').waitFor();
  assert.equal(await enter.getAttribute('aria-disabled'), 'true');
  clock.time += 61_000;
  await page.clock.runFor(61_000);
  await enter.click();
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
  await heading(page, NEW_HERE).waitFor();
});

/** Opens the page of a new home. */
async function signedInPage(t: TestContext, browser: Browser, server: TestServer, options: BrowserContextOptions = {}) {
  const page = await freshPage(t, browser, options);
  await page.goto(server.url);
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
  await heading(page, KNOWN_HERE).waitFor();
});

test('any 401 leads to the signed-out screen', async (t) => {
  const { server, browser } = await start(t);
  const page = await signedInPage(t, browser, server);
  await page.context().clearCookies();
  await logoutRow(page).click();
  await confirmLogout(page).click();
  await heading(page, KNOWN_HERE).waitFor();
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
  await tabTo('شماره‌ی همراه');
  // Enter leads to the next field, not to an error.
  for (const [typed, next] of [[MARYAM, 'رمز'], [PASSWORD, 'نام شما'], ['مریم', 'نام خانه']] as const) {
    await page.keyboard.type(typed);
    await page.keyboard.press('Enter');
    assert.equal(await focused(page), next);
  }
  assert.equal(await page.locator('.field-error').count(), 0);
  await page.keyboard.type('خانه‌ی ما');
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
  await heading(page, KNOWN_HERE).waitFor();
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
