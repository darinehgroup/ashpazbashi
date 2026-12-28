import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import react from '@vitejs/plugin-react';
import { build } from 'vite';
import { launchBrowser } from '../helpers/browser.ts';
import { startTestServer, tempDir } from '../helpers/server.ts';

test('status badges and the transient message', async (t) => {
  const webDir = tempDir(t);
  await build({
    configFile: false,
    root: join(import.meta.dirname, '../gallery'),
    plugins: [react()],
    logLevel: 'error',
    build: { outDir: webDir, emptyOutDir: true, assetsInlineLimit: 0 },
  });
  const server = await startTestServer(t, { webDir });
  const browser = await launchBrowser(t);
  const page = await browser.newPage();
  await page.clock.install();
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
});
