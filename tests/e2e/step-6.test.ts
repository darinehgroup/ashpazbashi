// Step 6 from the outside: the SMS part of the "news" page in the installed Chromium on the built app,
// against the real server. The SMS service is the fake sender of the server, so nothing is sent.
// Needs `npm run build`.
import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Browser, Page } from 'playwright-core';
import type { SubscriptionRequest } from '../../core/api.ts';
import type { CodeSms } from '../../core/smsText.ts';
import { installClock, launchBrowser } from '../helpers/browser.ts';
import { newSubscription, setupHome, startTestServer, type TestServer } from '../helpers/server.ts';

const PHONE = '09123456789';
const OTHER = '09351112233';

type Options = { width?: number; height?: number; clock?: boolean };

/** A home with its admin on the "news" page. */
async function newsPage(t: TestContext, browser: Browser, server: TestServer, options: Options = {}) {
  const { width = 390, height = 844, clock = false } = options;
  const [name, value] = (await setupHome(server)).split('=') as [string, string];
  const context = await browser.newContext({ viewport: { width, height } });
  t.after(() => context.close().catch(() => {}));
  await context.addCookies([{ name, value, url: server.url }]);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  await page.goto(`${server.url}/#/more/notifications`);
  await page.getByRole('heading', { level: 2, name: 'پیامک' }).waitFor();
  if (clock) await installClock(page);
  return { context, page, problems };
}

const numberField = (page: Page) => page.getByLabel('شماره‌ی همراه');
const codeField = (page: Page) => page.getByRole('textbox', { name: 'کد تأیید، ۵ رقم' });
const smsSwitch = (page: Page) => page.getByRole('switch', { name: 'پیامک' });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const text = (page: Page, content: string | RegExp) => page.getByText(content).first();
const hasFocus = (locator: ReturnType<Page['locator']>) =>
  locator.evaluate((element) => element === document.activeElement);
const codeRequests = (server: TestServer) =>
  server.sms.attempts.filter((attempt) => 'CODE' in attempt.delivery.payload);
const lastCode = (server: TestServer) => (codeRequests(server).at(-1)!.delivery.payload as CodeSms).CODE;
const wrongCode = (server: TestServer) => (lastCode(server) === '11111' ? '22222' : '11111');
const stored = (page: Page) => page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));

async function noSidewaysScroll(page: Page, where: string) {
  const extra = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.equal(extra, 0, `horizontal scroll: ${where}`);
}

async function until(isTrue: () => Promise<boolean>, what: string) {
  for (const start = Date.now(); !(await isTrue()); await sleep(100)) {
    if (Date.now() - start > 8000) assert.fail(`not in time: ${what}`);
  }
}

async function askForCode(page: Page, phone = PHONE) {
  await numberField(page).fill(phone);
  await button(page, 'فرستادن کد').click();
  await codeField(page).waitFor();
}

