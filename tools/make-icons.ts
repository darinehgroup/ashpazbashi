// Makes the icons of the app from web/app-icon.svg, with the installed Chromium:
//   node tools/make-icons.ts
// The PNG files are kept in the repository; run this only after the drawing has changed.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const PUBLIC = join(import.meta.dirname, '../web/public');
const source = readFileSync(join(import.meta.dirname, '../web/app-icon.svg'), 'utf8').replace(/<!--[\s\S]*?-->\s*/, '');

/** Rounded corners, and the basket 1.2 times as large around the middle. */
const plain = source
  .replace('<rect width="512" height="512"', '<rect width="512" height="512" rx="112"')
  .replace('<g id="basket">', '<g id="basket" transform="translate(256 256) scale(1.2) translate(-256 -256)">');

const PNGS = [
  { file: 'icons/icon-192.png', size: 192, svg: plain },
  { file: 'icons/icon-512.png', size: 512, svg: plain },
  { file: 'icons/maskable-192.png', size: 192, svg: source },
  { file: 'icons/maskable-512.png', size: 512, svg: source },
  // Not see-through and not rounded: the iPhone rounds the corners itself.
  { file: 'icons/apple-touch-icon.png', size: 180, svg: source },
];

/** The small icon of the status bar of a phone, which only reads the shape: the basket alone, in white. */
const badge = source
  .replace(/\n\s*<rect width="512" height="512"[^>]*\/>/, '')
  .replace(/\n\s*<path id="slots"[^>]*\/>/, '')
  .replaceAll('#FFFDF8', '#FFFFFF')
  .replace('<g id="basket">', '<g id="basket" transform="translate(256 256) scale(1.55) translate(-256 -256)">');
PNGS.push({ file: 'icons/badge-96.png', size: 96, svg: badge });

// The icon of the browser tab is too small for the slots.
writeFileSync(join(PUBLIC, 'icon.svg'), plain.replace(/\n\s*<path id="slots"[^>]*\/>/, ''));

const browser = await chromium.launch({
  executablePath: process.env.BROWSER_PATH || '/Applications/Helium.app/Contents/MacOS/Helium',
});
try {
  const page = await browser.newPage();
  for (const { file, size, svg } of PNGS) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block}</style>${svg}`);
    await page.locator('svg').evaluate((element, side) => {
      element.setAttribute('width', String(side));
      element.setAttribute('height', String(side));
    }, size);
    writeFileSync(join(PUBLIC, file), await page.screenshot({ omitBackground: true }));
  }
} finally {
  await browser.close();
}
