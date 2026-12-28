// The exit test of step 6: its thirteen points, as Maryam (a) and Ali (b) meet them in two processes of
// the installed Chromium. The server and its sender for sms.ir are the real ones; only sms.ir itself is a
// small server on this machine that writes down what it gets, so no real SMS is sent. The window and the
// retries are short. Not tested, by hand only: a real SMS with an account at sms.ir and its approved
// templates. Needs `npm run build`.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Locator, Page } from 'playwright-core';
import { latinDigits } from '../../core/text.ts';
import { loadConfig } from '../../server/config.ts';
import { createSmsIrSender } from '../../server/senders/smsir.ts';
import { createWebPushSender } from '../../server/senders/webpush.ts';
import { launchBrowser } from '../helpers/browser.ts';
import { startTestServer, tempDir } from '../helpers/server.ts';

const WINDOW_MS = 4000;
const TIMING = { smsWindowMs: WINDOW_MS, tickMs: 200, retryDelaysMs: [500, 1000] };
/** Long enough for a window that began a moment ago to end, and for its SMS to arrive. */
const AFTER_WINDOW_MS = WINDOW_MS + 1500;
const PARAM_MAX = 25;

const API_KEY = 'made-up-for-this-test';
const CODE_TEMPLATE = 100;
const NEWS_TEMPLATE = 200;

const PHONE = '09123456789';
const PHONE_TYPED = '۰۹۱۲۳۴۵۶۷۸۹';

type SmsRequest = { mobile: string; templateId: number; parameters: { name: string; value: string }[] };

/** Stands in for sms.ir: writes every request down, and can be told to fail. */
async function startSmsService(t: TestContext) {
  const requests: SmsRequest[] = [];
  const service = {
    failing: false,
    requests,
    url: '',
    codes: () => requests.filter((one) => one.templateId === CODE_TEMPLATE),
    news: () => requests.filter((one) => one.templateId === NEWS_TEMPLATE),
    lastCode: () => valueOf(service.codes().at(-1)!, 'CODE'),
  };
  const http = createServer(async (request, response) => {
    const body = JSON.parse(Buffer.concat(await request.toArray()).toString()) as SmsRequest;
    const expected = request.method === 'POST' && request.url === '/v1/send/verify' && request.headers['x-api-key'] === API_KEY;
    if (expected) requests.push(body);
    const ok = expected && !service.failing;
    response
      .writeHead(ok ? 200 : 500, { 'content-type': 'application/json' })
      .end(JSON.stringify(ok ? { status: 1, message: 'موفق', data: { messageId: 1, cost: 1 } } : { status: 0 }));
  });
  t.after(() => {
    http.close();
    http.closeAllConnections();
  });
  await once(http.listen(0, '127.0.0.1'), 'listening');
  service.url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  return service;
}

const valueOf = (request: SmsRequest, name: string) => request.parameters.find((one) => one.name === name)!.value;

/** The real server with sms.ir set up through its variables, which point to the service above. */
async function startServer(t: TestContext, smsCap = 10) {
  const service = await startSmsService(t);
  const { account } = loadConfig({
    SMSIR_API_KEY: API_KEY,
    SMSIR_TEMPLATE_CODE: String(CODE_TEMPLATE),
    SMSIR_TEMPLATE_NEWS: String(NEWS_TEMPLATE),
    SMSIR_BASE_URL: service.url,
  }).sms;
  const server = await startTestServer(t, {
    timing: TIMING,
    smsCap,
    senders: (keys) => ({
      push: createWebPushSender('mailto:admin@example.com', keys),
      sms: createSmsIrSender(account!),
    }),
  });
  return { service, url: server.url, setupLink: `${server.url}/#/setup/${server.setupCode}` };
}

