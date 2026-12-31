// Step 4 from the outside: two separate profiles of the installed Chromium on the built app, the real
// program in its own process. The numbers are the points that the step has to prove. Needs `npm run build`.
import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { type AddressInfo, createServer } from 'node:net';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Browser, Page, Route } from 'playwright-core';
import { launchBrowser } from '../helpers/browser.ts';
import { tempDir } from '../helpers/server.ts';

const ROOT = join(import.meta.dirname, '../..');
const CUT = 'اینترنت قطع است. آخرین فهرست را می‌بینید.';
const NO_SERVER = 'به آشپزباشی وصل نمی‌شویم. آخرین فهرست را می‌بینید.';
const NEEDS_NET = 'این کار اینترنت می‌خواهد';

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
  const url = `http://localhost:${port}`;
  let child: ChildProcess;
  let stdout = '';

  /** Also starts it again, on the same port and data. */
  async function start() {
    child = spawn(process.execPath, ['server/main.ts'], { cwd: ROOT, env });
    child.stdout!.on('data', (chunk) => (stdout += chunk));
    child.stderr!.resume();
    for (let i = 0; !(await fetch(`${url}/api/health`).then((r) => r.ok, () => false)); i++) {
      if (i > 200 || child.exitCode !== null) assert.fail('the server did not start');
      await sleep(50);
    }
  }
  async function stop() {
    const gone = once(child, 'exit');
    child.kill('SIGTERM');
    await gone;
  }
  t.after(() => void child.kill('SIGKILL'));
  await start();
  return { url, start, stop, link: stdout.match(/http\S+\/#\/setup\/\S+/)![0] };
}

/** A profile of its own: its own cookie, storage and service worker. */
async function freshBrowser(browser: Browser, problems: string[], width = 390) {
  const context = await browser.newContext({ viewport: { width, height: 844 } });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (error) => problems.push(error.message));
  return { context, page };
}

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name, exact: true });
async function open(page: Page, tab: string, row?: string) {
  await page.getByRole('navigation').getByRole('link', { name: tab }).click();
  if (row) await page.getByRole('main').getByRole('link', { name: row }).click();
  await heading(page, row ?? tab).waitFor();
}

const exactly = (text: string) => new RegExp(`^${text}$`);
const row = (page: Page, list: string, name: string) =>
  page.locator(list).filter({ has: page.locator('h3 > bdi', { hasText: exactly(name) }) });
const shopRow = (page: Page, name: string) => row(page, 'li.item', name);
const recentRow = (page: Page, name: string) => row(page, 'li.recent-item', name);
const addBox = (page: Page) => page.getByRole('combobox', { name: 'افزودن به فهرست' });
const buy = (page: Page, name: string) => shopRow(page, name).locator('.buy-button');
const stock = (page: Page, name: string, label: string) =>
  page.getByRole('group', { name: `وضعیت ${name} در خانه` }).getByRole('button', { name: label });
const toast = (page: Page) => page.locator('.toast');
const bar = (page: Page) => page.locator('.net');
const PENDING = 'در انتظار ارسال';

async function add(page: Page, name: string) {
  await addBox(page).fill(name);
  await addBox(page).press('Enter');
}

/** Within the two seconds that the step promises. */
const soon = { timeout: 2000 };

async function noSidewaysScroll(page: Page, where: string) {
  const extra = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.equal(extra, 0, `horizontal scroll: ${where}`);
}

/** Every one of these is entirely inside the width of the window, with none of its text cut off. */
async function fits(page: Page, selector: string, where: string) {
  const boxes = await page.locator(selector).evaluateAll((elements) =>
    elements.map((element) => {
      const { left, right, width } = element.getBoundingClientRect();
      const inside = left >= 0 && right <= document.documentElement.clientWidth;
      return { text: element.textContent, ok: width > 0 && inside && element.scrollWidth <= element.clientWidth + 1 };
    }),
  );
  assert.ok(boxes.length > 0, `nothing to measure: ${where}`);
  assert.deepEqual(boxes.filter((box) => !box.ok), [], `does not fit: ${where}`);
}

const storageKeys = (page: Page) => page.evaluate(() => Object.keys(localStorage).sort());

