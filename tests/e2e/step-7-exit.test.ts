// The exit test of step 7, the points that need no Docker: a backup that is restored, and a fresh copy of
// the repository that is started with the three commands of README.md. The whole cycle with two members is
// in acceptance.test.ts, the rest in step-7-docker.test.ts. Needs `npm run build` and, for `npm ci`, the
// network. Not tested, by hand only: a real HTTPS certificate, real push on Android and iPhone, a real SMS,
// installing on an iPhone, Safari and Firefox.
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { installation, npmRun } from '../helpers/install.ts';
import {
  addItem,
  expectList,
  freePort,
  heading,
  isPortTaken,
  newPage,
  npmStart,
  README,
  ROOT,
  setUpHome,
  succeed,
} from '../helpers/program.ts';
import { tempDir } from '../helpers/server.ts';
import { openPage } from '../helpers/pages.ts';

test('backup, a later change, restore: the list and the session are those of the backup', { timeout: 120_000 }, async (t) => {
  const dataDir = join(tempDir(t), 'data');
  const dir = installation(t, `DATA_DIR=${dataDir}\nPORT=${await freePort()}\n`);
  const server = await npmStart(t, dir);
  const page = await newPage(t);
  await setUpHome(page, server.setupLink!);
  for (const name of ['شیر', 'نان', 'پنیر']) await addItem(page, name);

  const backup = await npmRun(dir, 'backup');
  assert.equal(backup.exitCode, 0, backup.stderr);
  const file = backup.stdout.trim();
  assert.match(file, /\/backups\/sabad-\d{8}-\d{6}\.db$/);
  assert.ok(existsSync(file), file);

  await addItem(page, 'کره');
  const refused = await npmRun(dir, 'restore', file);
  assert.notEqual(refused.exitCode, 0);
  assert.match(refused.stderr, /اول سرور را خاموش کنید/);
  await expectList(page, ['شیر', 'نان', 'پنیر', 'کره']);

  await server.stop();
  const restored = await npmRun(dir, 'restore', file);
  assert.equal(restored.exitCode, 0, restored.stderr);
  const next = await npmStart(t, dir);
  assert.equal(next.setupLink, undefined, 'the home is there');
  await expectList(page, ['شیر', 'نان', 'پنیر']);
  await next.stop();
});

test('README.md, on your own computer: a fresh copy runs with three commands and no account', { timeout: 600_000 }, async (t) => {
  const section = README.split(/^## /m).find((part) => part.startsWith('۲. '))!;
  assert.deepEqual(section.match(/```sh\n([^]*?)```/)![1]!.trim().split('\n'), ['npm ci', 'npm run build', 'npm start']);

  const dir = join(tempDir(t), 'ashpazbashi');
  await succeed(`git clone --quiet "${ROOT}" "${dir}"`);
  // A browser that a package downloads would end up here.
  const browsers = tempDir(t);
  const { PATH, HOME } = process.env;
  await succeed('npm ci', { cwd: dir, env: { PATH, HOME, PLAYWRIGHT_BROWSERS_PATH: browsers } });
  await succeed('npm run build', { cwd: dir, env: { PATH, HOME } });
  // Only when another program has the usual port, this one gets its own.
  const taken = await isPortTaken(3000);
  if (taken) t.diagnostic('port 3000 is taken on this machine, so npm start got a PORT');
  const server = await npmStart(t, dir, taken ? { PORT: String(await freePort()) } : {});
  assert.deepEqual(readdirSync(browsers), []);
  assert.ok(server.setupLink, 'the setup link is printed');
  if (!taken) assert.equal(server.url, 'http://localhost:3000');

  const page = await newPage(t);
  await setUpHome(page, server.setupLink);
  assert.ok(existsSync(join(dir, 'data', 'sabad.db')));
  await openPage(page, 'خانه‌ی ما');
  await page.getByRole('main').getByRole('link', { name: /^خبرها/ }).click();
  await heading(page, 'خبرها').waitFor();
  await page.getByText('پیامک روی این نصب راه‌اندازی نشده است.').waitFor();
  assert.equal(await page.getByRole('switch', { name: 'پیامک' }).isDisabled(), true);
  assert.equal(await page.getByRole('switch', { name: 'پیامک' }).isChecked(), false);
  await server.stop();
});
