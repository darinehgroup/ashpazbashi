// What the technical review of the step 6 interface found: lost and refused requests for a new code,
// labels and messages that outlived their time, the focus and the keyboard. Needs `npm run build`.
import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import type { Page } from 'playwright-core';
import type { CodeSms } from '../../core/smsText.ts';
import { installClock, launchBrowser } from '../helpers/browser.ts';
import { setupHome, startTestServer, type TestServer } from '../helpers/server.ts';

const PHONE = '09123456789';
const UNKNOWN = 'نتیجه‌ی درخواست مشخص نشد. اتصال اینترنت را بررسی کنید.';

/** A home with its admin on the "news" page, on clocks that the test can move. */
async function newsPage(t: TestContext) {
  // The clock of the server stands still but for pass(): its limits are about its own time.
  const time = { value: Date.now(), now() { return this.value; } };
  const server = await startTestServer(t, { clock: time });
  const cookie = await setupHome(server);
  const [name, value] = cookie.split('=') as [string, string];
  const browser = await launchBrowser(t);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  t.after(() => context.close().catch(() => {}));
  await context.addCookies([{ name, value, url: server.url }]);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  await page.goto(`${server.url}/#/more/notifications`);
  await page.getByRole('heading', { level: 2, name: 'پیامک' }).waitFor();
  await installClock(page);
  const pass = async (seconds: number) => {
    time.value += seconds * 1000;
    await page.clock.fastForward(seconds * 1000);
  };
  return { server, page, problems, pass };
}

const numberField = (page: Page) => page.getByLabel('شماره‌ی همراه');
const codeField = (page: Page) => page.getByRole('textbox', { name: 'کد تأیید، ۵ رقم' });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const text = (page: Page, content: string | RegExp) => page.getByText(content).first();
const alert = (page: Page, content: string) => page.locator('.sms').getByRole('alert').filter({ hasText: content });
const hasFocus = (locator: ReturnType<Page['locator']>) =>
  locator.evaluate((element) => element === document.activeElement);
const codeRequests = (server: TestServer) =>
  server.sms.attempts.filter((attempt) => 'CODE' in attempt.delivery.payload);
const lastCode = (server: TestServer) => (codeRequests(server).at(-1)!.delivery.payload as CodeSms).CODE;

/** The server gets the next such request and does it; the page never hears the answer. */
const loseAnswer = (page: Page, path: string) =>
  page.route(
    `**${path}`,
    async (route) => {
      await route.fetch();
      await route.abort();
    },
    { times: 1 },
  );

/** The next such request is refused with this, and the server does not see it. */
const refuse = (page: Page, path: string, status: number, error: string, message: string) =>
  page.route(`**${path}`, (route) => route.fulfill({ status, json: { error, message } }), { times: 1 });

async function askForCode(page: Page) {
  await numberField(page).fill(PHONE);
  await button(page, 'فرستادن کد').click();
  await codeField(page).waitFor();
}

async function verify(page: Page, server: TestServer) {
  await askForCode(page);
  await codeField(page).fill(lastCode(server));
  await button(page, 'تأیید').click();
  await page.getByRole('switch', { name: 'پیامک' }).waitFor();
}

/** The request for a new code from a code that is over: no code box, only the way to a new one. */
test('review 1: a new code whose answer got lost is looked up, not asked for again', { timeout: 120_000 }, async (t) => {
  const { server, page, problems, pass } = await newsPage(t);
  await askForCode(page);
  await pass(121);
  await button(page, 'کد تازه بگیرید').waitFor();

  await loseAnswer(page, '/api/me/phone');
  await button(page, 'کد تازه بگیرید').click();
  await alert(page, UNKNOWN).waitFor();
  assert.equal(await button(page, 'کد تازه بگیرید').count(), 0, 'nothing here sends a second SMS');
  await button(page, 'بررسی دوباره').click();
  await codeField(page).waitFor();
  await text(page, 'اگر پیامک کد رسیده است، همین‌جا بنویسید.').waitFor();
  assert.equal(await hasFocus(codeField(page)), true);
  assert.equal(await alert(page, UNKNOWN).count(), 0);
  assert.equal(codeRequests(server).length, 2);
  await codeField(page).fill(lastCode(server));
  await button(page, 'تأیید').click();
  await page.getByRole('switch', { name: 'پیامک' }).waitFor();
  assert.deepEqual(problems, []);
});