async function history(page: Page): Promise<string[]> {
  await open(page, 'بیشتر', 'تاریخچه');
  await page.locator('li.event').first().waitFor();
  const lines = await page.locator('li.event p:first-child').allTextContents();
  await open(page, 'خرید');
  return lines;
}

test('step 4: live updates, a weak network and installing', { timeout: 240_000 }, async (t) => {
  const program = await startProgram(t);
  // Two processes of the browser, each with a profile of its own.
  const problems: string[] = [];
  const { page: a } = await freshBrowser(await launchBrowser(t), problems);
  const { page: b, context: bContext } = await freshBrowser(await launchBrowser(t), problems);
  let bLoads = 0;
  b.on('domcontentloaded', () => bLoads++);

  await a.goto(program.link);
  await a.getByLabel('نام خانه').fill('خانه‌ی ما');
  await a.getByLabel('نام شما').fill('مریم');
  await a.getByRole('button', { name: 'ساختن خانه' }).click();
  await add(a, 'شیر');
  await buy(a, 'شیر').click();
  await recentRow(a, 'شیر').waitFor();
  await open(a, 'بیشتر', 'اعضا و دعوت');
  await a.getByRole('button', { name: 'ساختن پیوند دعوت' }).click();
  const invite = (await a.locator('.invite-card .link').textContent())!;
  await a.getByRole('button', { name: 'کپی' }).click();
  await b.goto(invite);
  await b.getByLabel('نام شما').fill('علی');
  await b.getByRole('button', { name: 'ورود به خانه' }).click();
  await heading(b, 'خرید').waitFor();
  await a.goto(`${program.url}/#/home`);
  await heading(a, 'خانه').waitFor();

  const loadsAtStart = bLoads;

  // 1: what one marks as finished, the other has on the list without a touch.
  await stock(a, 'شیر', 'تمام شد').click();
  await shopRow(b, 'شیر').getByText('تمام شده').waitFor(soon);
  await open(a, 'خرید');

  // 2: and the other way round.
  await buy(b, 'شیر').click();
  await recentRow(a, 'شیر').getByText('علی').waitFor(soon);
  await open(a, 'خانه');
  await a.getByRole('region', { name: /^داریم/ }).getByRole('heading', { name: /^شیر/ }).waitFor(soon);
  await open(a, 'خرید');

  // 3: what is being typed stays, and so does the focus.
  await addBox(b).click();
  await b.keyboard.type('ماس');
  await add(a, 'نان');
  await shopRow(b, 'نان').waitFor(soon);
  assert.equal(await addBox(b).inputValue(), 'ماس');
  assert.equal(await addBox(b).evaluate((element) => element === document.activeElement), true);
  await addBox(b).fill('');

  // 4: both buy the same thing at once: one purchase, and one of them is told.
  await add(a, 'برنج');
  await shopRow(b, 'برنج').waitFor(soon);
  const held: Route[] = [];
  for (const page of [a, b]) await page.route('**/api/ops', (route) => void held.push(route));
  await Promise.all([buy(a, 'برنج').click(), buy(b, 'برنج').click()]);
  for (let i = 0; held.length < 2; i++) {
    assert.ok(i < 100, 'both buys are on their way');
    await sleep(20);
  }
  for (const route of held) await route.continue();
  await Promise.race([
    a.getByText('قبلاً توسط علی خریده شد').waitFor(),
    b.getByText('قبلاً توسط مریم خریده شد').waitFor(),
  ]);
  for (const page of [a, b]) await page.unroute('**/api/ops');
  await sleep(500);
  const told = (await a.getByText('قبلاً توسط').count()) + (await b.getByText('قبلاً توسط').count());
  assert.equal(told, 1);
  assert.equal((await history(a)).filter((line) => line.includes('برنج') && line.includes('خرید.')).length, 1);

  assert.equal(bLoads, loadsAtStart, 'everything so far came without loading the page again');

  // 5: without a network the changes wait, and what needs the server says so.
  await b.evaluate(() => navigator.serviceWorker.ready);
  await b.waitForFunction(() => navigator.serviceWorker.controller !== null);
  // Stays untouched on the list, to be seen again in 6.
  await add(a, 'چای');
  await shopRow(b, 'چای').waitFor(soon);

  await bContext.setOffline(true);
  await bar(b).getByText(CUT).waitFor();
  await add(b, 'پنیر');
  await add(b, 'کره');
  await buy(b, 'نان').click();
  await toast(b).getByText('خرید «نان» با وصل شدن فرستاده می‌شود.').waitFor();
  for (const name of ['پنیر', 'کره']) {
    await shopRow(b, name).getByText(PENDING).waitFor();
    assert.equal(await buy(b, name).getAttribute('aria-disabled'), 'true');
    assert.equal(await buy(b, name).getAttribute('aria-label'), `خریدم، ${name}، تا فرستاده شدن غیرفعال است`);
  }
  await buy(b, 'کره').click({ force: true });
  await toast(b).getByText('اول باید فرستاده شود.').waitFor();
  await recentRow(b, 'نان').getByText(PENDING).waitFor();
  assert.equal(await recentRow(b, 'نان').getByRole('button').count(), 0, 'nothing to take back yet');
  await bar(b).getByText('۳ کار در انتظار ارسال').waitFor();

  const undo = recentRow(b, 'شیر').first().getByRole('button');
  assert.equal(await undo.getAttribute('aria-label'), `برگردان، شیر، ${NEEDS_NET}`);
  await undo.click({ force: true });
  await toast(b).getByText(NEEDS_NET).waitFor();
  await open(b, 'خانه');
  const out = stock(b, 'شیر', 'تمام شد');
  assert.equal(await out.getAttribute('aria-disabled'), 'true');
  assert.equal(await stock(b, 'شیر', 'داریم').getAttribute('aria-disabled'), null, 'the current state is not dimmed');
  await out.click({ force: true });
  await toast(b).getByText(NEEDS_NET).waitFor();
  assert.equal(await out.getAttribute('aria-pressed'), 'false');
  await open(b, 'خرید');

  // 6: loaded again without a network: the list and all three are there.
  const reloaded = await b.reload();
  assert.equal(reloaded!.fromServiceWorker(), true);
  assert.equal(await b.evaluate(() => fetch('/api/health').then(() => 'answered', () => 'no network')), 'no network');
  const [offlineWorker] = bContext.serviceWorkers();
  assert.equal(await offlineWorker!.evaluate(() => fetch('/api/health').then(() => 'answered', () => 'no network')), 'no network');
  await heading(b, 'خرید').waitFor();
  await bar(b).getByText(CUT).waitFor();
  await bar(b).getByText('۳ کار در انتظار ارسال').waitFor();
  await bar(b).getByText(/آخرین به‌روزرسانی: امروز [۰-۹]{2}:[۰-۹]{2}/).waitFor();
  await shopRow(b, 'چای').waitFor();
  await recentRow(b, 'شیر').first().waitFor();
  await shopRow(b, 'پنیر').getByText(PENDING).waitFor();
  await shopRow(b, 'کره').getByText(PENDING).waitFor();
  await recentRow(b, 'نان').getByText(PENDING).waitFor();

  // 12: all of it fits the narrowest phone, also with large text.
  await b.setViewportSize({ width: 320, height: 640 });
  await noSidewaysScroll(b, 'the bar and the labels at 320px');
  assert.equal(await b.getByRole('main').getByText(PENDING, { exact: true }).count(), 3);
  await fits(b, '.net, .net-title, .net-count', 'the bar at 320px');
  await fits(b, 'li.item, li.recent-item', 'the rows at 320px');
  for (const label of await b.getByRole('main').getByText(PENDING, { exact: true }).all()) {
    const box = (await label.boundingBox())!;
    assert.ok(box.x >= 0 && box.x + box.width <= 320, 'the label at 320px');
  }
  await b.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  await noSidewaysScroll(b, 'the bar and the labels at 320px with text at 200%');
  await b.evaluate(() => (document.documentElement.style.fontSize = ''));
  await b.setViewportSize({ width: 390, height: 844 });

  // 7: back on a network, each is recorded exactly once.
  await bContext.setOffline(false);
  await bar(b).waitFor({ state: 'detached', timeout: 6000 });
  await b.getByText(PENDING).first().waitFor({ state: 'detached' });
  await shopRow(a, 'پنیر').waitFor(soon);
  await shopRow(a, 'کره').waitFor(soon);
  await recentRow(a, 'نان').getByText('علی').waitFor(soon);
  const lines = await history(a);
  const count = (...words: string[]) => lines.filter((line) => words.every((word) => line.includes(word))).length;
  assert.equal(count('علی', 'پنیر', 'به فهرست اضافه کرد'), 1);
  assert.equal(count('علی', 'کره', 'به فهرست اضافه کرد'), 1);
  assert.equal(count('علی', 'نان', 'را خرید'), 1);
  assert.equal(count('نان', 'را خرید'), 1);
  for (const page of [a, b]) {
    assert.equal(await shopRow(page, 'پنیر').count(), 1);
    assert.equal(await shopRow(page, 'کره').count(), 1);
    // What another member has bought keeps its place for two seconds, without its buttons.
    await shopRow(page, 'نان').waitFor({ state: 'detached', timeout: 4000 });
    assert.equal(await recentRow(page, 'نان').count(), 1);
  }
  // And the touch on "finished" without a network has changed nothing, now or later.
  await open(a, 'خانه');
  assert.equal(await stock(a, 'شیر', 'داریم').getAttribute('aria-pressed'), 'true');
  await open(a, 'خرید');
  assert.deepEqual(await storageKeys(b), ['sabad.signedIn', 'sabad.state.v1']);

  // 8: a buy that waited does not take a newer request off the list.
  await shopRow(b, 'پنیر').waitFor();
  await bContext.setOffline(true);
  await bar(b).getByText(CUT).waitFor();
  await buy(b, 'پنیر').click();
  await recentRow(b, 'پنیر').getByText(PENDING).waitFor();
  await open(a, 'خانه');
  await stock(a, 'پنیر', 'داریم').click();
  await a.getByRole('group', { name: 'وضعیت پنیر در خانه' }).locator('[aria-pressed="true"]', { hasText: 'داریم' }).waitFor();
  await stock(a, 'پنیر', 'تمام شد').click();
  await toast(a).getByText('پنیر: تمام شد، به فهرست خرید رفت').waitFor();
  await open(a, 'خرید');
  await bContext.setOffline(false);
  await toast(b).getByText('این قلم دیگر در فهرست نبود').waitFor();
  await shopRow(b, 'پنیر').getByText('تمام شده').waitFor();
  await bar(b).waitFor({ state: 'detached', timeout: 6000 });
  assert.equal(await recentRow(b, 'پنیر').count(), 0);
  await shopRow(a, 'پنیر').waitFor();
  assert.equal((await history(a)).filter((line) => line.includes('پنیر') && line.includes('را خرید')).length, 0);

  // 9: the server goes for ten seconds; afterwards the changes arrive again by themselves.
  const loadsBeforeStop = bLoads;
  await program.stop();
  await bar(b).getByText(NO_SERVER).waitFor({ timeout: 10_000 });
  await bar(b).getByRole('button', { name: 'تلاش دوباره' }).waitFor();
  await sleep(10_000);
  await program.start();
  await bar(b).waitFor({ state: 'detached', timeout: 15_000 });
  await a.locator('.net').waitFor({ state: 'detached', timeout: 15_000 });
  await add(a, 'ماست');
  await shopRow(b, 'ماست').waitFor({ timeout: 5000 });
  assert.equal(bLoads, loadsBeforeStop, 'without loading the page again');

  // 10: the guide, the manifest and the service worker.
  await open(b, 'بیشتر', 'راهنمای نصب');
  await b.getByRole('heading', { level: 2, name: 'اندروید (Chrome)' }).waitFor();
  await b.getByRole('heading', { level: 2, name: 'آیفون (Safari)' }).waitFor();
  assert.equal(await b.locator('.install ol').count(), 2);
  await noSidewaysScroll(b, 'the install guide');
  const manifest = await b.evaluate(async () => {
    const href = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')!.href;
    const response = await fetch(href);
    return { url: response.url, type: response.headers.get('content-type'), body: await response.json() };
  });
  assert.equal(manifest.url, `${program.url}/manifest.webmanifest`);
  assert.equal(manifest.body.name, 'آشپزباشی');
  assert.equal(manifest.body.short_name, 'آشپزباشی');
  assert.equal(manifest.body.display, 'standalone');
  assert.deepEqual([manifest.body.lang, manifest.body.dir, manifest.body.start_url, manifest.body.scope], ['fa', 'rtl', '/', '/']);
  for (const icon of [...manifest.body.icons, { src: '/icons/apple-touch-icon.png', sizes: '180x180' }]) {
    const size = await b.evaluate(async (src) => {
      const image = await createImageBitmap(await (await fetch(src)).blob());
      return `${image.width}x${image.height}`;
    }, icon.src);
    assert.equal(size, icon.sizes, icon.src);
  }
  const worker = await b.evaluate(async () => (await navigator.serviceWorker.ready).active?.scriptURL);
  assert.equal(worker, `${program.url}/sw.js`);
  const kept = await b.evaluate(async () => {
    const paths: string[] = [];
    for (const name of await caches.keys()) {
      for (const request of await (await caches.open(name)).keys()) paths.push(new URL(request.url).pathname);
    }
    return { names: await caches.keys(), paths };
  });
  assert.equal(kept.names.length, 1);
  assert.ok(kept.paths.includes('/index.html') && kept.paths.some((path) => path.startsWith('/assets/')));
  assert.equal(kept.paths.filter((path) => path.startsWith('/api')).length, 0, 'nothing of /api is kept');

  // 11: after signing out nothing of the home stays.
  await open(b, 'بیشتر');
  await b.getByRole('button', { name: 'خروج از آشپزباشی در این دستگاه' }).click();
  await b.getByRole('dialog').getByRole('button', { name: 'خارج می‌شوم' }).click();
  await b.getByText('از این دستگاه خارج شدید.').waitFor();
  await sleep(500);
  assert.deepEqual(await storageKeys(b), []);

  assert.deepEqual(problems, []);
});

