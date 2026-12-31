// The states of the screens of step 3 that need a clock or a broken network. Needs `npm run build`.
import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import type { Page } from 'playwright-core';
import { installClock, launchBrowser } from '../helpers/browser.ts';
import { cookieOf, DAY, fakeClock, setupHome, startTestServer, type TestServer } from '../helpers/server.ts';
import { fillAccount, joinAs, openCodeForm, nextPhone, openPage, tabLink } from '../helpers/pages.ts';

const HOUR = 60 * 60 * 1000;

async function start(t: TestContext, options: Parameters<typeof startTestServer>[1] = {}) {
  const server = await startTestServer(t, options);
  const admin = await setupHome(server);
  const browser = await launchBrowser(t);
  const problems: string[] = [];
  /** A new profile; with a cookie, it is signed in already. */
  const open = async (cookie?: string) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    if (cookie) {
      const [name, value] = cookie.split('=') as [string, string];
      await context.addCookies([{ name, value, url: server.url }]);
    }
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', (error) => problems.push(error.message));
    return page;
  };
  return { server, admin, open, problems };
}

type Made = { id: number; code: string };

async function invite(server: TestServer, cookie: string): Promise<Made> {
  return (await (await server.post('/api/invites', {}, { cookie })).json()) as Made;
}

async function join(server: TestServer, admin: string, name: string): Promise<string> {
  const { code } = await invite(server, admin);
  return cookieOf(await server.post('/api/signup', { phone: nextPhone(), password: 'ghormeh-sabzi', name, invite: code }));
}

const title = (page: Page, name: string) => page.getByRole('heading', { level: 1, name, exact: true }).waitFor();
const text = (page: Page, value: string) => page.getByText(value, { exact: true }).waitFor();
const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();
const getCode = (page: Page) => press(page, 'گرفتن کد');

test('an invite link: over, not checked, and too many tries', async (t) => {
  const clock = fakeClock();
  const { server, admin, open, problems } = await start(t, { clock, limits: { attempts: { max: 2, windowMs: 2000 } } });
  const old = await invite(server, admin);
  clock.time += 2 * DAY + 1000;
  const page = await open();

  await page.route('**/api/codes/check', (route) => route.abort());
  await page.goto(`${server.url}/#/join/${old.code}`);
  await title(page, 'پیوند بررسی نشد.');
  await text(page, 'اتصال اینترنت را بررسی کنید.');
  await page.unroute('**/api/codes/check');
  await press(page, 'تلاش دوباره');
  await title(page, 'مهلت ۴۸ ساعته‌ی این دعوت تمام شده است.');
  assert.equal(await page.getByLabel('نام شما').count(), 0);

  for (const code of ['AAAA-AAAA-AAAA', 'BBBB-BBBB-BBBB']) {
    await page.goto(`${server.url}/#/join/${code}`);
    await title(page, 'این پیوند دعوت معتبر نیست.');
  }
  await page.goto(`${server.url}/#/join/CCCC-CCCC-CCCC`);
  await title(page, 'تعداد تلاش‌ها زیاد است');
  const retry = page.getByRole('button', { name: 'تلاش دوباره' });
  assert.equal(await retry.getAttribute('aria-disabled'), 'true');
  // The wait passes on both clocks, and the button works again.
  clock.time += 3000;
  await page.locator('button:not([aria-disabled])', { hasText: 'تلاش دوباره' }).click();
  await title(page, 'این پیوند دعوت معتبر نیست.');
  assert.deepEqual(problems, []);
});

test('joining when the answer gets lost: the session is asked before sending again', async (t) => {
  const { server, admin, open, problems } = await start(t);
  const page = await open();
  await page.goto(`${server.url}/#/join/${(await invite(server, admin)).code}`);
  await fillAccount(page, 'علی', null);
  // The server takes the request and its cookie arrives, but the page sees a broken answer.
  let joins = 0;
  await page.route('**/api/signup', async (route) => {
    joins++;
    const response = await route.fetch();
    await route.fulfill({ response, status: 502, body: 'Bad gateway' });
  });
  await press(page, 'ورود به خانه');
  await text(page, 'جوابی نرسید. اتصال اینترنت را بررسی کنید.');
  assert.equal(await page.getByLabel('نام شما').inputValue(), 'علی');
  await press(page, 'تلاش دوباره');
  await text(page, 'به خانه پیوستید.');
  assert.equal(joins, 1);
  assert.deepEqual(problems, []);
});