test('review 1: the same while the code before it is still counting down', { timeout: 120_000 }, async (t) => {
  const { server, page, problems, pass } = await newsPage(t);
  await askForCode(page);
  await pass(61);

  await loseAnswer(page, '/api/me/phone');
  await button(page, 'فرستادن دوباره').click();
  await alert(page, UNKNOWN).waitFor();
  assert.equal(await button(page, 'فرستادن دوباره').count(), 0);
  // "Change the number" does not forget that an SMS may be on its way.
  await button(page, 'تغییر شماره').click();
  await button(page, 'بررسی دوباره').click();
  await text(page, 'اگر پیامک کد رسیده است، همین‌جا بنویسید.').waitFor();
  // The countdown is the one of the new code, not of the old one.
  await text(page, /^۰۱:۵\d|^۰۲:۰۰/).waitFor();
  assert.equal(codeRequests(server).length, 2);

  // And straight from the code box, when the code before it runs out before anybody looks.
  await pass(61);
  await loseAnswer(page, '/api/me/phone');
  await button(page, 'فرستادن دوباره').click();
  await button(page, 'بررسی دوباره').waitFor();
  await pass(60);
  await alert(page, UNKNOWN).waitFor();
  await button(page, 'بررسی دوباره').click();
  await codeField(page).waitFor();
  assert.equal(codeRequests(server).length, 3);
  assert.deepEqual(problems, []);
});

test('review 1: a new code that is refused says why, also when the old one is over', { timeout: 120_000 }, async (t) => {
  const { page, problems, pass } = await newsPage(t);
  await askForCode(page);
  await pass(121);
  await refuse(page, '/api/me/phone', 403, 'forbidden', 'این درخواست پذیرفته نشد.');
  await button(page, 'کد تازه بگیرید').click();
  await alert(page, 'این درخواست پذیرفته نشد.').waitFor();
  await button(page, 'کد تازه بگیرید').click();
  await codeField(page).waitFor();
  assert.equal(await alert(page, 'این درخواست پذیرفته نشد.').count(), 0);
  assert.deepEqual(problems, []);
});

test('review 2: "back to the code" never sends an SMS', { timeout: 120_000 }, async (t) => {
  const { server, page, problems, pass } = await newsPage(t);
  await askForCode(page);
  await pass(5);
  await button(page, 'تغییر شماره').click();
  await button(page, 'برگشتن به کد').waitFor();
  // A new code can be asked for now, and the button says that this is what it does.
  await pass(56);
  await button(page, 'فرستادن کد').waitFor({ timeout: 2000 });
  assert.equal(await button(page, 'برگشتن به کد').count(), 0);
  await button(page, 'فرستادن کد').click();
  await codeField(page).waitFor();
  assert.equal(codeRequests(server).length, 2);

  // The label has not caught up yet, as with the slow timers of a page that was hidden.
  await button(page, 'تغییر شماره').click();
  await button(page, 'برگشتن به کد').waitFor();
  const now = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(now + 1000);
  await page.clock.setSystemTime(now + 70_000);
  await button(page, 'برگشتن به کد').click();
  await codeField(page).waitFor();
  assert.equal(codeRequests(server).length, 2);
  assert.deepEqual(problems, []);
});

test('review 3: the limit of the test SMS goes when its time has passed', { timeout: 120_000 }, async (t) => {
  const { server, page, problems, pass } = await newsPage(t);
  await verify(page, server);
  await page.getByRole('switch', { name: 'پیامک' }).click();
  await text(page, 'پیامک روشن شد.').waitFor();
  // Counts the timers that tick a few times a second.
  await page.evaluate(() => {
    const ticking = new Set<unknown>();
    const { setInterval: start, clearInterval: stop } = window;
    window.setInterval = ((handler: TimerHandler, delay?: number) => {
      const id = start(handler, delay);
      if (delay === 250) ticking.add(id);
      return id;
    }) as typeof window.setInterval;
    window.clearInterval = (id) => (ticking.delete(id), stop(id));
    Object.assign(window, { ticking });
  });
  for (let test = 0; test < 3; test++) {
    await button(page, 'پیامک آزمایشی').click();
    await button(page, 'بله، رسید').click();
  }
  await button(page, 'پیامک آزمایشی').click();
  await alert(page, 'سه خبر آزمایشی').waitFor();
  assert.equal(await button(page, 'پیامک آزمایشی').getAttribute('aria-disabled'), 'true');

  await pass(61);
  await button(page, 'پیامک آزمایشی').and(page.locator(':not([aria-disabled])')).waitFor();
  assert.equal(await alert(page, 'سه خبر آزمایشی').count(), 0);
  assert.equal(await page.evaluate(() => (window as unknown as { ticking: Set<unknown> }).ticking.size), 0);
  assert.deepEqual(problems, []);
});

