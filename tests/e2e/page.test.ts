import assert from 'node:assert/strict';
import { test } from 'node:test';
import { launchBrowser } from '../helpers/browser.ts';
import { startTestServer } from '../helpers/server.ts';

test('the built page opens without CSP errors or foreign requests', async (t) => {
  const server = await startTestServer(t);
  const browser = await launchBrowser(t);
  const page = await browser.newPage();
  const errors: string[] = [];
  const requests: string[] = [];
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => requests.push(request.url()));

  await page.goto(server.url, { waitUntil: 'networkidle' });
  assert.equal(await page.title(), 'آشپزباشی');
  assert.equal(await page.locator('html').getAttribute('dir'), 'rtl');
  // Chromium reports the 401 of GET /api/session as an error; that one is expected.
  assert.deepEqual(errors.filter((error) => !error.includes('401')), []);
  assert.deepEqual(requests.filter((url) => !url.startsWith(server.url)), []);
});
