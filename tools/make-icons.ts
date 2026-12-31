// Makes the icons of the app from web/app-icon.svg, with the installed Chromium:
//   node tools/make-icons.ts
// The PNG files are kept in the repository; run this only after the drawing has changed.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const PUBLIC = join(import.meta.dirname, '../web/public');
const source = readFileSync(join(import.meta.dirname, '../web/app-icon.svg'), 'utf8').replace(/<!--[\s\S]*?-->\s*/, '');

/** Rounded corners, and the cook larger: nothing is cut off here. */
const plain = source
  .replace('<rect width="512" height="512"', '<rect width="512" height="512" rx="112"')
  .replace('scale(6.6)', 'scale(8.4)');

const PNGS = [
  { file: 'icons/icon-192.png', size: 192, svg: plain },
  { file: 'icons/icon-512.png', size: 512, svg: plain },
  { file: 'icons/maskable-192.png', size: 192, svg: source },
  { file: 'icons/maskable-512.png', size: 512, svg: source },
  // Not see-through and not rounded: the iPhone rounds the corners itself.
  { file: 'icons/apple-touch-icon.png', size: 180, svg: source },
];

/** The small icon of the status bar of a phone, which only reads the shape: the hat and the mustache, in white. */
const badge = source
  .replace(/\n\s*<rect width="512" height="512"[^>]*\/>/, '')
  .replace(/\n\s*<(circle|path) id="(head|eyes)"[^>]*\/>/g, '')
  .replaceAll('#2A1533', '#FFFFFF')
  .replace('scale(6.6) translate(-32 -33.5)', 'scale(11) translate(-32 -29)');
PNGS.push({ file: 'icons/badge-96.png', size: 96, svg: badge });

writeFileSync(join(PUBLIC, 'icon.svg'), plain);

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