test('an invite that is cancelled while the name is typed takes the place of the form', async (t) => {
  const { server, admin, open } = await start(t);
  const made = await invite(server, admin);
  const page = await open();
  await page.goto(`${server.url}/#/join/${made.code}`);
  await fillAccount(page, 'علی', null);
  await server.request(`/api/invites/${made.id}`, { method: 'DELETE', body: {}, cookie: admin });
  await press(page, 'ورود به خانه');
  await title(page, 'مدیر خانه این دعوت را لغو کرده است.');
});

test('the sign-in code field: editing, and each thing that can be wrong', async (t) => {
  const clock = fakeClock();
  const { server, admin, open, problems } = await start(t, { clock, limits: { attempts: { max: 1, windowMs: 2000 } } });
  const page = await open();
  await page.goto(server.url);
  await openCodeForm(page);
  const box = page.getByLabel('کد ورود');

  await press(page, 'ورود');
  await text(page, 'کد ورود را بنویسید.');
  assert.equal(await box.getAttribute('aria-invalid'), 'true');
  await box.pressSequentially('abcdefgh');
  assert.equal(await box.inputValue(), 'ABCD-EFGH');
  await press(page, 'ورود');
  await text(page, 'کد ورود باید ۱۲ نویسه باشد.');
  // A character in the middle: the cursor stays where it was.
  await box.evaluate((input: HTMLInputElement) => input.setSelectionRange(2, 2));
  await page.keyboard.type('xy');
  assert.equal(await box.inputValue(), 'ABXY-CDEF-GH');
  // Backspace just after a dash takes the character before it.
  await box.evaluate((input: HTMLInputElement) => input.setSelectionRange(5, 5));
  await page.keyboard.press('Backspace');
  assert.equal(await box.inputValue(), 'ABXC-DEFG-H');
  assert.equal(await box.evaluate((input: HTMLInputElement) => input.selectionStart), 3);

  const { code } = (await (await server.post('/api/me/device-code', {}, { cookie: admin })).json()) as Made;
  clock.time += 11 * 60 * 1000;
  await box.fill(code);
  await press(page, 'ورود');
  await text(page, 'مهلت این کد تمام شده است. کد تازه بگیرید.');

  await box.fill('AAAA-AAAA-AAAA');
  await press(page, 'ورود');
  await text(page, 'کد ورود درست نیست. دوباره بررسی کنید.');
  await press(page, 'ورود');
  await text(page, 'تعداد تلاش‌ها زیاد است. چند دقیقه‌ی دیگر دوباره امتحان کنید.');
  assert.equal(await page.getByRole('button', { name: 'ورود', exact: true }).getAttribute('aria-disabled'), 'true');
  assert.equal(await box.inputValue(), 'AAAA-AAAA-AAAA');
  clock.time += 3000;
  await page.locator('button[type=submit]:not([aria-disabled])').waitFor();

  await page.route('**/api/auth/device', (route) => route.abort());
  await press(page, 'ورود');
  await text(page, 'ورود تأیید نشد. اتصال اینترنت را بررسی کنید.');
  await page.getByRole('button', { name: 'تلاش دوباره' }).waitFor();
  assert.deepEqual(problems, []);
});