/** The real program in its own process, without any variable of sms.ir. */
async function startProgram(t: TestContext) {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address() as AddressInfo;
  probe.close();
  await once(probe, 'close');
  const child = spawn(process.execPath, ['server/main.ts'], {
    cwd: join(import.meta.dirname, '../..'),
    env: { PATH: process.env.PATH, PORT: String(port), DATA_DIR: tempDir(t) },
  });
  t.after(() => void child.kill('SIGKILL'));
  let stdout = '';
  child.stdout.on('data', (chunk) => (stdout += chunk));
  child.stderr.resume();
  await until('the setup link', () => {
    assert.equal(child.exitCode, null, 'the server did not start');
    return /\/#\/setup\/\S+\n/.test(stdout);
  });
  return { url: `http://localhost:${port}`, setupLink: stdout.match(/http\S+\/#\/setup\/\S+/)![0] };
}

async function until(what: string, isTrue: () => boolean | Promise<boolean>, patience = 10_000) {
  for (const start = Date.now(); !(await isTrue()); await sleep(50)) {
    if (Date.now() - start > patience) assert.fail(`not in time: ${what}`);
  }
}

// ---------- What the members see ----------

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name, exact: true });
const button = (page: Page | Locator, name: string) => page.getByRole('button', { name, exact: true });
const text = (page: Page, content: string | RegExp) => page.getByText(content).first();
const smsPart = (page: Page) => page.locator('.sms');
/** By its role: the dialog that deletes the number has the same words in its name. */
const numberField = (page: Page) => page.getByRole('textbox', { name: 'شماره‌ی همراه' });
const codeField = (page: Page) => page.getByRole('textbox', { name: 'کد تأیید، ۵ رقم' });
const smsSwitch = (page: Page) => page.getByRole('switch', { name: 'پیامک' });
const quietSwitch = (page: Page) => page.getByRole('switch', { name: 'ساعت سکوت' });
const shopRow = (page: Page, name: string) =>
  page.locator('li.item').filter({ has: page.locator('h3 > bdi', { hasText: new RegExp(`^${name}$`) }) });

async function openTab(page: Page, name: string) {
  await page.getByRole('navigation').getByRole('link', { name }).click();
  await heading(page, name).waitFor();
}

/** Opens a page under "more". */
async function openMore(page: Page, name: string) {
  await openTab(page, 'بیشتر');
  await page.getByRole('main').getByRole('link', { name: new RegExp(`^${name}`) }).click();
  await heading(page, name).waitFor();
}

async function add(page: Page, name: string) {
  const box = page.getByRole('combobox', { name: 'افزودن به فهرست' });
  await box.fill(name);
  await box.press('Enter');
  await shopRow(page, name).waitFor();
}

/** A new browser of its own. What goes wrong inside its page ends up in "problems". */
async function newDevice(t: TestContext, url: string, problems: string[]) {
  const browser = await launchBrowser(t);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  // Granting one permission refuses the others, so all that the pages may use are named.
  await context.grantPermissions(['notifications', 'clipboard-read', 'clipboard-write'], { origin: url });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (error) => problems.push(error.message));
  return page;
}

async function setUpHome(page: Page, setupLink: string) {
  await page.goto(setupLink);
  await page.getByLabel('نام خانه').fill('خانه‌ی ما');
  await page.getByLabel('نام شما').fill('مریم');
  await button(page, 'ساختن خانه').click();
  await heading(page, 'خرید').waitFor();
}

/** Maryam makes the home and invites Ali; both are then on the shopping list. */
async function twoMembers(t: TestContext, { url, setupLink }: { url: string; setupLink: string }) {
  const problems: string[] = [];
  const a = await newDevice(t, url, problems);
  const b = await newDevice(t, url, problems);
  await setUpHome(a, setupLink);
  await openMore(a, 'اعضا و دعوت');
  await button(a, 'ساختن پیوند دعوت').click();
  const invite = (await a.locator('.invite-card .link').textContent())!;
  // The page holds one back who leaves a link that was not copied.
  await button(a, 'کپی').click();
  // The link is made with the configured port, which a test server does not have.
  await b.goto(`${url}/${new URL(invite).hash}`);
  await b.getByLabel('نام شما').fill('علی');
  await button(b, 'ورود به خانه').click();
  await heading(b, 'خرید').waitFor();
  return { a, b, problems };
}

/** The quiet hours, on from the start, would hold everything back at night. */
async function turnOnSms(page: Page) {
  await smsSwitch(page).click();
  await text(page, 'پیامک روشن شد.').waitFor();
  assert.equal(await smsSwitch(page).isChecked(), true);
  await quietSwitch(page).click();
  await text(page, 'خبرها در هر ساعتی می‌آیند.').waitFor();
}

