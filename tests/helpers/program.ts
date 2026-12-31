import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { type AddressInfo, connect, createServer } from 'node:net';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Page } from 'playwright-core';
import { launchBrowser } from './browser.ts';
import { openPage } from './pages.ts';

export const ROOT = join(import.meta.dirname, '../..');
export const README = readFileSync(join(ROOT, 'README.md'), 'utf8');
export const SETUP_LINK = /https?:\/\/\S+\/#\/setup\/[\w-]+/;

/** What a terminal of someone who has just logged in knows: no variable of the program. */
export const PLAIN_ENV = Object.fromEntries(
  ['PATH', 'HOME', 'TMPDIR', 'LANG', 'DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_CONFIG'].flatMap((name) =>
    process.env[name] ? [[name, process.env[name]]] : [],
  ),
);

type RunOptions = { cwd?: string; env?: Record<string, string | undefined> };

/** Runs a line in a shell until it ends. */
export async function shell(line: string, { cwd = ROOT, env = PLAIN_ENV }: RunOptions = {}) {
  const child = spawn('sh', ['-c', line], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (chunk) => (stdout += chunk));
  child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr += chunk));
  const [exitCode] = await once(child, 'close');
  return { exitCode: exitCode as number | null, stdout, stderr };
}

/** The same for a line that has to succeed. Returns what it prints. */
export async function succeed(line: string, options?: RunOptions): Promise<string> {
  const { exitCode, stdout, stderr } = await shell(line, options);
  assert.equal(exitCode, 0, `${line}\n${stdout.slice(-3000)}\n${stderr.slice(-3000)}`);
  return stdout;
}

export async function until(what: string, isTrue: () => boolean | Promise<boolean>, patience = 15_000) {
  for (const start = Date.now(); !(await isTrue()); await sleep(100)) {
    if (Date.now() - start > patience) assert.fail(`not in time: ${what}`);
  }
}

export async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}

export async function isPortTaken(port: number): Promise<boolean> {
  const socket = connect(port, '127.0.0.1');
  try {
    await once(socket, 'connect');
    return true;
  } catch {
    return false;
  } finally {
    socket.destroy();
  }
}

/** `npm start` in this folder, until the server says that it is ready. stop() is Ctrl+C. */
export async function npmStart(t: TestContext, cwd: string, env: Record<string, string> = {}) {
  // A process group of its own, because a terminal sends Ctrl+C to npm and to the server.
  const child = spawn('npm', ['start'], { cwd, env: { ...PLAIN_ENV, ...env }, detached: true });
  let output = '';
  child.stdout.on('data', (chunk) => (output += chunk));
  child.stderr.on('data', (chunk) => (output += chunk));
  let running = true;
  const closed = once(child, 'close').then(() => (running = false));
  const signal = (name: 'SIGINT' | 'SIGKILL') => void (running && process.kill(-child.pid!, name));
  t.after(() => signal('SIGKILL'));
  await until('the server is ready', () => {
    assert.ok(running, `the server did not start:\n${output}`);
    return /آماده است/.test(output);
  });
  // The setup link is printed right after that line.
  await sleep(300);
  return {
    url: output.match(/آشپزباشی روی (\S+) آماده است/)![1]!,
    setupLink: output.match(SETUP_LINK)?.[0],
    async stop() {
      signal('SIGINT');
      await closed;
    },
  };
}

// ---------- What a member does ----------

export const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name, exact: true });

export async function newPage(t: TestContext): Promise<Page> {
  const browser = await launchBrowser(t);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  return page;
}

export async function setUpHome(page: Page, setupLink: string) {
  await page.goto(setupLink);
  await page.getByLabel('نام خانه').fill('خانه‌ی ما');
  await page.getByLabel('نام شما').fill('مریم');
  await page.getByRole('button', { name: 'ساختن خانه', exact: true }).click();
  await heading(page, 'امروز').waitFor();
  await openPage(page, 'خرید');
}

export async function addItem(page: Page, name: string) {
  const box = page.getByRole('combobox', { name: 'افزودن به فهرست' });
  await box.fill(name);
  await box.press('Enter');
  await page.locator('li.item h4 > bdi', { hasText: new RegExp(`^${name}$`) }).waitFor();
  // On the server too, not only on the page.
  await until(`${name} is saved`, async () => (await savedItems(page)).includes(name));
}

export async function shownItems(page: Page): Promise<string[]> {
  return (await page.locator('li.item h4 > bdi').allTextContents()).sort();
}

/** What the server has for the member who is signed in on this page. */
export async function savedItems(page: Page): Promise<string[]> {
  const response = await page.request.get(new URL('/api/state', page.url()).href);
  assert.equal(response.status(), 200, 'signed in');
  return ((await response.json()) as { items: { name: string }[] }).items.map((item) => item.name).sort();
}

/** Opens the app again: the member is still signed in, and the list has just these items. */
export async function expectList(page: Page, items: string[]) {
  await page.reload();
  await heading(page, 'فهرست خرید').waitFor();
  const expected = JSON.stringify([...items].sort());
  await until(`the page shows ${expected}`, async () => JSON.stringify(await shownItems(page)) === expected);
  assert.equal(JSON.stringify(await savedItems(page)), expected);
}
