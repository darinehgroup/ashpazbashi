// Step 3 from the outside: the real program in its own process, met through the installed Chromium.
// The numbers are the points that the step has to prove. Needs `npm run build`.
import assert from 'node:assert/strict';
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { type AddressInfo, createServer } from 'node:net';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import type { Browser, BrowserContext, Page } from 'playwright-core';
import { launchBrowser } from '../helpers/browser.ts';
import { tempDir } from '../helpers/server.ts';
import { openPage, tabLink } from '../helpers/pages.ts';

const ROOT = join(import.meta.dirname, '../..');

async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}

async function startProgram(t: TestContext) {
  const port = await freePort();
  const env = { PATH: process.env.PATH, PORT: String(port), DATA_DIR: tempDir(t) };
  const child: ChildProcess = spawn(process.execPath, ['server/main.ts'], { cwd: ROOT, env });
  t.after(() => void child.kill('SIGKILL'));
  let stdout = '';
  child.stdout!.on('data', (chunk) => (stdout += chunk));
  child.stderr!.resume();
  const url = `http://localhost:${port}`;
  for (let i = 0; !(await fetch(`${url}/api/health`).then((r) => r.ok, () => false)); i++) {
    if (i > 200 || child.exitCode !== null) assert.fail('the server did not start');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const ownerCode = () => {
    const output = execFileSync('npm', ['run', 'owner-code'], { cwd: ROOT, env, encoding: 'utf8' });
    return output.match(/[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}/)![0];
  };
  return { url, link: stdout.match(/http\S+\/#\/setup\/\S+/)![0], ownerCode };
}

/** A new profile of the browser: nothing stored, nobody signed in. */
async function freshBrowser(browser: Browser, problems: string[], width = 390) {
  return newPage(await browser.newContext({ viewport: { width, height: 844 }, serviceWorkers: 'block' }), problems);
}

async function newPage(context: BrowserContext, problems: string[]) {
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (error) => problems.push(error.message));
  return page;
}

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name, exact: true });
const nameBox = (page: Page) => page.getByLabel('نام شما');
const joinButton = (page: Page) => page.getByRole('button', { name: 'ورود به خانه' });
const codeBox = (page: Page) => page.getByLabel('کد ورود');
const enter = (page: Page) => page.getByRole('button', { name: 'ورود', exact: true });
const create = (page: Page) => page.getByRole('button', { name: 'ساختن پیوند دعوت' });
const invites = (page: Page) => page.locator('.invite');
const members = (page: Page) => page.locator('.member');
const link = (page: Page) => page.locator('.invite-card .link');
const dialog = (page: Page) => page.getByRole('dialog');
const ENDED = 'دسترسی شما به این خانه برداشته شده یا نشست تمام شده است';

const open = openPage;

/** Creates an invite on the members page and closes its card again. */
async function invite(page: Page): Promise<string> {
  await create(page).click();
  const address = (await link(page).textContent())!;
  await page.getByRole('button', { name: 'بستن پیوند' }).click();
  await dialog(page).getByRole('button', { name: 'بستن پیوند' }).click();
  await create(page).waitFor();
  return address;
}

async function noSidewaysScroll(page: Page, where: string) {
  const extra = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.equal(extra, 0, `horizontal scroll: ${where}`);
}

async function tabTo(page: Page, name: string | RegExp) {
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press('Tab');
    const focused = await page.evaluate(() => {
      const element = document.activeElement as HTMLInputElement;
      return (element.ariaLabel ?? element.labels?.[0]?.textContent ?? element.textContent ?? '').trim();
    });
    if (typeof name === 'string' ? focused === name : name.test(focused)) return;
  }
  assert.fail(`Tab never reached "${name}"`);
}