test('a device code: the server’s clock, the last minute, the end, and a lost connection', async (t) => {
  const clock = fakeClock();
  const { server, admin, open, problems } = await start(t, { clock });
  const page = await open(admin);
  // The clock of the device is a day ahead; the countdown does not care.
  await installClock(page, { time: clock.time + DAY });
  await page.goto(`${server.url}/#/more/device`);

  await page.route('**/api/me/device-code', (route) => route.abort());
  await getCode(page);
  await text(page, 'کد ورود دریافت نشد. اتصال اینترنت را بررسی کنید.');
  await page.unroute('**/api/me/device-code');
  await press(page, 'تلاش دوباره');
  await page.getByRole('timer').getByText('۱۰:۰۰ مانده').waitFor();

  await page.route('**/api/codes/check', (route) => route.abort());
  await page.clock.runFor(4000);
  await text(page, 'ارتباط قطع است. وضعیت استفاده از کد هنوز مشخص نیست.');
  await page.unroute('**/api/codes/check');
  await press(page, 'تلاش دوباره');
  await page.clock.runFor(100);
  await page.getByText('ارتباط قطع است.').waitFor({ state: 'detached' });

  // Five minutes asleep count as five minutes.
  await page.clock.fastForward('05:00');
  await page.getByRole('timer').getByText(/^۰۴:[۰-۵][۰-۹] مانده$/).waitFor();
  await page.getByRole('button', { name: 'کپی' }).focus();
  await page.clock.fastForward('04:10');
  await page.locator('.countdown.soon').waitFor();
  await text(page, 'یک دقیقه از مهلت کد مانده است');
  await page.clock.fastForward('01:00');
  await page.getByRole('heading', { name: 'مهلت کد تمام شد' }).waitFor();
  await text(page, 'برای وصل کردن دستگاه دیگر، کد تازه بگیرید.');
  assert.equal(await page.locator('.code-display').count(), 0);
  assert.equal(await page.getByRole('button', { name: 'کپی' }).count(), 0);
  // The button that had the focus is gone.
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'کد تازه');
  await press(page, 'کد تازه');
  await page.getByRole('timer').getByText('۱۰:۰۰ مانده').waitFor();

  // A newer code, got elsewhere, ends this one.
  await server.post('/api/me/device-code', {}, { cookie: admin });
  await page.clock.runFor(4000);
  await page.getByRole('heading', { name: 'این کد دیگر معتبر نیست.' }).waitFor();
  assert.deepEqual(problems, []);
});

test('the admin’s pages when others act first, and when the network fails', async (t) => {
  const clock = fakeClock();
  const { server, admin, open, problems } = await start(t, { clock });
  await join(server, admin, 'علی');
  const sara = await join(server, admin, 'سارا');
  const first = await invite(server, admin);
  const page = await open(admin);
  await page.goto(`${server.url}/#/more/members`);

  // An invite in its last hour.
  await page.locator('.invite').getByText('۴۸ ساعت دیگر').waitFor();
  clock.time += 47 * HOUR + 25 * 60 * 1000;
  await page.reload();
  await page.locator('.invite-left.soon').getByText('۳۵ دقیقه دیگر').waitFor();

  await page.route('**/api/invites/*', (route) => route.abort());
  await page.getByRole('button', { name: /^لغو دعوت/ }).click();
  await press(page, 'لغو دعوت');
  await text(page, 'دعوت لغو نشد. دوباره امتحان کنید.');
  await page.unroute('**/api/invites/*');
  // Cancelled elsewhere meanwhile.
  await server.request(`/api/invites/${first.id}`, { method: 'DELETE', body: {}, cookie: admin });
  await press(page, 'تلاش دوباره');
  await text(page, 'این دعوت دیگر باز نیست.');
  await text(page, 'دعوت بازی نیست');

  await page.route('**/api/members/*', (route) => route.abort());
  await press(page, 'حذف علی از خانه');
  await press(page, 'حذف از خانه');
  await text(page, 'حذف علی تأیید نشد. اتصال اینترنت را بررسی کنید.');
  assert.equal(await page.locator('.member').count(), 3);
  await page.unroute('**/api/members/*');
  await press(page, 'تلاش دوباره');
  await text(page, 'علی حذف شد');
  assert.equal(await page.locator('.member').count(), 2);

  // A code for a member who is removed while it is on the screen.
  await page.getByRole('link', { name: 'کد ورود برای دستگاه تازه برای سارا' }).click();
  await press(page, 'گرفتن کد ورود برای سارا');
  await page.getByRole('heading', { name: 'کد ورود سارا' }).waitFor();
  const { members } = (await (await server.request('/api/state', { cookie: sara })).json()) as {
    members: { id: number; name: string }[];
  };
  const saraId = members.find((member) => member.name === 'سارا')!.id;
  await server.request(`/api/members/${saraId}`, { method: 'DELETE', body: {}, cookie: admin });
  await page.getByRole('heading', { name: 'سارا دیگر عضو این خانه نیست.' }).waitFor();
  assert.equal(await page.locator('.code-display').count(), 0);

  await page.goto(`${server.url}/#/more/members`);
  await page.route('**/api/invites', (route) => route.abort());
  await press(page, 'ساختن پیوند دعوت');
  await text(page, 'ساخت پیوند تأیید نشد. دعوت‌های باز را بررسی کنید.');
  await text(page, 'دعوت‌های باز دریافت نشدند.');
  await page.context().setOffline(true);
  // It looks off and says why; "force", because Playwright holds back from an aria-disabled button.
  await page.getByRole('button', { name: 'ساختن پیوند دعوت', exact: true }).click({ force: true });
  await text(page, 'این کار اینترنت می‌خواهد');
  assert.deepEqual(problems, []);
});

