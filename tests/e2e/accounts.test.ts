// Several homes on one server, the app from the store, and the panel of the owner, as people meet them in a browser.
// The app is its real pages, served from https://localhost as Capacitor does, with a stand-in for its plugin and for
// Cafe Bazaar. Needs `npm run build`.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import type { Browser, Page } from 'playwright-core';
import type { Ai } from '../../server/ai/ai.ts';
import { PACKAGE, SECRET, startBazaar } from '../helpers/bazaar.ts';
import { launchBrowser } from '../helpers/browser.ts';
import { joinAs, logIn, openPage, OUR_HOME, signUp } from '../helpers/pages.ts';
import { freePort, ROOT } from '../helpers/program.ts';
import { DAY, startTestServer, tempDir } from '../helpers/server.ts';

const now = { now: () => Date.now() };
const heading = (page: Page, name: string | RegExp) => page.getByRole('heading', { level: 1, name });
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name });

async function newPage(browser: Browser, width = 390) {
  const context = await browser.newContext({ viewport: { width, height: 844 }, locale: 'fa-IR', serviceWorkers: 'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  return page;
}

async function add(page: Page, name: string) {
  await openPage(page, 'خرید');
  await page.getByRole('combobox').fill(name);
  await page.getByRole('combobox').press('Enter');
  await button(page, `خریدم، ${name}`).waitFor();
}

async function inviteLink(page: Page): Promise<string> {
  await openPage(page, OUR_HOME, 'اعضا و دعوت');
  await button(page, 'ساختن پیوند دعوت').click();
  return (await page.locator('.invite-card .link').textContent())!;
}

test('somebody with an account joins a second home, goes back and forth, and leaves for good', { timeout: 120_000 }, async (t) => {
  const server = await startTestServer(t, { clock: now });
  const browser = await launchBrowser(t);
  const maryam = await newPage(browser);
  await maryam.goto(server.url);
  await signUp(maryam, 'مریم', 'خانه‌ی مریم');
  await add(maryam, 'شیر');
  const code = new URL(await inviteLink(maryam)).hash;

  const ali = await newPage(browser);
  await ali.goto(server.url);
  const phone = await signUp(ali, 'مریم', 'خانه‌ی دوم');
  await add(ali, 'نان');
  // The link leads out of the running app; the own home is not lost by it.
  await ali.goto(`${server.url}/${code}`);
  await heading(ali, 'دعوت به «خانه‌ی مریم»').waitFor();
  await button(ali, 'پیوستن به این خانه').click();
  await ali.getByText('این نام در خانه هست').waitFor();
  await ali.getByLabel('نام شما در این خانه').fill('علی');
  await button(ali, 'پیوستن به این خانه').click();
  await ali.getByText('به خانه پیوستید.').waitFor();
  await openPage(ali, 'خرید');
  await button(ali, 'خریدم، شیر').waitFor();
  assert.equal(await button(ali, 'خریدم، نان').count(), 0);

  await openPage(ali, OUR_HOME);
  await ali.getByRole('link', { name: 'حساب من و خانه‌ها' }).click();
  await ali.getByText(phone).waitFor();
  await button(ali, 'رفتن به خانه‌ی دوم').click();
  await ali.getByText('حالا در این خانه هستید.').waitFor();
  await openPage(ali, 'خرید');
  await button(ali, 'خریدم، نان').waitFor();
  assert.equal(await button(ali, 'خریدم، شیر').count(), 0);

  // The account goes, with the home that is only theirs; the other one stays.
  await ali.goto(`${server.url}/#/more/account`);
  await button(ali, 'حذف حساب من').click();
  const dialog = ali.getByRole('dialog', { name: 'حذف حساب' });
  await dialog.getByLabel('رمزتان را بنویسید').fill('wrong password');
  await dialog.getByRole('button', { name: 'حسابم را حذف کن' }).click();
  await dialog.getByText('رمز درست نیست.').waitFor();
  await dialog.getByLabel('رمزتان را بنویسید').fill('ghormeh-sabzi');
  await dialog.getByRole('button', { name: 'تلاش دوباره' }).click();
  await ali.getByText('حساب شما حذف شد.').waitFor();
  await heading(ali, 'ساخت حساب').waitFor();
  await button(ali, 'حساب دارم؛ ورود').click();
  await logIn(ali, phone);
  await ali.getByText('شماره یا رمز درست نیست.').waitFor();
  await openPage(maryam, OUR_HOME, 'تاریخچه');
  await maryam.getByText('علی از خانه رفت.').waitFor();
});

const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png' };

/** Our app as it runs on a phone, with what Bazaar would do when somebody buys. */
async function openApp(t: TestContext, browser: Browser, apiUrl: string) {
  const dir = join(tempDir(t), 'app');
  execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', dir, '--logLevel', 'error'], {
    cwd: ROOT,
    env: { PATH: process.env.PATH, VITE_API_URL: apiUrl },
  });
  const page = await newPage(browser);
  const context = page.context();
  // Chromium asks before a page may reach this computer itself; the real server is somewhere else.
  await context.grantPermissions(['local-network-access'], { origin: 'https://localhost' });
  await context.route('https://localhost/**', (route) => {
    const { pathname } = new URL(route.request().url());
    const file = pathname === '/' ? '/index.html' : pathname;
    return route.fulfill({ body: readFileSync(join(dir, file)), contentType: TYPES[extname(file)] ?? 'application/octet-stream' });
  });
  // What the bridge of Capacitor puts there for BazaarPlugin.kt.
  await context.addInitScript(() => {
    const methods = ['prices', 'subscribe', 'owned'].map((name) => ({ name, rtype: 'promise' }));
    const answers: Record<string, (options: any) => unknown> = {
      prices: ({ productIds }) => ({ prices: productIds.map((productId: string) => ({ productId, price: '۴۹٬۰۰۰ تومان' })) }),
      subscribe: ({ productId }) => {
        if (localStorage.getItem('test.cancel')) throw Object.assign(new Error('cancelled'), { code: 'cancelled' });
        return { productId, purchaseToken: `bought-${productId}` };
      },
      owned: () => ({ purchases: [{ productId: 'x', purchaseToken: 'bought-ashpazbashi.pro.monthly' }] }),
    };
    Object.assign(window, {
      androidBridge: {},
      Capacitor: {
        PluginHeaders: [{ name: 'Bazaar', methods }],
        nativePromise: async (_plugin: string, method: string, options: unknown) => answers[method]!(options),
      },
    });
  });
  await page.goto('https://localhost/');
  return page;
}