/** Nothing of the page scrolls sideways or reaches out of the window, at the three widths. */
async function fitsEverywhere(page: Page, state: string) {
  await smsPart(page).waitFor();
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    const extra = await page.evaluate(() => {
      const { scrollWidth, clientWidth } = document.documentElement;
      const outside = [...document.querySelectorAll('.news *')].filter((element) => {
        const box = element.getBoundingClientRect();
        return !element.closest('.visually-hidden') && box.width > 0 && (box.left < -1 || box.right > clientWidth + 1);
      });
      return { scroll: scrollWidth - clientWidth, outside: outside.map((element) => element.className || element.tagName) };
    });
    assert.deepEqual(extra, { scroll: 0, outside: [] }, `${state} at ${width}px`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
}

/** Goes there with the Tab key alone. */
async function tabTo(page: Page, target: Locator, what: string) {
  for (let presses = 0; presses < 60; presses++) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  assert.fail(`the Tab key does not reach ${what}`);
}

// ---------- The points ----------

test('step 6, exit: from a number to news by SMS, for two members', { timeout: 300_000 }, async (t) => {
  const server = await startServer(t);
  const { service } = server;
  const { a, b, problems } = await twoMembers(t, server);

  await t.test('1: a number in Persian digits gets a code, and the page shows the box and the countdown', async () => {
    await openMore(a, 'خبرها');
    await a.getByRole('heading', { level: 2, name: 'پیامک' }).waitFor();
    await numberField(a).pressSequentially(PHONE_TYPED);
    await button(a, 'فرستادن کد').click();
    await codeField(a).waitFor();
    assert.equal(service.requests.length, 1);
    const [request] = service.requests;
    assert.equal(request!.templateId, CODE_TEMPLATE);
    assert.equal(request!.mobile, PHONE);
    assert.deepEqual(request!.parameters.map(({ name }) => name), ['CODE']);
    assert.match(service.lastCode(), /^\d{5}$/);
    const shown = async () => {
      const time = latinDigits((await a.locator('#sms-time bdi').textContent())!);
      assert.match(time, /^0[0-2]:\d\d$/);
      return Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
    };
    const first = await shown();
    assert.ok(first > 100 && first <= 120, `${first} seconds`);
    await until('the countdown goes on', async () => (await shown()) < first);
  });

  await t.test('2: a wrong code says how many tries are left, the right one verifies the number', async () => {
    await codeField(a).fill(service.lastCode() === '11111' ? '22222' : '11111');
    await button(a, 'تأیید').click();
    await a.getByRole('alert').filter({ hasText: 'کد درست نیست؛ ۴ بار دیگر' }).waitFor();
    await codeField(a).fill(service.lastCode());
    await button(a, 'تأیید').click();
    await smsSwitch(a).waitFor();
    await smsPart(a).getByText(PHONE_TYPED, { exact: true }).waitFor();
    await smsPart(a).getByText('تأیید شد', { exact: true }).waitFor();
    assert.equal(await smsSwitch(a).isChecked(), false);
  });

  await t.test('3: no news while the switch is off', async () => {
    await add(b, 'شیر');
    await sleep(AFTER_WINDOW_MS);
    assert.deepEqual(service.news(), []);
  });

  await t.test('4: three additions and a purchase are one SMS, and it is counted', async () => {
    await turnOnSms(a);
    for (const name of ['نان', 'پنیر', 'کره']) await add(b, name);
    await button(b, 'خریدم، شیر').click();
    await until('the SMS', () => service.news().length > 0);
    await sleep(AFTER_WINDOW_MS);
    assert.deepEqual(service.news(), [
      {
        mobile: PHONE,
        templateId: NEWS_TEMPLATE,
        parameters: [
          { name: 'ADDED', value: 'نان، پنیر، کره' },
          { name: 'BOUGHT', value: 'شیر' },
        ],
      },
    ]);
    await text(a, 'امروز ۱ از ۱۰ پیامک').waitFor({ timeout: 20_000 });
  });

  await t.test('5: an item that is only taken off the list sends nothing', async () => {
    await button(b, 'گزینه‌های کره').click();
    await button(b, 'کره را از فهرست بردار').click();
    await shopRow(b, 'کره').waitFor({ state: 'detached' });
    await sleep(AFTER_WINDOW_MS);
    assert.equal(service.news().length, 1);
  });

  await t.test('6: seven long names are cut to what a parameter may have', async () => {
    // The first one still fits beside the ending; when none does, only the number of items is said.
    for (const name of [
      'پنیر لیقوان',
      'رب گوجه خانگی ممتاز',
      'برنج ایرانی هاشمی درجه یک',
      'روغن زیتون فرابکر رودبار',
      'نان سنگک کنجدی تازه',
      'ماست پرچرب محلی گوسفندی',
      'چای سیاه لاهیجان بهاره',
    ]) {
      await add(b, name);
    }
    await until('the SMS', () => service.news().length > 1);
    await sleep(AFTER_WINDOW_MS);
    assert.equal(service.news().length, 2);
    const added = valueOf(service.news()[1]!, 'ADDED');
    assert.ok(added.length <= PARAM_MAX, `${added.length} characters`);
    assert.match(added, /^پنیر لیقوان.* و [۰-۹]+ قلم دیگر$/);
  });

  await t.test('8: after three failed attempts the member is told', async () => {
    service.failing = true;
    await add(b, 'قند');
    const failed = a.getByRole('alert').filter({ hasText: 'آخرین پیامک شما فرستاده نشد' });
    assert.equal(await failed.count(), 0);
    await until('three attempts', () => service.news().length === 5);
    await failed.waitFor({ timeout: 20_000 });
    await sleep(2000);
    assert.deepEqual(service.news().slice(2).map((one) => valueOf(one, 'ADDED')), ['قند', 'قند', 'قند']);
    service.failing = false;
  });

  await t.test('9: changing the number does not get around the wait for the next code', async () => {
    const [first, ...others] = ['09351112233', '09351112244', '09351112255', '09351112266'] as const;
    await openMore(b, 'خبرها');
    await numberField(b).fill(first);
    await button(b, 'فرستادن کد').click();
    await codeField(b).waitFor();
    const refused = b.getByRole('alert').filter({ hasText: 'کمی بعد دوباره امتحان کنید' });
    for (const other of others) {
      await button(b, 'تغییر شماره').click();
      await numberField(b).fill(other);
      // A tap, also when the button already says that it does nothing for now.
      await button(b, 'فرستادن کد').click({ force: true });
      await refused.waitFor();
      assert.equal(await codeField(b).count(), 0);
      // The way back to the code box, for the next round.
      await numberField(b).fill(first);
      await button(b, 'برگشتن به کد').click();
      await codeField(b).waitFor();
    }
    // A page that was opened again knows nothing of the wait, so here the server itself refuses.
    await b.reload();
    await button(b, 'تغییر شماره').click();
    await numberField(b).fill(others[0]!);
    const answer = b.waitForResponse((response) => response.url().endsWith('/api/me/phone'));
    await button(b, 'فرستادن کد').click();
    assert.equal((await answer).status(), 429);
    await refused.waitFor();
    assert.deepEqual(service.codes().map(({ mobile }) => mobile), [PHONE, first]);
  });

  await t.test('10: the number is nowhere to be seen for another member', async () => {
    const digits = (content: string) => latinDigits(content).replace(/[^\d]/g, '');
    for (const [name, sign] of [
      ['اعضا و دعوت', 'مریم'],
      ['تاریخچه', 'نان'],
    ] as const) {
      await openMore(b, name);
      await b.getByRole('main').getByText(sign).first().waitFor();
      const shown = await b.locator('body').innerText();
      assert.ok(!digits(shown).includes(PHONE.slice(1)), name);
      assert.ok(!latinDigits(shown).includes(PHONE.slice(-4)), name);
    }
    for (const path of ['/api/state', '/api/history', '/api/me/notifications']) {
      const answer = await b.context().request.get(server.url + path);
      assert.equal(answer.status(), 200);
      const body = await answer.text();
      assert.ok(!latinDigits(body).includes(PHONE.slice(1)), path);
      if (path === '/api/state') assert.doesNotMatch(body, /phone/i);
    }
    // It is still there for Maryam herself, so there was something to hide.
    await smsPart(a).getByText(PHONE_TYPED, { exact: true }).waitFor();
  });

  await t.test('11: without the number no more SMS', async () => {
    const before = service.requests.length;
    await button(a, 'حذف شماره').click();
    await button(a.getByRole('dialog'), 'حذف شماره').click();
    await numberField(a).waitFor();
    assert.equal(await numberField(a).inputValue(), '');
    assert.equal(await smsSwitch(a).count(), 0);
    assert.equal(await smsPart(a).getByText(PHONE_TYPED).count(), 0);
    await openTab(b, 'خرید');
    await add(b, 'نمک');
    await sleep(AFTER_WINDOW_MS);
    assert.equal(service.requests.length, before);
  });

  assert.deepEqual(problems, []);
});

test('step 6, exit, 7: the third SMS over a cap of two is not sent, and the page says why', { timeout: 120_000 }, async (t) => {
  const server = await startServer(t, 2);
  const { service } = server;
  const { a, b, problems } = await twoMembers(t, server);
  await openMore(a, 'خبرها');
  await numberField(a).fill(PHONE);
  await button(a, 'فرستادن کد').click();
  await codeField(a).fill(service.lastCode());
  await button(a, 'تأیید').click();
  await smsSwitch(a).waitFor();
  await turnOnSms(a);

  for (const [index, name] of ['نان', 'پنیر'].entries()) {
    await add(b, name);
    await until(`SMS ${index + 1}`, () => service.news().length === index + 1);
  }
  await add(b, 'کره');
  await sleep(AFTER_WINDOW_MS);
  assert.deepEqual(service.news().map((one) => valueOf(one, 'ADDED')), ['نان', 'پنیر']);
  await text(a, 'سقف پیامک امروز پر شد').waitFor({ timeout: 20_000 });
  await text(a, 'امروز ۲ از ۲ پیامک').waitFor();
  assert.deepEqual(problems, []);
});

test('step 6, exit, 12: without the variables of sms.ir SMS is off, and all the rest works', { timeout: 120_000 }, async (t) => {
  const program = await startProgram(t);
  const { a, b, problems } = await twoMembers(t, program);
  await openMore(a, 'خبرها');
  await smsPart(a).getByText('پیامک روی این نصب راه‌اندازی نشده است').waitFor();
  assert.equal(await smsSwitch(a).isChecked(), false);
  assert.equal(await smsSwitch(a).isDisabled(), true);
  assert.equal(await numberField(a).count(), 0);
  await button(a, 'خبرم کن').waitFor();
  await fitsEverywhere(a, 'not set up');

  // The list goes from one to the other and back, and ends up in the home and the history.
  await openTab(a, 'خرید');
  await add(b, 'شیر');
  await shopRow(a, 'شیر').waitFor();
  await button(a, 'خریدم، شیر').click();
  await shopRow(b, 'شیر').waitFor({ state: 'detached' });
  await openTab(b, 'خانه');
  await b.getByRole('group', { name: 'وضعیت شیر در خانه' }).getByRole('button', { name: 'تمام شد' }).click();
  await shopRow(a, 'شیر').waitFor();
  await openMore(b, 'تاریخچه');
  await b.getByRole('main').getByText('شیر').first().waitFor();
  await openMore(b, 'اعضا و دعوت');
  await b.getByRole('main').getByText('مریم').first().waitFor();
  assert.deepEqual(problems, []);
});

test('step 6, exit, 13: every state fits the three widths, and the keyboard is enough', { timeout: 120_000 }, async (t) => {
  const server = await startServer(t);
  const { service } = server;
  const problems: string[] = [];
  const a = await newDevice(t, server.url, problems);
  await setUpHome(a, server.setupLink);
  await openMore(a, 'خبرها');
  await fitsEverywhere(a, 'no number');

  await tabTo(a, numberField(a), 'the field of the number');
  await a.keyboard.type(PHONE);
  await tabTo(a, button(a, 'فرستادن کد'), 'the button that sends the code');
  await a.keyboard.press('Enter');
  await codeField(a).waitFor();
  await fitsEverywhere(a, 'the code');

  await tabTo(a, codeField(a), 'the field of the code');
  await a.keyboard.type(service.lastCode());
  await tabTo(a, button(a, 'تأیید'), 'the button that verifies');
  await a.keyboard.press('Space');
  await smsSwitch(a).waitFor();
  await fitsEverywhere(a, 'verified');

  await tabTo(a, smsSwitch(a), 'the switch');
  await a.keyboard.press('Space');
  await text(a, 'پیامک روشن شد.').waitFor();
  assert.equal(await smsSwitch(a).isChecked(), true);

  await tabTo(a, button(a, 'پیامک آزمایشی'), 'the test');
  await a.keyboard.press('Enter');
  await text(a, 'رسید؟').waitFor();
  assert.equal(valueOf(service.news()[0]!, 'ADDED'), 'خبر آزمایشی');
  await fitsEverywhere(a, 'the test');
  await tabTo(a, button(a, 'نه، نرسید'), 'the answer');
  await a.keyboard.press('Enter');
  await a.getByRole('heading', { name: 'اگر پیامک نرسید' }).waitFor();
  await fitsEverywhere(a, 'the guide');

  await tabTo(a, button(a, 'حذف شماره'), 'the button that deletes the number');
  await a.keyboard.press('Enter');
  const dialog = a.getByRole('dialog');
  await tabTo(a, button(dialog, 'حذف شماره'), 'the confirmation');
  await a.keyboard.press('Enter');
  await numberField(a).waitFor();
  assert.deepEqual(problems, []);
});
