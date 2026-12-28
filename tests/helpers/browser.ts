import { existsSync } from 'node:fs';
import type { TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { type Browser, type CDPSession, chromium } from 'playwright-core';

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
  await waitForContentBlocker(browser, executablePath.includes('Helium') ? 5000 : 0);
  return browser;
}

/**
 * Helium has uBlock Origin built in. A tab that sends a request before its filters are loaded
 * is reloaded later, in the middle of a test, so wait until it is ready.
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
      if (Date.now() - start > 20_000) throw new Error('The content blocker of the browser did not become ready.');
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