test('step 6: from a number to news by SMS, and deleting it again', { timeout: 120_000 }, async (t) => {
  const server = await startTestServer(t, { smsCap: 2 });
  const browser = await launchBrowser(t);
  const { page, problems } = await newsPage(t, browser, server);

  // Nothing is complained about before the first try, and no keyboard opens by itself.
  await text(page, 'خبرها را با پیامک هم بگیرید. شماره‌ی شما را فقط خودتان می‌بینید.').waitFor();
  await text(page, 'دریافت پیامک اختیاری است و برای صاحب خانه هزینه دارد.').waitFor();
  assert.equal(await smsSwitch(page).count(), 0);
  assert.equal(await hasFocus(numberField(page)), false);
  const field = numberField(page);
  assert.deepEqual(
    await field.evaluate((input: HTMLInputElement) => [input.type, input.inputMode, input.autocomplete, input.dir]),
    ['tel', 'numeric', 'tel', 'ltr'],
  );

  await button(page, 'فرستادن کد').click();
  await text(page, 'شماره‌ی همراه را بنویسید.').waitFor();
  assert.equal(await hasFocus(field), true);
  await field.fill('0912');
  await field.press('Enter');
  await text(page, 'شماره‌ی همراه را درست وارد کنید.').waitFor();
  assert.equal(await field.getAttribute('aria-invalid'), 'true');
  assert.equal(server.sms.attempts.length, 0);

  // Latin digits are shown as Persian ones, and the server gets the number as it wants it.
  await field.fill('0912 345 6789');
  assert.equal(await field.inputValue(), '۰۹۱۲ ۳۴۵ ۶۷۸۹');
  await field.press('Enter');
  await codeField(page).waitFor();
  assert.equal(server.sms.attempts.at(-1)!.target, PHONE);
  await text(page, '۰۹۱۲…۶۷۸۹').waitFor();
  assert.equal(await hasFocus(codeField(page)), true);
  await text(page, /^۰۱:۵\d$|^۰۲:۰۰$/).waitFor();
  assert.equal(await button(page, 'فرستادن دوباره').getAttribute('aria-disabled'), 'true');

  const code = codeField(page);
  assert.deepEqual(
    await code.evaluate((input: HTMLInputElement) => [input.inputMode, input.autocomplete, input.maxLength]),
    ['numeric', 'one-time-code', 5],
  );
  await button(page, 'تأیید').click();
  await text(page, 'کد تأیید را بنویسید.').waitFor();
  await code.pressSequentially('12');
  await code.press('Enter');
  await text(page, 'کد باید ۵ رقم باشد.').waitFor();
  assert.equal(await code.inputValue(), '۱۲', 'what is there is kept');

  // The fifth digit sends nothing by itself.
  let tries = 0;
  page.on('request', (request) => void (request.url().endsWith('/api/me/phone/verify') && tries++));
  await code.fill('');
  await code.pressSequentially(wrongCode(server));
  await sleep(300);
  assert.equal(tries, 0);
  await button(page, 'تأیید').click();
  await page.getByRole('alert').filter({ hasText: 'کد درست نیست؛ ۴ بار دیگر' }).waitFor();
  // The refused code is selected, so that typing replaces it.
  assert.deepEqual(
    await code.evaluate((input: HTMLInputElement) => [input.selectionStart, input.selectionEnd]),
    [0, 5],
  );
  assert.equal(await page.locator('.sms-code .is-selected').count(), 5);

  // A look at another page and back: the same code box.
  await page.getByRole('link', { name: 'بازگشت به خانه‌ی ما' }).click();
  await page.getByRole('main').getByRole('link', { name: /^خبرها/ }).click();
  await codeField(page).waitFor();
  await text(page, '۰۹۱۲…۶۷۸۹').waitFor();

  await code.fill(lastCode(server));
  await code.press('Enter');
  await text(page, 'شماره‌ی همراه تأیید شد.').waitFor();
  await smsSwitch(page).waitFor();
  assert.equal(await smsSwitch(page).isChecked(), false, 'verifying turns nothing on');
  assert.equal(await hasFocus(smsSwitch(page)), true);
  await page.getByText('۰۹۱۲۳۴۵۶۷۸۹', { exact: true }).waitFor();
  await text(page, 'برای دریافت خبرها، پیامک را روشن کنید.').waitFor();
  await text(page, 'امروز ۰ از ۲ پیامک').waitFor();
  assert.equal(await button(page, 'پیامک آزمایشی').getAttribute('aria-disabled'), 'true');
  assert.doesNotMatch(await stored(page), /9123456789|۹۱۲۳۴۵۶۷۸۹|expiresAt/);

  await smsSwitch(page).press('Space');
  await text(page, 'پیامک روشن شد.').waitFor();
  assert.equal(await smsSwitch(page).isChecked(), true);
  // With SMS alone, the quiet hours are there to be set too.
  await page.getByRole('heading', { level: 2, name: 'ساعت سکوت' }).waitFor();

  await button(page, 'پیامک آزمایشی').click();
  await text(page, 'رسید؟').waitFor();
  await text(page, 'امروز ۱ از ۲ پیامک').waitFor();
  await page.keyboard.press('Tab');
  assert.equal(await hasFocus(button(page, 'بله، رسید')), true);
  await button(page, 'نه، نرسید').click();
  const guide = page.getByRole('heading', { name: 'اگر پیامک نرسید' });
  await guide.waitFor();
  assert.equal(await hasFocus(guide), true);
  await button(page, 'بستن راهنما').click();
  assert.equal(await hasFocus(button(page, 'پیامک آزمایشی')), true);

  // A failure shows at the top, with the way to this part.
  server.sms.failNext(1);
  await button(page, 'پیامک آزمایشی').click();
  await text(page, 'پیامک آزمایشی فرستاده نشد.').waitFor();
  await page.getByRole('alert').filter({ hasText: 'آخرین پیامک شما فرستاده نشد (سرویس پیامک پاسخ نداد).' }).waitFor();
  await button(page, 'رفتن به پیامک').click();
  assert.equal(await hasFocus(page.getByRole('heading', { level: 2, name: 'پیامک' })), true);

  // The third test uses up the cap of two; the switch stays on.
  await page.getByRole('button', { name: 'پیامک آزمایشی' }).click();
  await button(page, 'بله، رسید').click();
  await text(page, 'خیلی خوب، پیامک به دستتان رسید.').waitFor();
  await text(page, 'امروز ۲ از ۲ پیامک').waitFor();
  await text(page, 'سقف پیامک امروز پر شد؛ فردا دوباره می‌آید').waitFor();
  assert.equal(await smsSwitch(page).isChecked(), true);
  assert.equal(await button(page, 'پیامک آزمایشی').getAttribute('aria-disabled'), 'true');

  const remove = button(page, 'حذف شماره');
  await remove.click();
  const dialog = page.getByRole('dialog', { name: 'حذف شماره‌ی همراه' });
  await dialog.getByText('۰۹۱۲…۶۷۸۹').waitFor();
  assert.equal(await hasFocus(dialog.getByRole('button', { name: 'نگه می‌دارم' })), true);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  assert.equal(await hasFocus(remove), true);
  await remove.click();
  await dialog.getByRole('button', { name: 'حذف شماره' }).click();
  await text(page, 'شماره‌ی همراه حذف شد.').waitFor();
  assert.equal(await numberField(page).inputValue(), '', 'nothing of the old number stays');
  assert.equal(await hasFocus(page.getByRole('heading', { level: 2, name: 'پیامک' })), true);
  assert.equal(await smsSwitch(page).count(), 0);
  assert.deepEqual(problems, []);
});

