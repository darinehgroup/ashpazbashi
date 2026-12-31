// The AI, with a key of one's own: connecting it, what it does, and that nothing it says is stored unseen.
// The service is a stand-in here; the real one is only ever asked by hand.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import { addDays } from '../../core/time.ts';
import { startKitchen } from '../helpers/kitchen.ts';
import { openPage, SETTINGS, startApp, stored, tabLink } from '../helpers/pages.ts';
import { startAi } from '../helpers/site.ts';

const now = Date.now();
const today = startKitchen({ now }).today();
/** One white pixel. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==',
  'base64',
);
const LUNA = 'gpt-6-luna';

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name, exact: true });
const choice = (page: Page, name: string) => page.getByRole('combobox', { name, exact: true });
const toast = (page: Page, text: string) => page.locator('.toast').getByText(text);
const key = (page: Page) => page.getByLabel('کلید AvalAI');
const account = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('ashpazbashi.ai') ?? 'null'));

test('a key is connected with the suggested model, or another one, and taken away again', { timeout: 60_000 }, async (t) => {
  const ai = await startAi(t, ({ key, model }) => {
    if (key !== 'sk-good') return { status: 401, body: { error: { code: 'invalid_api_key', message: `Incorrect API key provided: ${key}` } } };
    return model === 'no-such-model' ? { status: 404, body: { error: { message: 'The model does not exist' } } } : { body: { ok: true } };
  });
  const { page } = await startApp(t, { ai: ai.url });
  await openPage(page, SETTINGS);
  await page.getByText('وصل نیست؛ بقیه‌ی برنامه بدون آن کار می‌کند').waitFor();
  await openPage(page, SETTINGS, 'هوش مصنوعی');
  const connect = page.getByRole('button', { name: 'وصل کن' });
  await connect.click();
  await page.getByText('کلید را وارد کنید.').waitFor();
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-invalid') === 'true');
  assert.equal(await page.getByRole('radio', { name: /^پیشنهادی: luna/ }).isChecked(), true);

  // The address is for whoever has another service; here it leads to the stand-in.
  await page.getByText('بیشتر', { exact: true }).click();
  const address = page.getByLabel('نشانی سرویس');
  assert.equal(await address.inputValue(), 'https://api.avalai.ir/v1');
  await address.fill('http://example.com/v1');
  await key(page).fill('sk-bad');
  await connect.click();
  await page.getByText('باید با https شروع شود').waitFor();
  assert.equal(await account(page), null);
  await address.fill(`${ai.url}/`);
  await connect.click();
  // It says what the service said, but not the key.
  await page.getByText('کلید ذخیره شد، ولی امتحانش جواب نداد.').waitFor();
  await page.getByText(/Incorrect API key provided: …/).waitFor();

  await key(page).fill(' sk-good\n');
  assert.equal(await key(page).getAttribute('type'), 'password');
  await page.getByRole('button', { name: 'نشان بده' }).click();
  assert.equal(await key(page).getAttribute('type'), 'text');
  const again = page.getByRole('button', { name: 'ذخیره و امتحان دوباره' });
  await again.click();
  await page.getByText('وصل شد و جواب داد.').waitFor();
  assert.deepEqual([ai.asked.at(-1)!.key, ai.asked.at(-1)!.model], ['sk-good', LUNA]);
  assert.deepEqual(await account(page), { baseUrl: ai.url, apiKey: 'sk-good', model: LUNA, visionModel: '' });

  await page.getByRole('radio', { name: /^مدل دیگر/ }).check();
  await again.click();
  await page.getByText('نام مدل را همان‌طور که سرویس نوشته وارد کنید.').waitFor();
  await page.getByLabel('نام مدل').fill('no-such-model');
  await again.click();
  await page.getByText(/The model does not exist/).waitFor();
  await page.getByLabel('نام مدل').fill('gpt-6-sol');
  await again.click();
  await page.getByText('وصل شد و جواب داد.').waitFor();
  assert.equal(ai.asked.at(-1)!.model, 'gpt-6-sol');
  await page.reload();
  assert.equal(await page.getByLabel('نام مدل').inputValue(), 'gpt-6-sol');
  await page.getByRole('link', { name: /تنظیمات/ }).click();
  await page.getByText('وصل است · gpt-6-sol').waitFor();

  await openPage(page, SETTINGS, 'هوش مصنوعی');
  await page.getByRole('button', { name: 'قطع کردن و پاک کردن کلید' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'پاک شود' }).click();
  await toast(page, 'هوش مصنوعی قطع شد و کلید پاک شد.').waitFor();
  assert.equal(await account(page), null);
  assert.equal(await key(page).inputValue(), '');
});

test('without a key every page works, and says once what a key would add', { timeout: 60_000 }, async (t) => {
  const { page, url } = await startApp(t, { hash: '#/home/add' });
  const offer = page.getByRole('link', { name: 'وصل کردن هوش مصنوعی' });
  await offer.waitFor();
  assert.equal(await page.locator('input[type=file]').count(), 0);
  await page.getByLabel('یا با نام اضافه کنید').fill('پنیر');
  await page.getByLabel('یا با نام اضافه کنید').press('Enter');
  await page.getByRole('button', { name: 'ثبت ۱ قلم در خانه' }).click();
  await heading(page, 'آشپزخانه').waitFor();

  await page.goto(`${url}/#/cook/write`);
  await offer.waitFor();
  assert.equal(await page.getByRole('button', { name: 'هوش مصنوعی بنویسد' }).count(), 0);
  await page.goto(`${url}/#/cook/new`);
  await page.getByRole('heading', { level: 1 }).waitFor();
  assert.equal(await page.getByLabel('بنویس چه می‌خواهی:').count(), 0);
  await page.getByRole('button', { name: 'چی بپزیم؟' }).click();
  await page.getByRole('dialog').getByRole('link', { name: 'با هوش مصنوعی، نوشتن هم کافی است' }).click();
  await heading(page, 'هوش مصنوعی').waitFor();
});

test('photos fill the pantry once the user has looked at what was seen', { timeout: 60_000 }, async (t) => {
  const seen = { amount: null, unit: null, place: null, expiresOn: null, unsure: false };
  let isBusy = true;
  const ai = await startAi(t, ({ images }) => {
    assert.equal(images, 1);
    if (isBusy) return { status: 429, body: { error: { message: 'slow down' } } };
    const items = [
      { ...seen, name: 'شیر', amount: 2, unit: 'l' },
      { ...seen, name: 'ران مرغ', amount: 1.2, unit: 'kg', place: 'freezer', unsure: true },
      { ...seen, name: 'اسکاچ' },
    ];
    return { body: { items } };
  });
  const kitchen = startKitchen({ now });
  kitchen.add('شیر');
  const { page } = await startApp(t, { ai: ai.url, tables: kitchen.getTables(), account: { baseUrl: ai.url, apiKey: 'k', visionModel: 'eyes' }, hash: '#/home/add' });
  await page.locator('input[type=file][multiple]').setInputFiles({ name: 'bag.png', mimeType: 'image/png', buffer: PNG });
  await page.getByRole('img', { name: 'عکس ۱' }).waitFor();
  const look = page.getByRole('button', { name: /تشخیص بده/ });
  await look.click();
  await page.getByText('هوش مصنوعی الان شلوغ است').waitFor();
  isBusy = false;
  // The photo is still there for another try.
  await look.click();
  await page.getByText('خوب دیده نشد؛ نگاهی بیندازید').waitFor();
  await page.getByText('در فهرست خرید است و خریده حساب می‌شود').waitFor();
  assert.equal(ai.asked.at(-1)!.model, 'eyes');
  assert.match(ai.asked.at(-1)!.text, /<known_names>\nشیر\n/);
  assert.equal((await stored(page, now)).item('ران مرغ'), undefined, 'nothing is stored before the user agrees');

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
  const after = await stored(page, now);
  const chicken = after.item('ران مرغ')!.lots[0]!;
  assert.deepEqual([chicken.place, chicken.amount, chicken.unit], ['freezer', 1.5, 'kg']);
  assert.equal(after.item('شیر')!.wanted, false);
  assert.equal(after.item('اسکاچ'), undefined);
});

test('from a sentence in the sheet of the cook to a plan', { timeout: 60_000 }, async (t) => {
  const day = addDays(today, 2);
  const dishes = [{ recipeId: 'ghormeh-sabzi', servings: 6 }, { recipeId: 'chelo', servings: 6 }, { recipeId: 'made-up', servings: 6 }];
  const ai = await startAi(t, () => ({ body: { dishes, day, time: '20:00', unknown: ['سوشی'], note: '' } }));
  const { page } = await startApp(t, { ai: ai.url, account: { baseUrl: ai.url, apiKey: 'k' } });
  await page.getByRole('button', { name: 'چی بپزیم؟' }).click();
  const sheet = page.getByRole('dialog', { name: 'چی بپزیم؟' });
  await sheet.getByLabel('بنویس چه می‌خواهی:').fill('پس‌فردا ساعت ۸ شب برای ۶ نفر قورمه‌سبزی و سوشی');
  await sheet.getByRole('button', { name: 'بچینیم!' }).click();
  await page.getByText('در رسپی‌ها پیدا نشد: سوشی.').waitFor();
  await page.getByRole('heading', { name: 'خط زمانی پخت' }).waitFor();
  assert.equal(await choice(page, 'ساعت').inputValue(), '20:00');
  assert.equal(ai.asked.length, 1);
  assert.match(ai.asked[0]!.text, /قورمه‌سبزی و سوشی/);
  await page.getByRole('button', { name: /^ثبت برنامه/ }).click();
  await heading(page, 'قورمه‌سبزی، چلوی زعفرانی').waitFor();
});

test('a recipe that the AI wrote is looked at, corrected, stored and deleted', { timeout: 60_000 }, async (t) => {
  const recipe = {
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
  };
  // Some models put their thoughts before the answer.
  const ai = await startAi(t, () => ({ body: `<think>{ hmm }</think>\n\`\`\`json\n${JSON.stringify(recipe)}\n\`\`\`` }));
  const { page } = await startApp(t, { ai: ai.url, account: { baseUrl: ai.url, apiKey: 'k' }, hash: '#/cook/write' });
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
  await page.reload();
  await page.getByText('هویج را بپزید.').waitFor();
  await page.getByRole('button', { name: 'حذف این رسپی' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'حذف شود' }).click();
  await toast(page, 'رسپی حذف شد.').waitFor();
  assert.equal((await stored(page, now)).getTables().recipes.length, 0);
});