test('an ordinary member who leaves everywhere is told how to come back', async (t) => {
  const { server, admin, open, problems } = await start(t);
  const ali = await join(server, admin, 'علی');
  const page = await open(ali);
  await page.goto(`${server.url}/#/more`);
  await press(page, 'خروج از همه‌ی دستگاه‌ها');
  await page
    .getByRole('dialog')
    .getByText(/عضویت شما در خانه می‌ماند\. برای ورود دوباره شماره و رمزتان لازم است/)
    .waitFor();
  await page.route('**/api/logout-all', (route) => route.abort());
  await press(page, 'از همه خارج می‌شوم');
  await text(page, 'خروج از همه‌ی دستگاه‌ها تأیید نشد. اتصال اینترنت را بررسی کنید.');
  await page.unroute('**/api/logout-all');
  await press(page, 'تلاش دوباره');
  await text(page, 'از همه‌ی دستگاه‌ها خارج شدید.');
  assert.equal((await server.request('/api/session', { cookie: ali })).status, 401);
  assert.deepEqual(problems, []);
});

test('the welcome message shows once, also after a look at an invite link', async (t) => {
  const { server, admin, open, problems } = await start(t);
  const page = await open();
  await page.goto(`${server.url}/#/join/${(await invite(server, admin)).code}`);
  await joinAs(page, 'علی');
  await text(page, 'به خانه پیوستید.');

  await page.evaluate(() => (location.hash = '#/join/AAAA-BBBB-CCCC'));
  await title(page, 'این پیوند دعوت معتبر نیست.');
  await press(page, 'برگشت به خانه‌ی خودم');
  await title(page, 'امروز');
  await page.waitForTimeout(300);
  assert.equal(await page.getByText('به خانه پیوستید.').count(), 0);
  assert.deepEqual(problems, []);
});

/** The members page, reached as a member does it, with a new link that is not copied. */
async function uncopiedLink(t: TestContext, others: string[] = []) {
  const context = await start(t);
  for (const name of others) await join(context.server, context.admin, name);
  const page = await context.open(context.admin);
  await page.goto(context.server.url);
  await openPage(page, 'خانه‌ی ما');
  await page.getByRole('main').getByRole('link', { name: 'اعضا و دعوت' }).click();
  await press(page, 'ساختن پیوند دعوت');
  await page.locator('.invite-card .link').waitFor();
  return { ...context, page };
}

const dialogs = (page: Page) => page.locator('dialog[open]');
const asksToClose = (page: Page) => page.getByRole('dialog', { name: 'پیوند را می‌بندید؟' });
const address = (page: Page) => new URL(page.url()).hash;
/** The back and forward buttons of the browser; the page may undo the move at once. */
const back = (page: Page) => page.evaluate(() => history.back());
const forward = (page: Page) => page.evaluate(() => history.forward());