test('step 6: the times of a code, changing the number, and a failed send', { timeout: 120_000 }, async (t) => {
  // The clock of the server stands still but for this: its limits are about its own time.
  const time = { value: Date.now(), now() { return this.value; } };
  const server = await startTestServer(t, { clock: time });
  const browser = await launchBrowser(t);
  const { page, problems } = await newsPage(t, browser, server, { clock: true });
  const pass = async (seconds: number) => {
    time.value += seconds * 1000;
    await page.clock.fastForward(seconds * 1000);
  };

  server.sms.failNext(1);
  await numberField(page).fill(PHONE);
  await button(page, 'فرستادن کد').click();
  await page.getByRole('alert').filter({ hasText: 'پیامک فرستاده نشد.' }).waitFor();
  // The 502 is the answer of the server, not a lost connection.
  await sleep(3500);
  assert.equal(await page.locator('.net').count(), 0);
  assert.equal(await numberField(page).inputValue(), '۰۹۱۲۳۴۵۶۷۸۹');
  assert.equal(await button(page, 'تلاش دوباره').getAttribute('aria-disabled'), 'true');
  await pass(61);
  await button(page, 'تلاش دوباره').click();
  await codeField(page).waitFor();

  // "Change the number" sends nothing, and the same number leads back to the same code.
  await button(page, 'تغییر شماره').click();
  assert.equal(await numberField(page).inputValue(), '۰۹۱۲۳۴۵۶۷۸۹');
  assert.equal(await hasFocus(numberField(page)), true);
  await button(page, 'برگشتن به کد').click();
  await codeField(page).waitFor();
  assert.equal(codeRequests(server).length, 2);

  // Another number at once: the server says to wait, and no second SMS goes out.
  await button(page, 'تغییر شماره').click();
  await numberField(page).fill(OTHER);
  await button(page, 'فرستادن کد').click();
  const wait = page.getByRole('alert').filter({ hasText: 'کمی بعد دوباره امتحان کنید' });
  await wait.waitFor();
  const send = button(page, 'فرستادن کد');
  assert.equal(await send.getAttribute('aria-disabled'), 'true');
  await send.click({ force: true });
  await numberField(page).press('Enter');
  await wait.waitFor();
  assert.equal(codeRequests(server).length, 2);
  // The first code can still be gone back to.
  await numberField(page).fill(PHONE);
  await button(page, 'برگشتن به کد').click();

  // Almost two minutes: a new one can be asked for, and the end of the time is in sight.
  await pass(105);
  await text(page, /^۰۰:[۰-۱][۰-۹]$/).waitFor();
  await page.locator('.sms-time.is-hurry').waitFor();
  await text(page, 'اکنون می‌توانید کد را دوباره بگیرید.').waitFor();
  assert.equal(await button(page, 'فرستادن دوباره').getAttribute('aria-disabled'), null);

  await codeField(page).focus();
  await pass(20);
  await text(page, 'مهلت این کد تمام شد. کد تازه بگیرید.').waitFor();
  assert.equal(await codeField(page).count(), 0);
  assert.equal(await hasFocus(button(page, 'کد تازه بگیرید')), true);
  await button(page, 'کد تازه بگیرید').click();
  await codeField(page).waitFor();
  await text(page, 'کد تازه فرستاده شد.').waitFor();
  assert.equal(codeRequests(server).length, 3);
  assert.equal(await codeField(page).inputValue(), '');

  // Five wrong codes end it; the server says so.
  for (let attempt = 0; attempt < 5; attempt++) {
    await codeField(page).fill(wrongCode(server));
    const answered = page.waitForResponse((response) => response.url().endsWith('/verify'));
    await button(page, 'تأیید').click();
    await answered;
  }
  await page.getByRole('alert').filter({ hasText: 'کد دیگر معتبر نیست؛ کد تازه بگیرید' }).waitFor();
  const again = button(page, 'کد تازه بگیرید');
  assert.equal(await again.getAttribute('aria-disabled'), 'true', 'not within a minute of the last one');
  await text(page, /ثانیه‌ی دیگر/).waitFor();
  assert.deepEqual(problems, []);
});