test('step 4: a refused action, a removed member, and the guide in the installed app', { timeout: 120_000 }, async (t) => {
  const program = await startProgram(t);
  const browser = await launchBrowser(t);
  const problems: string[] = [];
  const { page: a, context } = await freshBrowser(browser, problems, 1440);

  await a.goto(program.link);
  await a.getByLabel('نام خانه').fill('خانه‌ی ما');
  await a.getByLabel('نام شما').fill('مریم');
  await a.getByRole('button', { name: 'ساختن خانه' }).click();
  await add(a, 'شیر');
  await buy(a, 'شیر').waitFor();
  await a.evaluate(() => navigator.serviceWorker.ready);

  // The server refuses what waited: it leaves the list, and the message stays until it is closed.
  await context.setOffline(true);
  await add(a, 'نان سنگک');
  await shopRow(a, 'نان سنگک').getByText(PENDING).waitFor();
  await a.route('**/api/ops', (route) =>
    route.fulfill({ status: 400, json: { error: 'invalid_request', message: 'x' } }),
  );
  await context.setOffline(false);
  const refused = a.locator('.rejected');
  await refused.getByText('افزودن «نان سنگک» فرستاده نشد').waitFor();
  await refused.getByText('این قلم را سرور نپذیرفت. دوباره اضافه‌اش کنید.').waitFor();
  await shopRow(a, 'نان سنگک').waitFor({ state: 'detached' });
  await a.unroute('**/api/ops');
  await a.reload();
  await refused.getByText('افزودن «نان سنگک» فرستاده نشد').waitFor();
  await open(a, 'خانه');
  await refused.getByRole('button', { name: 'بستن' }).click();
  await refused.waitFor({ state: 'detached' });
  assert.equal(await a.evaluate(() => document.activeElement?.tagName), 'H1');
  await open(a, 'خرید');

  // Further down a phone's page, no row moves when the bar comes and when it goes.
  await a.setViewportSize({ width: 390, height: 500 });
  for (const name of ['نان', 'برنج', 'تخم‌مرغ', 'پنیر', 'ماست', 'سیب', 'چای', 'قند']) await add(a, name);
  // All of them must have arrived: the list is in its final order only then.
  await a.waitForFunction(() => JSON.parse(localStorage.getItem('sabad.queue.v1') ?? '{"queue":[]}').queue.length === 0);
  await a.waitForLoadState('networkidle').catch(() => {});
  await sleep(500);
  await a.evaluate(() => window.scrollTo(0, 300));
  const top = async () => Math.round((await shopRow(a, 'برنج').boundingBox())!.y);
  const before = await top();
  await context.setOffline(true);
  await bar(a).waitFor();
  assert.ok(Math.abs((await top()) - before) <= 1, 'the row moved when the bar came');
  // A second line, with the number of what waits, makes the bar taller.
  // Bought as by a finger (detail 1), and without Playwright scrolling to the button first.
  await buy(a, 'نان').dispatchEvent('click', { detail: 1 });
  await bar(a).getByText('۱ کار در انتظار ارسال').waitFor();
  await sleep(300);
  assert.ok(Math.abs((await top()) - before) <= 1, 'the row moved when the bar grew');
  await context.setOffline(false);
  await bar(a).waitFor({ state: 'detached' });
  assert.ok(Math.abs((await top()) - before) <= 1, 'the row moved when the bar went');
  await a.setViewportSize({ width: 1440, height: 844 });

  // A question that is open when the network goes keeps open, and cannot be confirmed.
  await open(a, 'بیشتر');
  await a.getByRole('button', { name: 'خروج از آشپزباشی در این دستگاه' }).click();
  await context.setOffline(true);
  const dialog = a.getByRole('dialog');
  await dialog.getByText(NEEDS_NET).waitFor();
  assert.equal(await dialog.getByRole('button', { name: 'خارج می‌شوم' }).getAttribute('aria-disabled'), 'true');
  await dialog.getByRole('button', { name: 'می‌مانم' }).click();
  await context.setOffline(false);

  // Installed: the guide says so, and still helps the others of the home.
  await a.addInitScript(() => {
    const real = window.matchMedia.bind(window);
    window.matchMedia = (query) =>
      query === '(display-mode: standalone)' ? ({ ...real(query), matches: true } as MediaQueryList) : real(query);
  });
  await a.goto(`${program.url}/#/more/install`);
  await a.reload();
  await a.getByText('آشپزباشی روی این دستگاه نصب است').waitFor();
  await a.getByText('نصب روی گوشی‌های دیگر').waitFor();
  await a.getByText('نصب از روی گوشی انجام می‌شود. این صفحه را در گوشی باز کنید.').waitFor();

  // The access ends while something still waits: it is named once, and nothing is kept.
  await open(a, 'خرید');
  await context.setOffline(true);
  await add(a, 'کره');
  await shopRow(a, 'کره').getByText(PENDING).waitFor();
  await context.clearCookies();
  await context.setOffline(false);
  await a.getByText('۱ کار فرستاده نشد').waitFor();
  await a.getByText('این دستگاه دیگر عضو خانه نیست.').waitFor();
  await a.getByText('افزودن «کره»').waitFor();
  assert.deepEqual(await storageKeys(a), ['sabad.signedIn']);

  assert.deepEqual(problems, []);
});

test('step 4: the button of the browser installs from the guide', { timeout: 120_000 }, async (t) => {
  const program = await startProgram(t);
  const browser = await launchBrowser(t);
  const problems: string[] = [];
  const { page: a } = await freshBrowser(browser, problems);
  await a.goto(program.link);
  await a.getByLabel('نام خانه').fill('خانه‌ی ما');
  await a.getByLabel('نام شما').fill('مریم');
  await a.getByRole('button', { name: 'ساختن خانه' }).click();
  await open(a, 'بیشتر', 'راهنمای نصب');
  const button = a.getByRole('button', { name: 'نصب آشپزباشی' });
  assert.equal(await button.count(), 0, 'no button, not even an inactive one, without an offer');

  // A headless browser makes no offer of its own, so one is made like its.
  await a.evaluate(() => {
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt: async () => {},
      userChoice: Promise.resolve({ outcome: 'accepted' }),
    });
    window.dispatchEvent(event);
  });
  await a.getByText('یا خودتان این گام‌ها را بروید:').waitFor();
  await button.click();
  await a.getByText('آشپزباشی نصب شد. از صفحه‌ی اصلی گوشی بازش کنید.').waitFor();
  assert.deepEqual(problems, []);
});
