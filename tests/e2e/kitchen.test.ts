// The pantry, the recipes, the plans and the access keys, as a member meets them in the browser.
// The AI is a stand-in here; the real one is only ever asked by hand. Needs `npm run build`.
import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import type { Browser, BrowserContextOptions, Page } from 'playwright-core';
import { localDay } from '../../core/quiet.ts';
import { addDays } from '../../core/time.ts';
import type { Ai } from '../../server/ai/ai.ts';
import { launchBrowser } from '../helpers/browser.ts';
import { type Kitchen, startKitchen, TEHRAN } from '../helpers/kitchen.ts';
import { openPage, tabLink } from '../helpers/pages.ts';

const now = Date.now();
const today = localDay(now, TEHRAN);
/** One white pixel. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==',
  'base64',
);

const seen = { amount: null, unit: null, place: null, expiresOn: null, unsure: false };
const ai: Ai = {
  host: 'ai.example.com',
  check: async () => {},
  readPantry: async ({ images }) => {
    assert.equal(images[0]!.type, 'image/jpeg', 'the photo was made small on the device');
    return [
      { ...seen, name: 'شیر', amount: 2, unit: 'l' },
      { ...seen, name: 'ران مرغ', amount: 1.2, unit: 'kg', place: 'freezer', unsure: true },
      { ...seen, name: 'اسکاچ' },
    ];
  },
  readWish: async () => ({
    dishes: [
      { recipeId: 'ghormeh-sabzi', servings: 6 },
      { recipeId: 'chelo', servings: 6 },
    ],
    day: addDays(today, 2),
    time: '20:00',
    unknown: ['سوشی'],
    note: '',
  }),
  writeRecipe: async () => ({
    name: 'سوپ خانگی',
    about: 'سوپ ساده',
    cuisine: 'iranian',
    style: 'modern',
    course: 'soup',
    tastes: ['mild'],
    protein: 'none',
    level: 'easy',
    serves: 4,
    keeps: { fridge: 3, freezer: 60 },
    waits: 30,
    needs: [{ name: 'هویج', amount: 3, unit: 'piece', optional: false }],
    steps: [
      { id: 'boil', kind: 'heat', minutes: 30, text: 'هویج را بپزید.', after: ['cut'], part: '', uses: [], oven: false },
      { id: 'cut', kind: 'hands', minutes: 10, text: 'هویج را خرد کنید.', after: [], part: '', uses: ['هویج'], oven: false },
    ],
  }),
};

async function signedIn(t: TestContext, browser: Browser, kitchen: Kitchen, options: BrowserContextOptions = {}): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'fa-IR', ...options });
  const [name, value] = kitchen.maryam.split('=') as [string, string];
  await context.addCookies([{ name, value, url: kitchen.server.url }]);
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(String(error)));
  // The browser itself writes one for each request that is refused; what matters here is the CSP and React.
  page.on('console', (message) => message.type() === 'error' && !message.text().startsWith('Failed to load') && problems.push(message.text()));
  t.after(() => assert.deepEqual(problems, []));
  return page;
}

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name, exact: true });
const choice = (page: Page, name: string) => page.getByRole('combobox', { name, exact: true });
const toast = (page: Page, text: string) => page.locator('.toast').getByText(text);

test('photos fill the pantry, and the pantry shows what to use first', { timeout: 60_000 }, async (t) => {
  const kitchen = await startKitchen(t, { now, ai });
  await kitchen.op({ type: 'add', name: 'شیر' });
  await kitchen.putAway({ name: 'اسفناج', amount: 500, unit: 'g', expiresOn: addDays(today, 1) });
  const page = await signedIn(t, await launchBrowser(t), kitchen);
  await page.goto(kitchen.server.url);
  await page.getByRole('region', { name: /^زودتر مصرف کنید/ }).getByRole('link', { name: /^اسفناج/ }).waitFor();
  await openPage(page, 'آشپزخانه');

  await page.getByRole('link', { name: 'افزودن به موجودی' }).click();
  await heading(page, 'افزودن به موجودی').waitFor();
  await page.locator('input[type=file][multiple]').setInputFiles({ name: 'bag.png', mimeType: 'image/png', buffer: PNG });
  await page.getByRole('img', { name: 'عکس ۱' }).waitFor();
  await page.getByText(/به یک سرویس هوش مصنوعی فرستاده می‌شوند/).waitFor();
  await page.getByRole('button', { name: /تشخیص بده/ }).click();
  await page.getByText('خوب دیده نشد؛ نگاهی بیندازید').waitFor();
  await page.getByText('در فهرست خرید است و خریده حساب می‌شود').waitFor();
  assert.equal(await kitchen.item('ران مرغ'), undefined, 'nothing is stored before the member agrees');

  // One is wrong, one is not food, and one was not in the photo.
  await page.getByRole('button', { name: 'اصلاح ران مرغ' }).click();
  await page.getByLabel('مقدار').fill('۱٫۵');
  await page.getByRole('button', { name: 'برداشتن اسکاچ از این فهرست' }).click();
  await page.getByLabel('یا با نام اضافه کنید').fill('پنیر');
  await page.getByLabel('یا با نام اضافه کنید').press('Enter');
  await page.getByRole('button', { name: 'اصلاح پنیر' }).waitFor();

  // Leaving would lose it, so it asks first.
  await tabLink(page, 'خرید').click();
  await page.getByRole('dialog').getByRole('button', { name: 'می‌مانم' }).click();
  await page.getByRole('button', { name: 'ثبت ۳ قلم در خانه' }).click();
  await heading(page, 'آشپزخانه').waitFor();
  await toast(page, '۳ قلم در خانه ثبت شد و ۱ قلم خریده شد.').waitFor();

  const chicken = (await kitchen.item('ران مرغ'))!;
  assert.deepEqual([chicken.lots![0]!.place, chicken.lots![0]!.amount, chicken.lots![0]!.unit], ['freezer', 1.5, 'kg']);
  assert.equal((await kitchen.item('شیر'))!.wanted, false);
  assert.equal(await kitchen.item('اسکاچ'), undefined);

  // The filter of the freezer, and the page of the item.
  await page.getByRole('button', { name: 'فریزر' }).click();
  assert.deepEqual(await page.locator('.home-item h3 > bdi').allTextContents(), ['ران مرغ']);
  await page.locator('.home-item').getByRole('link', { name: /موجودی ران مرغ/ }).click();
  await heading(page, 'ران مرغ').waitFor();
  await page.getByRole('button', { name: 'اصلاح' }).click();
  await choice(page, 'جا').selectOption('fridge');
  await page.getByRole('button', { name: 'ثبت', exact: true }).click();
  await page.getByText(/^یخچال · ۱٫۵ کیلو · حدوداً تا ۲ روز دیگر$/).waitFor();
  await page.getByRole('button', { name: 'تمام شد' }).click();
  await toast(page, 'تمام شد و به فهرست خرید رفت.').waitFor();
  const finished = (await kitchen.item('ران مرغ'))!;
  assert.deepEqual([finished.stock, finished.wanted, finished.lots], ['out', true, undefined]);
});

test('from a sentence to a plan, its shopping, its steps and the empty pot', { timeout: 60_000 }, async (t) => {
  const kitchen = await startKitchen(t, { now, ai });
  await kitchen.putAway({ name: 'برنج', amount: 5, unit: 'kg' }, { name: 'گوشت خورشتی', amount: 1, unit: 'kg', place: 'fridge', expiresOn: addDays(today, 3) });
  const page = await signedIn(t, await launchBrowser(t), kitchen);
  await page.goto(kitchen.server.url);
  await openPage(page, 'غذاها');
  await page.getByRole('link', { name: 'برنامه‌ی تازه' }).click();
  await page.getByLabel('بنویس چه می‌خواهی:').fill('پس‌فردا ساعت ۸ شب برای ۶ نفر قورمه‌سبزی و سوشی');
  await page.getByRole('button', { name: 'بچینیم!' }).click();
  await page.getByText('در رسپی‌ها پیدا نشد: سوشی.').waitFor();
  await page.getByRole('heading', { name: 'خط زمانی پخت' }).waitFor();
  assert.equal(await choice(page, 'ساعت').inputValue(), '20:00');

  // A reload keeps the choices; one thing is taken from the shopping, and one that was only asked about goes on it.
  await page.reload();
  await page.getByText('قورمه‌سبزی', { exact: true }).first().waitFor();
  await page.getByRole('checkbox', { name: /^لیمو عمانی/ }).uncheck();
  await page.getByRole('checkbox', { name: /^نمک/ }).check();
  await page.getByRole('button', { name: /^ثبت برنامه و افزودن ۴ قلم/ }).click();
  await heading(page, 'قورمه‌سبزی، چلوی زعفرانی').waitFor();
  assert.match(page.url(), /#\/cook\/plan\/\d+$/);
  assert.equal(await kitchen.item('لیمو عمانی'), undefined);
  assert.equal((await kitchen.item('نمک'))!.wanted, true);

  // What a member decides later can still go on the list.
  await page.getByRole('button', { name: 'افزودن ۱ قلم به فهرست خرید' }).click();
  await page.getByRole('button', { name: 'افزودن ۱ قلم به فهرست خرید' }).waitFor({ state: 'detached' });
  assert.equal((await kitchen.item('لیمو عمانی'))!.wanted, true);

  await page.getByRole('checkbox', { name: /لوبیا قرمز را بشویید/ }).check();
  await page.getByText('انجام شد، مریم').waitFor();
  await page.getByText(/^۱ از \S+ انجام شد$/).waitFor();
  await openPage(page, 'خرید');
  await page.getByText(/^برای قورمه‌سبزی؛ تا /).first().waitFor();

  await openPage(page, 'غذاها');
  await page.getByRole('link', { name: /^قورمه‌سبزی، چلوی زعفرانی/ }).click();
  await page.getByRole('button', { name: 'پخته شد' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'بله، پخته شد' }).click();
  await toast(page, 'نوش جان! موجودی خانه به‌روز شد.').waitFor();
  // 750 of the 1000 grams went into the pot, for six people.
  assert.equal((await kitchen.item('گوشت خورشتی'))!.lots![0]!.amount, 0.25);
  assert.equal((await kitchen.item('سبزی قورمه'))?.wanted ?? false, false, 'the rest of the shopping leaves the list');
});

test('the recipe bank is searched and filtered, and a dish leads to a plan with its sides', { timeout: 60_000 }, async (t) => {
  const kitchen = await startKitchen(t, { now });
  const page = await signedIn(t, await launchBrowser(t), kitchen);
  await page.goto(`${kitchen.server.url}/#/cook`);
  const rows = page.locator('.recipe-row strong');
  await rows.first().waitFor();
  await page.getByRole('button', { name: 'فیلترها' }).click();
  await choice(page, 'آشپزی').selectOption('asian');
  await choice(page, 'ذائقه و طعم').selectOption('hot');
  await page.getByRole('button', { name: 'فیلترها (۲)' }).waitFor();
  const asian = await rows.count();
  assert.ok(asian > 1 && asian < 20, String(asian));
  await page.getByRole('button', { name: 'پاک کردن فیلترها' }).click();
  await page.getByLabel('جست‌وجو در رسپی‌ها').fill('قورمه');
  assert.equal(await rows.first().textContent(), 'قورمه‌سبزی');
  await rows.first().click();
  await heading(page, 'قورمه‌سبزی').waitFor();

  await page.getByRole('group', { name: 'برای چند نفر' }).getByRole('button', { name: 'یکی بیشتر' }).click();
  await page.getByText('۶۲۵ گرم').waitFor();
  await page.getByRole('button', { name: 'چلوی زعفرانی' }).click();
  await page.getByRole('link', { name: 'برای بعد بچین' }).click();
  await page.getByRole('group', { name: 'چلوی زعفرانی برای چند نفر' }).getByText('۵ نفر').waitFor();
  assert.equal(await page.getByLabel('بنویس چه می‌خواهی:').count(), 0, 'without a key there is no box for the AI');

  // The way back finds the list as it was left.
  await page.goBack();
  await heading(page, 'قورمه‌سبزی').waitFor();
  await page.getByRole('link', { name: 'بازگشت به غذاها' }).click();
  assert.equal(await page.getByLabel('جست‌وجو در رسپی‌ها').inputValue(), 'قورمه');
});

test('too late for a meal, the page says so and offers the first hour that works', { timeout: 60_000 }, async (t) => {
  const kitchen = await startKitchen(t, { now });
  const page = await signedIn(t, await launchBrowser(t), kitchen);
  await page.goto(`${kitchen.server.url}/#/cook/new?dishes=ghormeh-sabzi.4&day=${addDays(today, -1)}&time=20:00`);
  await page.getByText('این ساعت گذشته است؛ ساعت دیگری انتخاب کنید.').waitFor();
  // Eleven hours of soaking and cooking never fit into the next half hour.
  const soon = new Date(now + 30 * 60_000);
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: TEHRAN, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(soon);
  await page.goto(`${kitchen.server.url}/#/cook/new?dishes=ghormeh-sabzi.4&day=${localDay(soon.getTime(), TEHRAN)}&time=${time}`);
  await page.reload();
  await page.getByText('تا این ساعت همه چیز آماده نمی‌شود.').waitFor();
  await page.getByRole('button', { name: /^بگذار / }).click();
  await page.getByText('تا این ساعت همه چیز آماده نمی‌شود.').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: /^ثبت برنامه/ }).waitFor();
});

test('a recipe that the AI wrote is looked at, corrected, stored and deleted', { timeout: 60_000 }, async (t) => {
  const kitchen = await startKitchen(t, { now, ai });
  const page = await signedIn(t, await launchBrowser(t), kitchen);
  await page.goto(`${kitchen.server.url}/#/cook/write`);
  await page.getByRole('button', { name: 'ثبت رسپی' }).click();
  await page.getByText('نام غذا را بنویسید.').waitFor();
  await page.getByLabel('نام غذا، توضیح، یا متن یک رسپی').fill('یک سوپ ساده');
  await page.getByRole('button', { name: 'هوش مصنوعی بنویسد' }).click();
  await page.getByRole('heading', { name: 'رسپی را ببینید و درست کنید' }).waitFor();
  // The steps came in the wrong order; here each one stands after those it waits for.
  assert.equal(await page.getByRole('textbox', { name: 'مرحله‌ی ۱', exact: true }).inputValue(), 'هویج را خرد کنید.');
  await page.getByLabel('نام غذا', { exact: true }).fill('سوپ هویج مامان');
  await page.getByRole('button', { name: 'ثبت رسپی' }).click();
  await heading(page, 'سوپ هویج مامان').waitFor();
  await page.getByText('هویج را بپزید.').waitFor();
  await page.getByRole('button', { name: 'حذف این رسپی' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'حذف شود' }).click();
  await toast(page, 'رسپی حذف شد.').waitFor();
});

test('a key is shown once, works at once, and stops when it is deleted', { timeout: 60_000 }, async (t) => {
  const kitchen = await startKitchen(t, { now });
  const page = await signedIn(t, await launchBrowser(t), kitchen);
  await page.goto(`${kitchen.server.url}/#/more`);
  await page.getByRole('link', { name: 'دسترسی از بیرون (MCP)' }).click();
  await page.getByLabel('نام کلید تازه').fill('Claude گوشی');
  await page.getByRole('button', { name: 'ساختن کلید' }).click();
  const key = (await page.locator('.secret .link').textContent())!;
  assert.match(key, /^sabad_1\.[\w-]{20,}$/);
  const ask = () =>
    fetch(`${kitchen.server.url}/mcp`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } },
      }),
    });
  assert.equal((await ask()).status, 200);
  await page.reload();
  await page.getByRole('button', { name: 'حذف کلید Claude گوشی' }).waitFor();
  assert.equal(await page.getByText(key).count(), 0);
  await page.getByRole('button', { name: 'حذف کلید Claude گوشی' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'حذف شود' }).click();
  await page.getByText('هنوز کلیدی نساخته‌اید.').waitFor();
  assert.equal((await ask()).status, 401);
});

test('without a connection a plan stays readable, and says why a step cannot be ticked', { timeout: 60_000 }, async (t) => {
  const kitchen = await startKitchen(t, { now });
  const plan = await kitchen.plan({ dishes: [{ recipeId: 'chelo', servings: 4 }], day: addDays(today, 2), time: '13:00' });
  const page = await signedIn(t, await launchBrowser(t), kitchen);
  await page.goto(`${kitchen.server.url}/#/cook/plan/${plan.id}`);
  const first = page.getByRole('checkbox').first();
  await first.waitFor();
  await page.context().setOffline(true);
  // It is marked as disabled, but can still be reached and says why.
  await first.focus();
  await page.keyboard.press('Space');
  await toast(page, 'این کار اینترنت می‌خواهد').waitFor();
  assert.equal(await first.isChecked(), false);
  await page.context().setOffline(false);
  await page.locator('input[type=checkbox]:not([aria-disabled])').first().waitFor();
  await first.click();
  await page.getByText('انجام شد، مریم').waitFor();
});

test('the new pages fit small and wide screens and large text, with targets for a finger', { timeout: 100_000 }, async (t) => {
  const kitchen = await startKitchen(t, { now, ai });
  await kitchen.putAway(
    { name: 'برنج', amount: 5, unit: 'kg' },
    { name: 'گوشت خورشتی', amount: 1, unit: 'kg', place: 'freezer' },
    { name: 'گوشت خورشتی', amount: 300, unit: 'g', place: 'fridge', expiresOn: addDays(today, 1) },
  );
  const plan = await kitchen.plan({ dishes: [{ recipeId: 'ghormeh-sabzi', servings: 6 }], day: addDays(today, 2), time: '20:00' });
  await kitchen.post('/api/me/keys', { name: 'کلید' });
  const { id } = (await kitchen.item('برنج'))!;
  const paths: [path: string, ready: string][] = [
    ['#/home', '.lots'],
    ['#/home/add', '.photo-buttons'],
    [`#/home/item/${id}`, '.lot-actions'],
    ['#/cook', '.recipe-row'],
    ['#/cook/recipe/ghormeh-sabzi', '.recipe-steps'],
    ['#/cook/new?dishes=ghormeh-sabzi.6,chelo.6', '.timeline'],
    [`#/cook/plan/${plan.id}`, '.timeline'],
    ['#/cook/write', '.save-bar'],
    ['#/more/keys', '.member'],
  ];
  const browser = await launchBrowser(t);
  const looks = [{ width: 320, zoom: 1 }, { width: 390, zoom: 2 }, { width: 1280, zoom: 1 }];
  await Promise.all(
    looks.map(async ({ width, zoom }) => {
      const page = await signedIn(t, browser, kitchen, { viewport: { width, height: 800 } });
      for (const [path, ready] of paths) {
        await page.goto(`${kitchen.server.url}/${path}`);
        await page.locator(ready).first().waitFor();
        await page.evaluate((size) => (document.documentElement.style.fontSize = size), `${zoom * 100}%`);
        const { extra, small } = await page.evaluate(() => {
          const targets = [...document.querySelectorAll<HTMLElement>('main :is(a, button, select, summary, label.button)')];
          const low = targets.filter((element) => {
            const { width, height } = element.getBoundingClientRect();
            return width > 0 && height < 43.5;
          });
          const { scrollWidth, clientWidth } = document.documentElement;
          return { extra: scrollWidth - clientWidth, small: low.map((element) => element.textContent) };
        });
        assert.ok(extra <= 0, `${path} is ${extra}px too wide at ${width}px, text at ${zoom * 100}%`);
        assert.deepEqual(small, [], `${path} at ${width}px`);
      }
    }),
  );
});