test('step 6: a lost answer is looked up, and no second SMS goes out for it', { timeout: 120_000 }, async (t) => {
  const server = await startTestServer(t);
  const browser = await launchBrowser(t);
  const { page, problems } = await newsPage(t, browser, server);
  const news = () => server.sms.attempts.filter((attempt) => !('CODE' in attempt.delivery.payload));
  /** The server gets the next such request and does it; the page never hears the answer. */
  const loseAnswer = (path: string) =>
    page.route(
      `**${path}`,
      async (route) => {
        await route.fetch();
        await route.abort();
      },
      { times: 1 },
    );
  const unclear = () => text(page, 'نتیجه‌ی درخواست مشخص نشد. اتصال اینترنت را بررسی کنید.');

  await loseAnswer('/api/me/phone');
  await numberField(page).fill(PHONE);
  await button(page, 'فرستادن کد').click();
  await unclear().waitFor();
  // Enter looks, too; it does not ask for another code.
  await numberField(page).press('Enter');
  await codeField(page).waitFor();
  await text(page, 'اگر پیامک کد رسیده است، همین‌جا بنویسید.').waitFor();
  assert.equal(codeRequests(server).length, 1);

  await loseAnswer('/api/me/phone/verify');
  await codeField(page).fill(lastCode(server));
  await button(page, 'تأیید').click();
  await smsSwitch(page).waitFor();
  await text(page, 'شماره‌ی همراه تأیید شد.').waitFor();

  await smsSwitch(page).click();
  await text(page, 'پیامک روشن شد.').waitFor();
  await loseAnswer('/api/notify/test');
  await button(page, 'پیامک آزمایشی').click();
  await unclear().waitFor();
  await button(page, 'بررسی دوباره').click();
  await text(page, 'رسید؟').waitFor();
  assert.equal(news().length, 1);

  await loseAnswer('/api/me/phone');
  await button(page, 'حذف شماره').click();
  await page.getByRole('dialog').getByRole('button', { name: 'حذف شماره' }).click();
  await text(page, 'شماره‌ی همراه حذف شد.').waitFor();
  await numberField(page).waitFor();
  assert.deepEqual(problems, []);
});