test('the app from the store: an account, live changes, and a plan from Cafe Bazaar', { timeout: 150_000 }, async (t) => {
  const bazaar = await startBazaar();
  t.after(() => bazaar.close());
  const ai = { readWish: async () => ({ dishes: [], day: null, time: null, unknown: ['سوشی'], note: '' }) } as unknown as Ai;
  const port = await freePort();
  // The two addresses that the server will have later, here on this computer.
  const site = `http://ashpazbashi.localhost:${port}`;
  const api = `http://api.ashpazbashi.localhost:${port}`;
  const server = await startTestServer(t, { clock: now, port, publicUrl: site, apiUrl: api, bazaarUrl: bazaar.url, ai, aiCap: 1 });
  server.central.write('bazaar', { packageName: PACKAGE, apiSecret: SECRET });
  const browser = await launchBrowser(t);
  const app = await openApp(t, browser, api);
  const problems: string[] = [];
  app.on('pageerror', (error) => problems.push(error.message));

  await heading(app, 'ساخت حساب').waitFor();
  const phone = await signUp(app);
  await heading(app, 'امروز').waitFor();
  assert.deepEqual(await app.context().cookies(), [], 'no cookie, a token');
  await add(app, 'شیر');
  // The invite is a link of the site, not of the phone.
  const link = await inviteLink(app);
  assert.ok(link.startsWith(`${site}/#/join/`), link);

  // Somebody joins in a browser, and what they do shows in the app at once.
  const ali = await newPage(browser);
  await ali.goto(link);
  await joinAs(ali, 'علی');
  await heading(ali, 'امروز').waitFor();
  await app.goto('about:blank');
  await app.goto('https://localhost/#/shop');
  await heading(app, 'فهرست خرید').waitFor();
  await add(ali, 'نان');
  await button(app, 'خریدم، نان').waitFor({ timeout: 5000 });

  // The clock and the battery of the phone lie over the page; no title may be under them.
  const cdp = await app.context().newCDPSession(app);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 44 } });
  for (const hash of ['#/', '#/shop', '#/more/plan', '#/cook/recipe/kateh', '#/cook/recipe/kateh/start']) {
    await app.evaluate((next) => (location.hash = next), hash);
    await app.waitForTimeout(400);
    for (const scrolled of [0, 300]) {
      await app.evaluate((y) => window.scrollTo(0, y), scrolled);
      const top = await app.evaluate(() => {
        const heads = document.querySelectorAll('.topbar, .today-bar, .stove-head, .recipe-nav');
        return Math.min(...[...heads].flatMap((head) => [...head.querySelectorAll('h1, a, button, svg')]).map((part) => part.getBoundingClientRect()).filter((box) => box.height > 1 && box.bottom > 0).map((box) => box.top));
      });
      assert.ok(top >= 44 || top === Infinity || (hash === '#/cook/recipe/kateh' && scrolled > 0), `${hash} at ${scrolled}: ${top}`);
    }
  }
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: {} });
  await app.evaluate(() => (location.hash = '#/shop'));
  await heading(app, 'فهرست خرید').waitFor();

  // A start later the token is still there.
  await app.reload();
  await heading(app, 'فهرست خرید').waitFor();
  await openPage(app, OUR_HOME);
  assert.equal(await app.getByRole('link', { name: 'راهنمای نصب' }).count(), 0, 'nothing to install');

  // One request a day is soon used up.
  await app.goto('https://localhost/#/cook/new');
  const wish = app.getByRole('textbox').first();
  await wish.fill('جمعه سوشی');
  await button(app, 'بچینیم!').click();
  await app.getByText('در رسپی‌ها پیدا نشد: سوشی.').waitFor();
  await app.getByRole('link', { name: 'سهم بیشتر' }).click();
  await heading(app, 'پلن و اشتراک').waitFor();
  await app.getByText('امروز ۱ از ۱ درخواست باشی مصرف شده است.').waitFor();
  const pro = app.locator('.offer[data-plan=pro]');
  await pro.getByText('۴۹٬۰۰۰ تومان').waitFor();

  // Changing one's mind says nothing; a purchase that Bazaar does not know gives nothing.
  await app.evaluate(() => localStorage.setItem('test.cancel', '1'));
  await pro.getByRole('button', { name: 'خرید از بازار' }).click();
  await app.evaluate(() => localStorage.removeItem('test.cancel'));
  await pro.getByRole('button', { name: 'خرید از بازار' }).click();
  await app.getByText('بازار اشتراک فعالی برای این خرید نشان نمی‌دهد.').waitFor();
  assert.equal(server.central.findHome(1)!.plan, 'free');
  // Bazaar is out of reach right after the payment: the way to get it back is there.
  bazaar.purchases.set('bought-ashpazbashi.pro.monthly', { sku: 'ashpazbashi.pro.monthly', validUntil: Date.now() + 30 * DAY, autoRenewing: true, id: 'sub-1' });
  bazaar.goDown(true);
  await pro.getByRole('button', { name: 'خرید از بازار' }).click();
  await app.getByText(/خریدتان گم نمی‌شود/).waitFor();
  bazaar.goDown(false);
  await button(app, 'بازیابی خرید').click();
  await app.getByText('پلن «آشپزباشی» برای خانه روشن شد. نوش جان!').waitFor();
  await app.getByText('پلن خانه: آشپزباشی').waitFor();
  assert.equal(await button(app, 'خرید از بازار').count(), 0);

  // It is the plan of the home, so the browser has it too, but cannot buy there.
  await ali.goto(`${site}/#/more/plan`);
  await ali.getByText('پلن خانه: آشپزباشی').waitFor();
  await ali.getByText('خرید اشتراک از داخل اپ اندروید').waitFor();
  assert.equal(await button(ali, 'خرید از بازار').count(), 0);

  // Out, and the token is worth nothing any more.
  const token = await app.evaluate(() => localStorage.getItem('sabad.token'));
  assert.match(token!, /^1\./);
  await openPage(app, OUR_HOME);
  await button(app, 'خروج از آشپزباشی در این دستگاه').click();
  await button(app, 'خارج می‌شوم').click();
  await heading(app, 'ورود به آشپزباشی').waitFor();
  assert.equal(await app.evaluate(() => localStorage.getItem('sabad.token')), null);
  assert.equal((await fetch(`${server.url}/api/state`, { headers: { authorization: `Bearer ${token}` } })).status, 401);
  // An invite is typed there, because no link leads into the app.
  await button(app, 'کد دعوت دارم').click();
  await app.getByRole('textbox', { name: 'کد دعوت' }).fill(link);
  await button(app, 'ادامه').click();
  await heading(app, 'این دعوت قبلاً استفاده شده است.').waitFor();
  await app.goto('https://localhost/#/');
  await logIn(app, phone);
  await heading(app, 'امروز').waitFor();
  assert.deepEqual(problems, []);
});

