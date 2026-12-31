// Step 1 from the outside: the real program in its own process, met through the installed Chromium.
// One test for each point that the step has to prove. Needs `npm run build`.
import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import type { Browser, Page } from 'playwright-core';
import { launchBrowser } from '../helpers/browser.ts';
import { tempDir } from '../helpers/server.ts';
import { openPage, OUR_HOME } from '../helpers/pages.ts';

const ROOT = join(import.meta.dirname, '../..');
const NOT_SET_UP = 'این خانه هنوز راه‌اندازی نشده است.';
const ALREADY_BUILT = 'این خانه قبلاً ساخته شده است';
const ASK_FOR_INVITE = 'برای ورود، از مدیر خانه پیوند دعوت بگیرید.';
const EMPTY_LIST = 'فهرست خرید خالی است';
const LOGOUT = 'خروج از آشپزباشی در این دستگاه';
const MADE_UP = '/#/setup/AAAA-AAAA-AAAA';

async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}

/** Runs the program as `npm start` does, and reads the setup link from what it prints. */
async function startProgram(t: TestContext, dataDir: string, port: number) {
  const child = spawn(process.execPath, ['server/main.ts'], {
    cwd: ROOT,
    env: { PATH: process.env.PATH, PORT: String(port), DATA_DIR: dataDir },
  });
  t.after(() => child.kill('SIGKILL'));
  let stdout = '';
  let all = '';
  child.stdout.on('data', (chunk) => ((stdout += chunk), (all += chunk)));
  child.stderr.on('data', (chunk) => (all += chunk));
  const url = `http://localhost:${port}`;
  for (let i = 0; !(await fetch(`${url}/api/health`).then((r) => r.ok, () => false)); i++) {
    if (i > 200 || child.exitCode !== null) assert.fail(`the server did not start:\n${all}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return { child, url, output: () => all, link: stdout.match(/http\S+\/#\/setup\/\S+/)?.[0] };
}

async function stopProgram(child: ChildProcess) {
  const exit = once(child, 'exit');
  child.kill('SIGTERM');
  assert.deepEqual(await exit, [0, null]);
}

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name });
const homeName = (page: Page) => page.getByLabel('نام خانه');
const memberName = (page: Page) => page.getByLabel('نام شما');
const createHome = (page: Page) => page.getByRole('button', { name: 'ساختن خانه' });
const tabs = (page: Page) => page.getByRole('navigation').getByRole('link');
const fields = (page: Page) => page.locator('form, input');

async function checkLayout(page: Page, where: string) {
  const { extra, direction } = await page.evaluate(() => ({
    extra: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    direction: getComputedStyle(document.body).direction,
  }));
  assert.equal(extra, 0, `horizontal scroll: ${where}`);
  assert.equal(direction, 'rtl', where);
}

/** Presses Tab until the element with this label or text has the focus. */
async function tabTo(page: Page, name: string) {
  const seen: string[] = [];
  for (let i = 0; i < 15; i++) {
    await page.keyboard.press('Tab');
    const focused = await page.evaluate(() => {
      const element = document.activeElement as HTMLInputElement;
      return (element.ariaLabel ?? element.labels?.[0]?.textContent ?? element.textContent ?? '').trim();
    });
    if (focused === name) return;
    seen.push(focused);
  }
  assert.fail(`Tab never reached "${name}", only: ${seen.join(' | ')}`);
}

test('step 1: the base, the setup of the home and the shell', { timeout: 180_000 }, async (t) => {
  // What every page of this file reports, for the last point.
  const problems: string[] = [];
  const hosts = new Set<string>();

  async function newPage(browser: Browser, width = 390, height = 844) {
    const context = await browser.newContext({ viewport: { width, height } });
    context.on('request', (request) => hosts.add(new URL(request.url()).host));
    context.on('weberror', (error) => problems.push(error.error().message));
    context.on('console', (message) => {
      // Chromium logs the expected 401 of a signed-out device as an error.
      const expected = message.text().startsWith('Failed to load resource') && message.text().includes('401');
      if (message.type() === 'error' && !expected) problems.push(message.text());
    });
    const page = await context.newPage();
    page.setDefaultTimeout(7000);
    return page;
  }

  const dataDir = tempDir(t);
  const port = await freePort();
  const ownHosts = [`localhost:${port}`];
  const program = await startProgram(t, dataDir, port);
  const browser = await launchBrowser(t);
  const page = await newPage(browser);
  const link = program.link ?? '';

  await t.test('1. a setup link is printed, and the plain address says there is no home yet', async () => {
    assert.ok(link.startsWith(`${program.url}/#/setup/`), program.output());
    await page.goto(program.url);
    await heading(page, NOT_SET_UP).waitFor();
    assert.equal(await fields(page).count(), 0);
  });

  await t.test('2. the setup link makes the home and leads to the shell', async () => {
    await page.goto(link);
    await homeName(page).fill('خانه‌ی ما');
    await memberName(page).fill('مریم');
    await createHome(page).click();
    await heading(page, 'امروز').waitFor();
    assert.deepEqual(await tabs(page).allTextContents(), ['امروز', 'غذاها', 'خرید', 'آشپزخانه']);
    await tabs(page).nth(2).click();
    await page.getByText(EMPTY_LIST).waitFor();
    await openPage(page, OUR_HOME);
    for (const text of ['خانه‌ی ما', 'مریم', 'مدیر']) {
      await page.getByRole('main').getByText(text, { exact: true }).waitFor();
    }
  });

  await t.test('3. a reload keeps the member signed in', async () => {
    await page.reload();
    await page.getByRole('main').getByText('مریم', { exact: true }).waitFor();
    assert.equal(await tabs(page).count(), 4);
  });

  await t.test('4. the used link and a made-up one give no form in a fresh browser', async (t) => {
    const other = await launchBrowser(t);
    for (const address of [link, program.url + MADE_UP]) {
      const visitor = await newPage(other);
      await visitor.goto(address);
      await heading(visitor, ALREADY_BUILT).waitFor();
      assert.equal(await fields(visitor).count(), 0);
    }
  });

  await t.test('5. an empty name is reported under its own field and makes no home', async (t) => {
    const freshPort = await freePort();
    ownHosts.push(`localhost:${freshPort}`);
    const fresh = await startProgram(t, tempDir(t), freshPort);
    const visitor = await newPage(browser);

    // Before there is a home, a made-up code gives no form either (point 4).
    await visitor.goto(fresh.url + MADE_UP);
    await heading(visitor, 'این پیوند دیگر معتبر نیست').waitFor();
    assert.equal(await fields(visitor).count(), 0);

    const cases = [
      { home: '', member: 'مریم', field: homeName, message: 'نام خانه را بنویسید.' },
      { home: 'خانه‌ی ما', member: '', field: memberName, message: 'نام خود را بنویسید.' },
    ];
    for (const { home, member, field, message } of cases) {
      const form = await newPage(browser);
      await form.goto(fresh.link!);
      await homeName(form).fill(home);
      await memberName(form).fill(member);
      await createHome(form).click();
      const error = form.getByText(message);
      await error.waitFor();
      assert.equal(await form.locator('.field-error').count(), 1, 'only the empty field has an error');
      const input = (await field(form).boundingBox())!;
      const below = (await error.boundingBox())!.y - (input.y + input.height);
      assert.ok(below >= 0 && below < 30, `the error is ${below}px below its field`);
      await form.goto(fresh.url);
      await form.reload();
      await heading(form, NOT_SET_UP).waitFor();
    }
  });

  await t.test('6. a confirmed logout lasts, and tells how to get an invitation', async () => {
    await page.getByRole('button', { name: LOGOUT }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'خارج می‌شوم' }).click();
    await heading(page, ASK_FOR_INVITE).waitFor();
    await page.reload();
    await heading(page, ASK_FOR_INVITE).waitFor();
    assert.equal(await tabs(page).count(), 0);
  });

  await t.test('7. a restart with the same data prints no new setup link', async (t) => {
    await stopProgram(program.child);
    const again = await startProgram(t, dataDir, port);
    assert.match(again.output(), /آماده است/);
    assert.equal(again.link, undefined);
    assert.doesNotMatch(again.output(), /setup\/|پیوند راه‌اندازی/);
    // The home is still there.
    await page.goto(again.url);
    await page.reload();
    await heading(page, ASK_FOR_INVITE).waitFor();
  });

  for (const [width, height] of [[320, 640], [390, 844], [1280, 800]] as const) {
    await t.test(`8. right to left, no sideways scroll, keyboard only at ${width}px`, async (t) => {
      const ownPort = await freePort();
      ownHosts.push(`localhost:${ownPort}`);
      const own = await startProgram(t, tempDir(t), ownPort);
      const user = await newPage(browser, width, height);
      const press = (key: 'Enter' | 'Escape') => user.keyboard.press(key);

      await user.goto(own.url);
      await heading(user, NOT_SET_UP).waitFor();
      await checkLayout(user, 'no home yet');

      await user.goto(own.link!);
      await homeName(user).waitFor();
      await checkLayout(user, 'setup form');
      await tabTo(user, 'ساختن خانه');
      await press('Enter');
      await user.getByText('نام خانه را بنویسید.').waitFor();
      await checkLayout(user, 'setup form with errors');
      // The focus is on the first wrong field now.
      await user.keyboard.type('خانه‌ی ما');
      await tabTo(user, 'نام شما');
      await user.keyboard.type('مریم');
      await tabTo(user, 'ساختن خانه');
      await press('Enter');
      await heading(user, 'امروز').waitFor();
      await checkLayout(user, 'today');
      await openPage(user, 'خرید');
      await user.getByText(EMPTY_LIST).waitFor();
      await checkLayout(user, 'shopping tab');

      await tabTo(user, 'آشپزخانه');
      await press('Enter');
      await heading(user, 'آشپزخانه').waitFor();
      await checkLayout(user, 'home tab');
      await tabTo(user, 'خانه‌ی ما و تنظیمات، مریم');
      await press('Enter');
      await heading(user, 'خانه‌ی ما').waitFor();
      await checkLayout(user, 'more tab');

      const dialog = user.getByRole('dialog');
      await tabTo(user, LOGOUT);
      await press('Enter');
      await dialog.waitFor();
      await checkLayout(user, 'logout dialog');
      await press('Escape');
      await dialog.waitFor({ state: 'detached' });
      assert.equal(await tabs(user).count(), 4, 'Escape does not log out');
      await press('Enter'); // the focus is back on the logout row
      await dialog.waitFor();
      await tabTo(user, 'خارج می‌شوم');
      await press('Enter');
      await heading(user, ASK_FOR_INVITE).waitFor();
      await checkLayout(user, 'signed out');
      // Before its server stops: a page that is still open may be fetching its icon.
      await user.context().close();
    });
  }

  await t.test('9. no CSP error in the console and no request to another host', async () => {
    assert.deepEqual(problems, []);
    assert.deepEqual([...hosts].sort(), [...ownHosts].sort());
  });
});