test('step 6: the app opened again, no connection, and narrow screens', { timeout: 120_000 }, async (t) => {
  const server = await startTestServer(t);
  const browser = await launchBrowser(t);
  const { context, page, problems } = await newsPage(t, browser, server, { width: 320, height: 640 });
  await noSidewaysScroll(page, 'the number');

  await askForCode(page);
  await noSidewaysScroll(page, 'the code');
  // Only the times are kept, so that the code box comes back without the number.
  assert.doesNotMatch(await stored(page), /9123456789|۹۱۲۳۴۵۶۷۸۹/);
  await page.reload();
  await codeField(page).waitFor();
  await text(page, 'کد ۵ رقمی برایتان فرستاده شد.').waitFor();

  await context.setOffline(true);
  await text(page, 'این کار اینترنت می‌خواهد').waitFor();
  await codeField(page).fill(lastCode(server));
  await button(page, 'تأیید').click({ force: true });
  assert.equal(await button(page, 'تأیید').getAttribute('aria-disabled'), 'true');
  assert.equal(await button(page, 'فرستادن دوباره').getAttribute('aria-disabled'), 'true');
  assert.notEqual(await codeField(page).inputValue(), '', 'what was typed stays');
  await context.setOffline(false);
  await button(page, 'تأیید').and(page.locator(':not([aria-disabled])')).click();
  await smsSwitch(page).waitFor();
  await noSidewaysScroll(page, 'verified');

  await context.setOffline(true);
  await text(page, 'این کار اینترنت می‌خواهد').waitFor();
  assert.equal(await smsSwitch(page).getAttribute('aria-disabled'), 'true');
  assert.equal(await button(page, 'حذف شماره').getAttribute('aria-disabled'), 'true');
  await context.setOffline(false);

  await smsSwitch(page).and(page.locator(':not([aria-disabled])')).click();
  await text(page, 'پیامک روشن شد.').waitFor();
  await button(page, 'پیامک آزمایشی').click();
  await button(page, 'نه، نرسید').click();
  await noSidewaysScroll(page, 'the guide');
  // Large text, as with a user's own font size.
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  await noSidewaysScroll(page, 'large text');
  assert.deepEqual(problems, []);
});

/** A headless browser has no push service to subscribe with, so pushManager gives a made-up subscription. */
function stubPush(subscription: SubscriptionRequest) {
  let subscribed = false;
  const made = () =>
    ({
      endpoint: subscription.endpoint,
      options: {},
      toJSON: () => subscription,
      unsubscribe: async () => true,
    }) as unknown as PushSubscription;
  PushManager.prototype.getSubscription = async () => (subscribed ? made() : null);
  PushManager.prototype.subscribe = async () => ((subscribed = true), made());
}

test('step 6: the guide of a notification that did not arrive leads to SMS', { timeout: 120_000 }, async (t) => {
  for (const sms of [true, false]) {
    const server = await startTestServer(t, { sms });
    const browser = await launchBrowser(t);
    const { context, page, problems } = await newsPage(t, browser, server, { height: 500 });
    await context.grantPermissions(['notifications'], { origin: server.url });
    await context.addInitScript(stubPush, newSubscription());
    await page.reload();
    await button(page, 'خبرم کن').click();
    await button(page, 'خبر آزمایشی').click();
    await button(page, 'نه، نرسید').click();
    if (sms) {
      await text(page, 'می‌توانید خبرهای خانه را با پیامک هم بگیرید.').waitFor();
      await button(page, 'رفتن به پیامک').click();
      const title = page.getByRole('heading', { level: 2, name: 'پیامک' });
      assert.equal(await hasFocus(title), true);
      assert.equal(await hasFocus(numberField(page)), false);
      await until(async () => {
        const box = (await title.boundingBox())!;
        return box.y >= 0 && box.y < 100;
      }, 'the title is scrolled to the top');
      assert.equal(server.sms.attempts.length, 0, 'going there sends nothing');
    } else {
      // Said twice: in the guide and in the SMS part itself.
      await page.getByText('پیامک روی این نصب راه‌اندازی نشده است.').nth(1).waitFor();
      assert.equal(await button(page, 'رفتن به پیامک').count(), 0);
    }
    assert.deepEqual(problems, []);
  }
});

test('step 6: a server without sms.ir says so, and nothing else changes', { timeout: 120_000 }, async (t) => {
  const server = await startTestServer(t, { sms: false });
  const browser = await launchBrowser(t);
  const { page, problems } = await newsPage(t, browser, server, { width: 1280, height: 800 });

  await text(page, 'پیامک روی این نصب راه‌اندازی نشده است. مدیر خانه می‌تواند آن را در تنظیمات سرور روشن کند.').waitFor();
  assert.equal(await smsSwitch(page).isDisabled(), true);
  assert.equal(await smsSwitch(page).isChecked(), false);
  assert.equal(await numberField(page).count(), 0);
  await noSidewaysScroll(page, 'not set up');
  assert.deepEqual(problems, []);
});