test('the panel: a password with the first link, the numbers, a plan as a gift, and the key of the AI', { timeout: 120_000 }, async (t) => {
  const server = await startTestServer(t, { clock: now });
  const browser = await launchBrowser(t);
  const member = await newPage(browser);
  await member.goto(server.url);
  const phone = await signUp(member);
  await add(member, 'شیر');

  const panel = await newPage(browser, 1280);
  const problems: string[] = [];
  panel.on('pageerror', (error) => problems.push(error.message));
  panel.on('console', (message) => /Content Security Policy/.test(message.text()) && problems.push(message.text()));
  await panel.goto(`${server.url}/panel/`);
  await heading(panel, 'پنل هنوز رمز ندارد').waitFor();
  // Only the hash differs, which would not load the page again.
  await panel.goto('about:blank');
  await panel.goto(`${server.url}/panel/#${server.panelLink!.split('#')[1]}`);
  await panel.getByLabel('رمز تازه').fill('the password of the owner');
  assert.ok(!panel.url().includes('#'), 'the code does not stay in the address');
  await button(panel, 'ثبت و ورود').click();

  await panel.locator('.tile', { hasText: 'دستگاه فعال امروز' }).getByText('۱', { exact: true }).waitFor();
  await panel.locator('.tile', { hasText: 'حساب‌ها' }).getByText('۱', { exact: true }).waitFor();
  assert.equal(await panel.locator('.chart').count(), 5);
  await button(panel, '۷ روز').click();
  await panel.getByRole('figure', { name: 'حساب تازه' }).getByText('جدول').click();
  assert.equal(await panel.getByRole('figure', { name: 'حساب تازه' }).locator('tbody tr').count(), 7);

  await button(panel, 'خانه‌ها').click();
  await panel.getByLabel('نام خانه یا شماره‌ی عضو').fill(phone);
  const row = panel.getByRole('row', { name: /خانه‌ی ما/ });
  await row.getByLabel('پلن هدیه').selectOption('pro:30');
  await row.getByRole('button', { name: 'ثبت' }).click();
  await panel.getByText('پلن عوض شد.').waitFor();
  await member.goto(`${server.url}/#/more/plan`);
  await member.getByText('پلن خانه: آشپزباشی').waitFor();

  await button(panel, 'تنظیمات').click();
  const form = panel.getByRole('form', { name: 'هوش مصنوعی' });
  await form.getByLabel('کلید AvalAI').fill('aa-test-key-4321');
  await form.getByLabel('مدل', { exact: true }).fill('gpt-6-luna');
  await form.getByRole('button', { name: 'ذخیره', exact: true }).click();
  await form.getByText('یکی ثبت است که به 4321 ختم می‌شود').waitFor();
  assert.equal(await form.getByLabel('کلید AvalAI').inputValue(), '');
  assert.equal(server.central.read('ai')!.apiKey, 'aa-test-key-4321');

  await button(panel, 'خروج').click();
  await heading(panel, 'ورود به پنل').waitFor();
  await panel.reload();
  await heading(panel, 'ورود به پنل').waitFor();
  await panel.getByLabel('رمز پنل').fill('the password of the owner');
  await button(panel, 'ورود').click();
  await panel.getByRole('heading', { name: 'گزارش' }).waitFor();
  assert.deepEqual(problems, []);
});