test('review 4: a code for a service that has been taken out leads to the state that says so', { timeout: 120_000 }, async (t) => {
  const { server, page, problems } = await newsPage(t);
  // Opened again, so that the page's own look every few seconds is on the clock of the test.
  await page.getByRole('link', { name: 'بازگشت به خانه‌ی ما' }).click();
  await page.getByRole('main').getByRole('link', { name: /^خبرها/ }).click();
  await askForCode(page);
  await codeField(page).fill(lastCode(server));

  // Another refusal is no wrong code: nothing is selected to be typed over.
  await refuse(page, '/api/me/phone/verify', 403, 'forbidden', 'این درخواست پذیرفته نشد.');
  await button(page, 'تأیید').click();
  await alert(page, 'این درخواست پذیرفته نشد.').waitFor();
  assert.equal(await page.locator('.sms-code .is-selected').count(), 0);

  // From here on no timer of the page runs: only what the answer itself leads to can happen.
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 500);
  // What a server without the variables of sms.ir answers, to the code and to the settings.
  await refuse(page, '/api/me/phone/verify', 409, 'sms_not_configured', 'پیامک روی این نصب راه‌اندازی نشده است.');
  await page.route('**/api/me/notifications', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), smsConfigured: false } });
  });
  await button(page, 'تأیید').click();
  await text(page, 'مدیر خانه می‌تواند آن را در تنظیمات سرور روشن کند.').waitFor({ timeout: 3000 });
  assert.equal(await codeField(page).count(), 0);
  assert.deepEqual(problems, []);
});

test('review 5: a field that is not filled in gets the focus, every time', { timeout: 120_000 }, async (t) => {
  const { server, page, problems } = await newsPage(t);
  for (let attempt = 0; attempt < 2; attempt++) {
    await button(page, 'فرستادن کد').click();
    assert.equal(await hasFocus(numberField(page)), true, `number, attempt ${attempt + 1}`);
  }
  await askForCode(page);

  for (const [typed, message] of [['', 'کد تأیید را بنویسید.'], ['12', 'کد باید ۵ رقم باشد.']] as const) {
    await codeField(page).fill(typed);
    for (let attempt = 0; attempt < 2; attempt++) {
      await button(page, 'تأیید').click();
      await alert(page, message).waitFor();
      assert.equal(await hasFocus(codeField(page)), true, `"${typed}", attempt ${attempt + 1}`);
    }
  }
  // What is there stays, and typing goes on after it.
  await page.keyboard.type('3');
  assert.equal(await codeField(page).inputValue(), '۱۲۳');
  assert.equal(server.sms.attempts.length, 1);
  assert.deepEqual(problems, []);
});

test('review 6: Enter moves a switch, once however long it is held', { timeout: 120_000 }, async (t) => {
  const { server, page, problems } = await newsPage(t);
  await verify(page, server);
  const sms = page.getByRole('switch', { name: 'پیامک' });
  let changes = 0;
  page.on('request', (request) => void (request.method() === 'PATCH' && changes++));

  await sms.focus();
  await page.keyboard.press('Enter');
  await text(page, 'پیامک روشن شد.').waitFor();
  assert.equal(await sms.isChecked(), true);
  // The second keydown of a held key repeats.
  await page.keyboard.down('Enter');
  await text(page, 'پیامک خاموش شد.').waitFor();
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  assert.equal(await sms.isChecked(), false);
  assert.equal(changes, 2);

  await page.keyboard.press('Enter');
  await text(page, 'پیامک روشن شد.').waitFor();
  // Every switch of the page is the same one.
  const quiet = page.getByRole('switch', { name: 'ساعت سکوت' });
  await quiet.focus();
  assert.equal(await quiet.isChecked(), true);
  await page.keyboard.press('Enter');
  await text(page, 'خبرها در هر ساعتی می‌آیند.').waitFor();
  assert.equal(await quiet.isChecked(), false);
  assert.deepEqual(problems, []);
});
