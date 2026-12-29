import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { type Browser, type CDPSession, chromium, type Page } from 'playwright-core';

const DEFAULT_PATH = '/Applications/Helium.app/Contents/MacOS/Helium';

/**
 * Starts the installed Chromium headless and closes it when the test ends.
 * Playwright gives it a new profile in the temporary folder; use browser.newContext() for a "fresh browser".
 */
export async function launchBrowser(t: TestContext): Promise<Browser> {
  const executablePath = process.env.BROWSER_PATH || DEFAULT_PATH;
  if (!existsSync(executablePath)) {
    throw new Error(`No browser at ${executablePath}. Set BROWSER_PATH to an installed Chromium; none is downloaded.`);
  }
  const browser = await chromium.launch({ executablePath, headless: true });
  t.after(() => browser.close());
  const helium = executablePath.includes('Helium');
  await waitForContentBlocker(browser, helium ? 5000 : 0);
  if (helium) await passTheHoldInNewContexts(t, browser);
  return browser;
}

/**
 * page.clock.install(), but the time limit of a request (AbortSignal.timeout in web/src/api.ts) stays on
 * the real clock. On the mocked one, a jump aborts whatever request is on its way at that moment, which a
 * test cannot know, and the app then takes the server for gone.
 */
export async function installClock(page: Page, options?: Parameters<Page['clock']['install']>[0]) {
  type Kept = { realTimeout: typeof AbortSignal.timeout };
  const keep = () => void ((globalThis as unknown as Kept).realTimeout = AbortSignal.timeout);
  const restore = () => void (AbortSignal.timeout = (globalThis as unknown as Kept).realTimeout);
  // For the document that is there now, and for each one that comes: the order is what matters.
  await page.evaluate(keep);
  await page.context().addInitScript(keep);
  await page.clock.install(options);
  await page.context().addInitScript(restore);
  await page.evaluate(restore);
}

/** A request that took this long was held. */
const HELD_MS = 300;
/** Longer than it has ever taken for the hold to begin. */
const BEGINS_WITHIN_MS = 2000;

/**
 * In a context as newContext() makes it, Helium holds requests for a while, from a moment after the first
 * page: half a second on a quiet machine, more than ten on a busy one. They reach its network stack only
 * then, and a wait of a test runs out meanwhile. It happens once in each context, and waiting without a
 * page does not help, so every new context goes through it before a test gets it.
 */
async function passTheHoldInNewContexts(t: TestContext, browser: Browser) {
  const server = createServer((_, response) => response.end('<!doctype html><link rel="icon" href="data:,">'));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (options) => {
    const context = await newContext(options);
    const page = await context.newPage();
    await page.goto(url);
    await page.evaluate(
      async ([held, within]) => {
        const start = performance.now();
        for (let took = 0; took < held && performance.now() - start < within; ) {
          await new Promise((resolve) => setTimeout(resolve, 50));
          const asked = performance.now();
          await (await fetch('/', { cache: 'no-store' })).text();
          took = performance.now() - asked;
        }
      },
      [HELD_MS, BEGINS_WITHIN_MS] as const,
    );
    await page.close();
    return context;
  };
  // Its own context would not go through the above.
  browser.newPage = async (options) => (await browser.newContext(options)).newPage();
}

/**
 * Helium has uBlock Origin built in. A tab that sends a request before its filters are loaded
 * is reloaded later, in the middle of a test, so wait until it is ready: a few seconds on a quiet machine,
 * more than twenty when other programs keep it busy.
 */
async function waitForContentBlocker(browser: Browser, patience: number) {
  const cdp = await browser.newBrowserCDPSession();
  const start = Date.now();
  let target: string | undefined;
  do {
    const { targetInfos } = await cdp.send('Target.getTargets', { filter: [{}] });
    target = targetInfos.find((info) => info.type === 'background_page' && info.title === 'uBlock Origin')?.targetId;
    if (!target) await sleep(100);
  } while (!target && Date.now() - start < patience);

  if (target) {
    const evaluate = await evaluator(cdp, target);
    const ready = `typeof vAPI === 'object' && vAPI.net?.suspendableListener !== undefined`;
    while (!(await evaluate(ready))) {
      if (Date.now() - start > 90_000) throw new Error('The content blocker of the browser did not become ready.');
      await sleep(100);
    }
  }
  await cdp.detach();
}

/** Runs expressions in a target that Playwright has no page object for. */
async function evaluator(cdp: CDPSession, targetId: string) {
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: false });
  const waiting = new Map<number, (value: unknown) => void>();
  cdp.on('Target.receivedMessageFromTarget', (event) => {
    const reply = JSON.parse(event.message);
    waiting.get(reply.id)?.(reply.result?.result?.value);
  });
  let id = 0;
  return async (expression: string) => {
    const message = JSON.stringify({ id: ++id, method: 'Runtime.evaluate', params: { expression, returnByValue: true } });
    const reply = new Promise((resolve) => waiting.set(id, resolve));
    await cdp.send('Target.sendMessageToTarget', { sessionId, message });
    return reply;
  };
}