test('the back button never puts one question on top of another', async (t) => {
  const { page, problems } = await uncopiedLink(t, ['علی']);

  for (const [opener, question] of [
    [page.getByRole('button', { name: /^لغو دعوت/ }).first(), 'این دعوت را لغو می‌کنید؟'],
    [page.getByRole('button', { name: 'حذف علی از خانه' }), 'علی را از خانه حذف می‌کنید؟'],
  ] as const) {
    await opener.click();
    await page.getByRole('dialog', { name: question }).waitFor();
    await back(page);
    // The question about leaving takes the place of the open one.
    await asksToClose(page).waitFor();
    assert.equal(await dialogs(page).count(), 1);
    assert.equal(address(page), '#/more/members');
    await press(page, 'برگشتن به پیوند');
    await dialogs(page).waitFor({ state: 'detached' });
    // The focus goes back to what opened the first question.
    assert.ok(await opener.evaluate((element) => element === document.activeElement));
  }

  // While a request is on its way, back changes nothing.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/members/*', async (route) => {
    await held;
    await route.continue();
  });
  await press(page, 'حذف علی از خانه');
  await press(page, 'حذف از خانه');
  await back(page);
  await page.waitForTimeout(200);
  assert.equal(await dialogs(page).count(), 1);
  await page.getByRole('dialog', { name: 'علی را از خانه حذف می‌کنید؟' }).waitFor();
  release();
  await text(page, 'علی حذف شد');

  // Back again, while the question about leaving is open, keeps that one question.
  await back(page);
  await asksToClose(page).waitFor();
  await back(page);
  await page.waitForTimeout(200);
  assert.equal(await dialogs(page).count(), 1);
  assert.equal(address(page), '#/more/members');
  assert.deepEqual(problems, []);
});

test('leaving an uncopied link, or staying, leaves the history as it would be without the question', async (t) => {
  const { page, problems } = await uncopiedLink(t);
  const length = () => page.evaluate(() => history.length);
  const before = await length();
  const toHome = () => tabLink(page, 'آشپزخانه').click();

  // Staying: back still leads to the page before this one.
  await toHome();
  await press(page, 'برگشتن به پیوند');
  assert.equal(address(page), '#/more/members');
  await back(page);
  await asksToClose(page).getByRole('button', { name: 'بستن پیوند' }).click();
  await title(page, 'خانه‌ی ما');
  assert.equal(address(page), '#/more');
  await forward(page);
  await title(page, 'اعضا و دعوت');

  // Leaving by a link: one new entry, and one press of back returns.
  await press(page, 'ساختن پیوند دعوت');
  await page.locator('.invite-card .link').waitFor();
  await toHome();
  await asksToClose(page).getByRole('button', { name: 'بستن پیوند' }).click();
  await title(page, 'آشپزخانه');
  assert.equal(await length(), before + 1);
  await back(page);
  await title(page, 'اعضا و دعوت');
  await back(page);
  await title(page, 'خانه‌ی ما');
  assert.deepEqual(problems, []);
});

test('a code page whose members cannot be loaded offers to try again', async (t) => {
  const { server, admin, open, problems } = await start(t);
  await join(server, admin, 'علی');
  const page = await open(admin);
  await page.route('**/api/state', (route) => route.abort());
  await page.goto(`${server.url}/#/more/members/2`);
  await text(page, 'اعضای خانه دریافت نشدند.');
  await page.unroute('**/api/state');
  // Unless the page has noticed by itself that the server is there.
  await page.getByRole('button', { name: 'تلاش دوباره', exact: true }).click({ timeout: 1500 }).catch(() => {});
  await title(page, 'کد ورود برای علی');
  await page.getByRole('button', { name: 'گرفتن کد ورود برای علی' }).waitFor();
  assert.deepEqual(problems, []);
});
