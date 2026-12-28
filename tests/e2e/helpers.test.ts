// What the other browser tests lean on: tests/helpers/browser.ts.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import type { Page, Route } from 'playwright-core';
import { installClock, launchBrowser } from '../helpers/browser.ts';
import { startTestServer } from '../helpers/server.ts';

async function start(t: TestContext) {
  const server = await startTestServer(t);
  const browser = await launchBrowser(t);
  return { browser, url: `${server.url}/api/health` };
}

test('a request that follows the first page of a new context is not held', async (t) => {
  const { browser, url } = await start(t);
  const fresh = [
    () => browser.newPage(),
    async () => (await browser.newContext()).newPage(),
    async () => (await browser.newContext({ serviceWorkers: 'block' })).newPage(),
  ];
  for (const open of fresh) {
    const page = await open();
    await page.goto(url);
    const slowest = await page.evaluate(async () => {
      let longest = 0;
      for (let i = 0; i < 6; i++) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        const asked = performance.now();
        await (await fetch(location.href)).text();
        longest = Math.max(longest, performance.now() - asked);
      }
      return longest;
    });
    assert.ok(slowest < 300, `a request took ${Math.round(slowest)} ms`);
  }
});

/** Sends a request as web/src/api.ts does, jumps far past its time limit, and then lets it be answered. */
async function jumpOverARequest(page: Page) {
  const held: Route[] = [];
  await page.route('**/api/health?held', (route) => void held.push(route));
  const answered = page.evaluate(() =>
    fetch('/api/health?held', { signal: AbortSignal.timeout(8000) }).then(
      () => 'answered',
      (error: Error) => error.name,
    ),
  );
  while (!held.length) await page.waitForTimeout(10);
  await page.clock.runFor(30_000);
  // An abort that the jump had set off would be here first.
  await page.waitForTimeout(100);
  await held[0]!.continue().catch(() => {});
  await page.unroute('**/api/health?held');
  return answered;
}

test('a jump of the clock of the page leaves a request that is on its way alone', async (t) => {
  const { browser, url } = await start(t);
  // Installed before the page is loaded, and on a page that already is.
  for (const loadedFirst of [false, true]) {
    const page = await (await browser.newContext()).newPage();
    if (loadedFirst) await page.goto(url);
    await installClock(page);
    if (!loadedFirst) await page.goto(url);
    assert.equal(await jumpOverARequest(page), 'answered');
    await page.reload();
    assert.equal(await jumpOverARequest(page), 'answered', 'in the next document too');
  }
});

test('the tests install the clock of a page only through installClock', () => {
  const folder = import.meta.dirname;
  const direct = readdirSync(folder)
    .filter((name) => name.endsWith('.ts'))
    .filter((name) => /\.clock\s*\.install\(/.test(readFileSync(join(folder, name), 'utf8')));
  assert.deepEqual(direct, []);
});