test('step 3: invitations, members and a second device', { timeout: 240_000 }, async (t) => {
  const program = await startProgram(t);
  const browser = await launchBrowser(t);
  const problems: string[] = [];
  const a = await freshBrowser(browser, problems);
  const b = await freshBrowser(browser, problems);

  await a.goto(program.link);
  await a.getByLabel('نام خانه').fill('خانه‌ی ما');
  await nameBox(a).fill('مریم');
  await a.getByRole('button', { name: 'ساختن خانه' }).click();
  await openPage(a, 'خرید');
  for (const item of ['شیر', 'نان']) {
    await a.getByRole('combobox', { name: 'افزودن به فهرست' }).fill(item);
    await a.getByRole('combobox', { name: 'افزودن به فهرست' }).press('Enter');
    await a.getByRole('button', { name: `خریدم، ${item}` }).waitFor();
  }

  // 1: a new link, its explanation, and one open invite.
  await open(a, 'خانه‌ی ما', 'اعضا و دعوت');
  await a.getByText('دعوت بازی نیست').waitFor();
  await create(a).click();
  await a.getByRole('heading', { name: 'پیوند دعوت آماده است' }).waitFor();
  await a.getByText('این پیوند فقط برای یک نفر و تا ۴۸ ساعت کار می‌کند و فقط همین حالا دیده می‌شود.').waitFor();
  const first = (await link(a).textContent())!;
  assert.match(first, /\/#\/join\/[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  await invites(a).first().getByText('۴۸ ساعت دیگر').waitFor();
  assert.equal(await invites(a).count(), 1);

  // The link is not to be had again once the page is left, so leaving asks first.
  await a.getByRole('button', { name: 'بستن پیوند' }).click();
  await dialog(a).getByRole('button', { name: 'برگشتن به پیوند' }).click();
  assert.equal(await a.evaluate(() => document.activeElement?.textContent), 'بستن پیوند');
  await a.goBack();
  await dialog(a).getByRole('button', { name: 'برگشتن به پیوند' }).click();
  assert.equal(await link(a).textContent(), first);
  await tabLink(a, 'آشپزخانه').click();
  await dialog(a).getByRole('button', { name: 'برگشتن به پیوند' }).click();
  await heading(a, 'اعضا و دعوت').waitFor();
  assert.equal(await link(a).textContent(), first);
  const stored = await a.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
  assert.ok(!stored.includes(first.split('/').at(-1)!), 'the link is stored');

  // 2: opening consumes nothing; then علی joins and sees the same list.
  await b.goto(first);
  await nameBox(b).waitFor();
  // The same browser opens it again, with whatever the first look has left there.
  await b.close();
  const b2 = await newPage(b.context(), problems);
  await b2.goto(first);
  await heading(b2, 'به آشپزباشی خوش آمدید').waitFor();
  await nameBox(b2).fill('علی');
  await joinButton(b2).click();
  await b2.getByText('به خانه پیوستید.').waitFor();
  assert.equal(b2.url(), `${program.url}/#/`);
  assert.equal(await b2.evaluate(() => document.activeElement?.textContent), 'امروز');
  await openPage(b2, 'خرید');
  await b2.getByRole('button', { name: 'خریدم، شیر' }).waitFor();
  await b2.getByRole('button', { name: 'خریدم، نان' }).waitFor();
  // The card on the admin's screen hears of it by itself.
  await a.getByText('این دعوت استفاده شد.').waitFor();
  await a.reload();
  await members(a).filter({ hasText: 'علی' }).waitFor();
  await a.getByText('دعوت بازی نیست').waitFor();

  // 3: the used link.
  const c = await freshBrowser(browser, problems);
  await c.goto(first);
  await heading(c, 'این دعوت قبلاً استفاده شده است.').waitFor();
  assert.equal(await nameBox(c).count(), 0);
  // And on a signed-in device it only says who is signed in.
  await b2.goto(first);
  await heading(b2, 'شما با نام علی وارد هستید').waitFor();
  await b2.getByRole('button', { name: 'رفتن به فهرست' }).click();
  await heading(b2, 'فهرست خرید').waitFor();

  // 4: a cancelled link, and a made-up one.
  const second = await invite(a);
  await a.getByRole('button', { name: /^لغو دعوت ساخته‌شده امروز/ }).click();
  assert.equal(await a.evaluate(() => document.activeElement?.textContent), 'نگه داشتن دعوت');
  await dialog(a).getByRole('button', { name: 'لغو دعوت' }).click();
  await a.getByText('دعوت لغو شد').waitFor();
  await a.getByText('دعوت بازی نیست').waitFor();
  await c.goto(second);
  await heading(c, 'مدیر خانه این دعوت را لغو کرده است.').waitFor();
  await c.goto(`${program.url}/#/join/AAAA-AAAA-AAAA`);
  await heading(c, 'این پیوند دعوت معتبر نیست.').waitFor();

  // 5: a name that is taken; the invite stays usable.
  const third = await invite(a);
  await c.goto(third);
  await nameBox(c).fill('مریم');
  await nameBox(c).press('Enter');
  await c.getByText('این نام در خانه هست').waitFor();
  assert.equal(await nameBox(c).inputValue(), 'مریم');
  assert.equal(await nameBox(c).getAttribute('aria-invalid'), 'true');
  const field = (await nameBox(c).boundingBox())!;
  const message = (await c.getByText('این نام در خانه هست').boundingBox())!;
  assert.ok(message.y >= field.y + field.height, 'the message is under the field');
  assert.ok(message.y - field.y - field.height < 24, 'the message is right at the field');
  await nameBox(c).fill('سارا');
  await joinButton(c).click();
  await heading(c, 'امروز').waitFor();
  await openPage(c, 'خرید');

  // 6: an ordinary member has no button to manage anything.
  await open(b2, 'خانه‌ی ما');
  assert.equal(await b2.getByRole('main').getByText(/ساختن پیوند|حذف/).count(), 0);
  await open(b2, 'خانه‌ی ما', 'اعضا و دعوت');
  await members(b2).filter({ hasText: 'سارا' }).waitFor();
  assert.equal(await members(b2).count(), 3);
  assert.equal(await create(b2).count(), 0);
  assert.equal(await b2.getByRole('button', { name: /از خانه/ }).count(), 0);
  assert.equal(await b2.getByRole('link', { name: /کد ورود برای دستگاه تازه/ }).count(), 0);
  assert.equal(await b2.getByText('دعوت‌های باز').count(), 0);
  await b2.goto(`${program.url}/#/more/members/1`);
  await heading(b2, 'اعضا و دعوت').waitFor();

  // 7: a code from علی's device signs the fourth browser in as علی.
  await open(b2, 'خانه‌ی ما', 'وصل کردن دستگاه دیگر');
  await b2.getByRole('button', { name: 'گرفتن کد' }).click();
  await b2.getByRole('heading', { name: 'کد ورود شما' }).waitFor();
  await b2.getByRole('timer').getByText(/(۱۰:۰۰|۰۹:۵\d) مانده/).waitFor();
  const code = (await b2.locator('.code-display > span[aria-hidden]').allTextContents()).join('-');
  const d = await freshBrowser(browser, problems);
  await d.goto(program.url);
  await codeBox(d).pressSequentially(code.replaceAll('-', '').toLowerCase());
  assert.equal(await codeBox(d).inputValue(), code);
  await enter(d).click();
  await d.getByText('این دستگاه وصل شد.').waitFor();
  await open(d, 'خانه‌ی ما');
  await d.locator('.home-member').getByText('علی').waitFor();
  await open(d, 'خانه‌ی ما', 'اعضا و دعوت');
  await members(d).filter({ hasText: 'علی' }).getByText('شما').waitFor();
  assert.equal(await members(d).count(), 3);
  // The device that gave the code hears of it.
  await b2.getByRole('heading', { name: 'دستگاه دیگر وصل شد.' }).waitFor();
  const e = await freshBrowser(browser, problems);
  await e.goto(program.url);
  await codeBox(e).fill(code);
  await enter(e).click();
  await e.getByText('این کد قبلاً استفاده شده است. کد تازه بگیرید.').waitFor();
  await e.reload();
  await codeBox(e).waitFor();

  // The admin's code for another member names them all the way.
  // Others' joining shows on the next load; live updates are the next step.
  await a.reload();
  await a.getByRole('link', { name: 'کد ورود برای دستگاه تازه برای سارا' }).click();
  await heading(a, 'کد ورود برای سارا').waitFor();
  await a.getByRole('button', { name: 'گرفتن کد ورود برای سارا' }).click();
  await a.getByRole('heading', { name: 'کد ورود سارا' }).waitFor();
  await a.goBack();
  await heading(a, 'اعضا و دعوت').waitFor();
  assert.equal(
    await a.evaluate(() => document.activeElement?.getAttribute('aria-label')),
    'کد ورود برای دستگاه تازه برای سارا',
  );

  // 8: after removal both of علی's devices are out.
  await open(b2, 'خرید');
  await a.getByRole('button', { name: 'حذف علی از خانه' }).click();
  await dialog(a).getByText('علی دیگر فهرست را نمی‌بیند و از همه‌ی دستگاه‌هایش خارج می‌شود. نامش در تاریخچه می‌ماند.').waitFor();
  assert.equal(await a.evaluate(() => document.activeElement?.textContent), 'نگه داشتن علی');
  await dialog(a).getByRole('button', { name: 'حذف از خانه' }).click();
  await a.getByText('علی حذف شد').waitFor();
  assert.equal(await members(a).count(), 2);
  // Without a touch: the live connection is closed by the server, and the page learns why.
  await b2.getByText(ENDED).waitFor();
  assert.equal(await b2.getByText('شیر').count(), 0);
  await d.reload();
  await d.getByText(ENDED).waitFor();
  await d.reload();
  await d.getByText(ENDED).waitFor();
  // A device that never was signed in gets no such notice.
  await e.reload();
  await codeBox(e).waitFor();
  assert.equal(await e.getByText(ENDED).count(), 0);

  // 9: the history tells both.
  await open(a, 'خانه‌ی ما', 'تاریخچه');
  await a.getByText('علی به خانه پیوست.').waitFor();
  await a.getByText('مریم، علی را از خانه حذف کرد.').waitFor();

  // 10: out everywhere, and back with the code from the server.
  await open(a, 'خانه‌ی ما');
  await a.getByRole('button', { name: 'خروج از همه‌ی دستگاه‌ها' }).click();
  assert.equal(await a.evaluate(() => document.activeElement?.textContent), 'می‌مانم');
  await dialog(a).getByRole('button', { name: 'از همه خارج می‌شوم' }).click();
  await a.getByText('از همه‌ی دستگاه‌ها خارج شدید.').waitFor();
  assert.equal(await a.getByText(ENDED).count(), 0);
  await codeBox(a).fill(program.ownerCode());
  await enter(a).click();
  await open(a, 'خانه‌ی ما');
  await a.locator('.home-member').getByText('مریم').waitFor();
  await a.locator('.home-member').getByText('مدیر').waitFor();

  assert.deepEqual(problems, []);
});

test('step 3, 11: narrow and wide screens, and the keyboard alone', { timeout: 180_000 }, async (t) => {
  const program = await startProgram(t);
  const browser = await launchBrowser(t);
  const problems: string[] = [];
  const admin = await freshBrowser(browser, problems, 320);
  await admin.goto(program.link);
  await admin.getByLabel('نام خانه').fill('خانه‌ی ما');
  await nameBox(admin).fill('مریم');
  await nameBox(admin).press('Enter');
  await heading(admin, 'امروز').waitFor();
  await openPage(admin, 'خرید');

  // Make an invite, copy it and cancel nothing: all by keyboard.
  await admin.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await tabTo(admin, /^خانه‌ی ما و تنظیمات/);
  await admin.keyboard.press('Enter');
  // The next key waits for the screen, which changes a moment after the address.
  await heading(admin, 'خانه‌ی ما').waitFor();
  await tabTo(admin, 'اعضا و دعوت');
  await admin.keyboard.press('Enter');
  await create(admin).waitFor();
  await tabTo(admin, 'ساختن پیوند دعوت');
  await admin.keyboard.press('Enter');
  await link(admin).waitFor();
  const address = (await link(admin).textContent())!;
  for (const width of [320, 390, 1280]) {
    await admin.setViewportSize({ width, height: 844 });
    await noSidewaysScroll(admin, `members at ${width}`);
  }
  await admin.setViewportSize({ width: 320, height: 844 });
  await tabTo(admin, 'کپی');
  await admin.keyboard.press('Enter');
  await admin.getByText('کپی شد').waitFor();
  assert.equal(await admin.evaluate(() => navigator.clipboard.readText()), address);
  // Copied, so closing asks nothing.
  await tabTo(admin, 'بستن پیوند');
  await admin.keyboard.press('Enter');
  await create(admin).waitFor();
  assert.equal(await dialog(admin).count(), 0);
  assert.equal(await admin.evaluate(() => document.activeElement?.textContent), 'ساختن پیوند دعوت');

  const joiner = await freshBrowser(browser, problems, 320);
  await joiner.goto(address);
  await nameBox(joiner).waitFor();
  for (const width of [320, 390, 1280]) {
    await joiner.setViewportSize({ width, height: 844 });
    await noSidewaysScroll(joiner, `join at ${width}`);
  }
  await tabTo(joiner, 'نام شما');
  await joiner.keyboard.type('<b>علی</b>');
  await joiner.keyboard.press('Enter');
  await heading(joiner, 'امروز').waitFor();
  await openPage(joiner, 'خرید');

  // The code, complete at every width.
  await admin.reload();
  await members(admin).filter({ hasText: '<b>علی</b>' }).waitFor();
  assert.equal(await admin.locator('.member b').count(), 0);
  // With another member, a link and an open invite the page has all its buttons.
  await tabTo(admin, 'ساختن پیوند دعوت');
  await admin.keyboard.press('Enter');
  await link(admin).waitFor();
  await invites(admin).waitFor();
  for (const width of [320, 390, 1280]) {
    await admin.setViewportSize({ width, height: 844 });
    await noSidewaysScroll(admin, `members with everything at ${width}`);
  }
  await admin.setViewportSize({ width: 320, height: 844 });
  await tabTo(admin, /^لغو دعوت ساخته‌شده/);
  await admin.keyboard.press('Enter');
  await dialog(admin).waitFor();
  await noSidewaysScroll(admin, 'cancelling an invite at 320');
  await tabTo(admin, 'لغو دعوت');
  await admin.keyboard.press('Enter');
  await admin.getByText('دعوت بازی نیست').waitFor();
  await open(admin, 'خانه‌ی ما', 'وصل کردن دستگاه دیگر');
  await tabTo(admin, 'گرفتن کد');
  await admin.keyboard.press('Enter');
  await admin.getByRole('timer').waitFor();
  assert.match((await admin.locator('.code-display > span[aria-hidden]').allTextContents()).join(''), /^[A-Z2-9]{12}$/);
  for (const width of [320, 390, 1280]) {
    await admin.setViewportSize({ width, height: 844 });
    await noSidewaysScroll(admin, `device code at ${width}`);
    for (const group of await admin.locator('.code-display > span[aria-hidden]').all()) {
      const box = (await group.boundingBox())!;
      assert.ok(box.x >= 0 && box.x + box.width <= width, `a group of the code is cut off at ${width}`);
    }
  }
  await tabTo(admin, 'کپی');
  await admin.keyboard.press('Enter');
  await admin.getByText('کپی شد').waitFor();
  const code = await admin.evaluate(() => navigator.clipboard.readText());

  // Pasted whole, with Persian digits and spaces, and sent with Enter.
  const second = await freshBrowser(browser, problems, 320);
  await second.goto(program.url);
  await codeBox(second).waitFor();
  const persian = code.toLowerCase().replaceAll('-', ' ').replace(/\d/g, (digit) => '۰۱۲۳۴۵۶۷۸۹'[Number(digit)]!);
  await tabTo(second, 'کد ورود');
  await second.keyboard.insertText(persian);
  assert.equal(await codeBox(second).inputValue(), code);
  await noSidewaysScroll(second, 'code entry at 320');
  await second.keyboard.press('Enter');
  await heading(second, 'امروز').waitFor();
  await openPage(second, 'خرید');

  // Removing a member, by keyboard too.
  await admin.setViewportSize({ width: 320, height: 844 });
  await open(admin, 'خانه‌ی ما', 'اعضا و دعوت');
  await tabTo(admin, 'حذف <b>علی</b> از خانه');
  await admin.keyboard.press('Enter');
  await dialog(admin).waitFor();
  await tabTo(admin, 'حذف از خانه');
  await admin.keyboard.press('Enter');
  await dialog(admin).waitFor({ state: 'detached' });
  assert.equal(await members(admin).count(), 1);

  assert.deepEqual(problems, []);
});
