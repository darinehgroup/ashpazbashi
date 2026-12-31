import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import type { Browser, BrowserContext, BrowserContextOptions, Page } from 'playwright-core';
import type { AiAccount } from '../../web/src/ai/account.ts';
import type { Tables } from '../../web/src/kitchen/db.ts';
import { launchBrowser } from './browser.ts';
import { startKitchen, TEHRAN } from './kitchen.ts';
import { startSite } from './site.ts';

/** The names on the tabs, and the titles of their pages. */
export const TABS = { امروز: 'امروز', غذاها: 'غذاها', خرید: 'فهرست خرید', آشپزخانه: 'آشپزخانه' };
export const SETTINGS = 'تنظیمات';

export const tabLink = (page: Page, name: string) => page.getByRole('navigation').getByRole('link', { name, exact: true });
/** On the four pages of the tabs. */
export const settingsLink = (page: Page) => page.getByRole('link', { name: SETTINGS, exact: true });

/** Opens a tab or the settings, and from the settings one of their pages, and waits for the title. */
export async function openPage(page: Page, name: string, row?: string) {
  if (name === SETTINGS) {
    // The pages below it have the way back in that place.
    if (!(await settingsLink(page).isVisible())) await tabLink(page, 'امروز').click();
    await settingsLink(page).click();
  } else await tabLink(page, name).click();
  if (row) await page.getByRole('main').getByRole('link', { name: new RegExp(`^${row}`) }).click();
  const title = row ?? TABS[name as keyof typeof TABS] ?? name;
  await page.getByRole('heading', { level: 1, name: title, exact: true }).waitFor();
}

type Options = BrowserContextOptions & {
  /** What is in the kitchen already. */
  tables?: Tables;
  account?: Partial<AiAccount>;
  /** Where it opens, such as "#/shop". */
  hash?: string;
};

/** Errors of the scripts, what the content policy has stopped, and requests to anywhere but the site and the AI. */
export function watch(context: BrowserContext, allowed: readonly string[]): string[] {
  const problems: string[] = [];
  context.on('weberror', (error) => problems.push(String(error.error())));
  context.on('console', (message) => {
    // The browser writes this one itself, for an answer that a test wants to be a refusal.
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(message.text());
  });
  context.on('request', (request) => {
    const url = request.url();
    if (/^https?:/.test(url) && !allowed.some((each) => url.startsWith(each))) problems.push(`foreign request: ${url}`);
  });
  return problems;
}

/** The site, a browser and the app in it. Whatever goes wrong inside the page fails the test. */
export async function startApp(t: TestContext, { ai = '', ...options }: Options & { /** Where an AI may be asked. */ ai?: string } = {}) {
  const site = await startSite(t);
  const browser = await launchBrowser(t);
  const page = await openApp(browser, site.url, options);
  const problems = watch(page.context(), ai ? [site.url, ai] : [site.url]);
  t.after(() => assert.deepEqual(problems, []));
  return { site, url: site.url, browser, page };
}

/** The kitchen as it is written down on the device at this moment. */
export async function stored(page: Page, now = Date.now()) {
  const tables = await page.evaluate(
    () =>
      new Promise<unknown>((resolve, reject) => {
        const request = indexedDB.open('ashpazbashi', 1);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const store = request.result.transaction('tables').objectStore('tables');
          const keys = store.getAllKeys();
          const values = store.getAll();
          values.onsuccess = () => {
            request.result.close();
            resolve(Object.fromEntries(keys.result.map((key, index) => [key, values.result[index]])));
          };
        };
      }),
  );
  return startKitchen({ now, tables: { ...startKitchen().getTables(), ...(tables as Partial<Tables>) } });
}

/** The app in a fresh browser in Tehran, on a phone unless told otherwise. */
export async function openApp(browser: Browser, url: string, { tables, account, hash = '', ...options }: Options = {}) {
  const context = await browser.newContext({ locale: 'fa-IR', timezoneId: TEHRAN, viewport: { width: 390, height: 844 }, ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  if (tables || account) {
    // Any file of the same origin will do to reach its storage.
    await page.goto(`${url}/icon.svg`);
    await page.evaluate(
      async ({ tables, account }) => {
        if (account) localStorage.setItem('ashpazbashi.ai', JSON.stringify(account));
        if (!tables) return;
        const database = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open('ashpazbashi', 1);
          request.onupgradeneeded = () => void request.result.createObjectStore('tables');
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const transaction = database.transaction('tables', 'readwrite');
        for (const [name, table] of Object.entries(tables)) transaction.objectStore('tables').put(table, name);
        await new Promise((resolve) => (transaction.oncomplete = resolve));
        database.close();
      },
      { tables, account },
    );
  }
  await page.goto(`${url}/${hash}`);
  await page.locator('.shell').waitFor();
  return page;
}
