import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import react from '@vitejs/plugin-react';
import { build } from 'vite';
import { installClock, launchBrowser } from '../helpers/browser.ts';
import { startSite } from '../helpers/site.ts';

test('status badges and the transient message', async (t) => {
  const webDir = mkdtempSync(join(tmpdir(), 'ashpazbashi-gallery-'));
  t.after(() => rmSync(webDir, { recursive: true }));
  await build({
    configFile: false,
    root: join(import.meta.dirname, '../gallery'),
    plugins: [react()],
    logLevel: 'error',
    build: { outDir: webDir, emptyOutDir: true, assetsInlineLimit: 0 },
  });
  const server = await startSite(t, webDir);
  const browser = await launchBrowser(t);
  const page = await browser.newPage();
  await installClock(page);
  await page.goto(server.url);

  // Each state has its own text, color and shape.
  const badges = page.locator('.status');
  assert.deepEqual(await badges.allTextContents(), ['تمام شده', 'رو به اتمام', 'داریم']);
  const colors = await badges.evaluateAll((all) => all.map((badge) => getComputedStyle(badge).color));
  assert.equal(new Set(colors).size, 3);
  const shapes = await page.locator('.status svg').evaluateAll((all) => all.map((svg) => svg.innerHTML));
  assert.equal(new Set(shapes).size, 3);

  const toast = page.locator('.toast');
  await page.getByRole('button', { name: 'ساده' }).click();
  await toast.waitFor();
  await page.clock.runFor(4900);
  assert.equal(await toast.count(), 1);
  await page.clock.runFor(200);
  assert.equal(await toast.count(), 0);

  // A new message replaces the old one; one with an action stays longer, and while it has the focus.
  await page.getByRole('button', { name: 'ساده' }).click();
  await page.getByRole('button', { name: 'با کنش' }).click();
  assert.equal(await toast.count(), 1);
  assert.match((await toast.textContent())!, /خرید ثبت شد/);
  await page.clock.runFor(9000);
  assert.equal(await toast.count(), 1);
  await page.getByRole('button', { name: 'برگردان' }).focus();
  await page.clock.runFor(30_000);
  assert.equal(await toast.count(), 1);

  await page.getByRole('button', { name: 'برگردان' }).press('Enter');
  assert.equal(await page.locator('output').textContent(), '1');
  assert.equal(await toast.count(), 0);

  // The app replaces or removes a message whose action has the focus. A removed button sends no blur,
  // so these presses go through the DOM, which leaves the focus where it is.
  const press = (name: string) => page.getByRole('button', { name, exact: true }).evaluate((b: HTMLElement) => b.click());
  const action = page.getByRole('button', { name: 'برگردان' });

  // Replaced by a message without an action: that one goes after its five seconds.
  await press('با کنش');
  await action.focus();
  await press('ساده');
  await page.getByText('پیام ساده').waitFor();
  await page.clock.runFor(5100);
  assert.equal(await toast.count(), 0);

  // Removed: the next message with an action is not held open by the focus that is gone.
  await press('با کنش');
  await action.focus();
  await press('برداشتن');
  await toast.waitFor({ state: 'detached' });
  await press('با کنش');
  await toast.waitFor();
  await page.clock.runFor(10_100);
  assert.equal(await toast.count(), 0);

  // Replaced by another message with an action: the focus is still on the button, so it stays.
  await press('با کنش');
  await action.focus();
  await press('با کنش');
  await page.clock.runFor(30_000);
  assert.equal(await toast.count(), 1);
  await action.blur();
  await page.clock.runFor(10_100);
  assert.equal(await toast.count(), 0);

  // What the action itself shows is not cleared together with the old message.
  await press('زنجیره');
  await page.getByRole('button', { name: 'ادامه' }).press('Enter');
  await page.getByText('پیام بعدی').waitFor();
  await page.clock.runFor(5100);
  assert.equal(await toast.count(), 0);
});
