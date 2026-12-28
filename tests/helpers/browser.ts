import { existsSync } from 'node:fs';
import type { TestContext } from 'node:test';
import { type Browser, chromium } from 'playwright-core';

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
  return browser;
}
