import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { isServerRunning } from '../../server/pid.ts';
import { tempDir } from '../helpers/server.ts';

const main = join(import.meta.dirname, '../../server/main.ts');

async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}

function run(t: TestContext, env: Record<string, string>) {
  const child = spawn(process.execPath, [main], { env: { PATH: process.env.PATH, ...env } });
  t.after(() => child.kill('SIGKILL'));
  const output = { stdout: '', stderr: '' };
  child.stdout.on('data', (chunk) => (output.stdout += chunk));
  child.stderr.on('data', (chunk) => (output.stderr += chunk));
  return { child, output };
}

async function untilReady(child: ChildProcess, url: string) {
  for (let i = 0; i < 100 && child.exitCode === null; i++) {
    if (await fetch(`${url}/api/health`).then((response) => response.ok, () => false)) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.fail('the server did not start');
}

async function stop(child: ChildProcess, signal: NodeJS.Signals) {
  const exit = once(child, 'exit');
  child.kill(signal);
  assert.deepEqual(await exit, [0, null]);
}

test('main prints the link to the panel until it has a password, and stops cleanly', { timeout: 30_000 }, async (t) => {
  const port = await freePort();
  const url = `http://localhost:${port}`;
  const env = { PORT: String(port), DATA_DIR: join(tempDir(t), 'data') };

  const first = run(t, env);
  await untilReady(first.child, `http://127.0.0.1:${port}`);
  const lines = first.output.stdout.trimEnd().split('\n');
  assert.equal(lines.length, 2);
  assert.equal(lines[0], `آشپزباشی روی ${url} آماده است`);
  const prefix = `پیوند گذاشتن رمز پنل مدیریت (یک‌بارمصرف): ${url}/panel/#`;
  assert.ok(lines[1]!.startsWith(prefix));
  const code = lines[1]!.slice(prefix.length);
  assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);

  const post = (path: string, body: object) =>
    fetch(`http://127.0.0.1:${port}${path}`, {
      method: 'POST',
      headers: { origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  assert.equal((await post('/api/panel/setup', { code, password: 'a long password' })).status, 200);
  const response = await post('/api/signup', { phone: '09121111111', password: 'a long password', name: 'مریم', homeName: 'خانه' });
  assert.equal(response.status, 200);
  // An open stream must not hold up the stop.
  const cookie = response.headers.getSetCookie()[0]!.split(';')[0]!;
  const stream = await fetch(`http://127.0.0.1:${port}/api/stream`, { headers: { cookie } });
  assert.equal(stream.status, 200);
  const stopping = performance.now();
  await stop(first.child, 'SIGTERM');
  assert.ok(performance.now() - stopping < 2000);
  assert.ok(!first.output.stderr.includes(code));

  const second = run(t, env);
  await untilReady(second.child, `http://127.0.0.1:${port}`);
  assert.equal(second.output.stdout, `آشپزباشی روی ${url} آماده است\n`);
  await stop(second.child, 'SIGINT');
});

test('main stops with a clear message when the configuration is wrong', async (t) => {
  const { child, output } = run(t, { PORT: 'abc', TRUST_PROXY: 'yes' });
  const [exitCode] = await once(child, 'close');
  assert.equal(exitCode, 1);
  assert.match(output.stderr, /پیکربندی نادرست است:\n- PORT .+\n- TRUST_PROXY /);
  assert.equal(output.stdout, '');
});

test('server.pid names the running server, and a killed one does not count as running', { timeout: 30_000 }, async (t) => {
  const port = await freePort();
  const dataDir = join(tempDir(t), 'data');
  const env = { PORT: String(port), DATA_DIR: dataDir };
  const pidFile = join(dataDir, 'server.pid');
  const start = async () => {
    const { child } = run(t, env);
    await untilReady(child, `http://127.0.0.1:${port}`);
    // Written right after the server listens.
    for (let i = 0; i < 100 && !isServerRunning(dataDir); i++) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(readFileSync(pidFile, 'utf8'), `${child.pid}\n`);
    return child;
  };

  const first = await start();
  // One that cannot start, because the port is taken, leaves the file of the running one alone.
  const { child: second, output } = run(t, env);
  assert.equal((await once(second, 'close'))[0], 1);
  assert.ok(output.stderr.startsWith(`درگاه ${port} دست برنامه‌ی دیگری است.`), output.stderr);
  assert.equal(isServerRunning(dataDir), true);
  await stop(first, 'SIGTERM');
  assert.equal(existsSync(pidFile), false);
  assert.equal(isServerRunning(dataDir), false);

  const third = await start();
  const killed = once(third, 'exit');
  third.kill('SIGKILL');
  await killed;
  assert.equal(existsSync(pidFile), true);
  assert.equal(isServerRunning(dataDir), false);
  await stop(await start(), 'SIGTERM');
});

test('main warns about a public address without HTTPS, and still starts', { timeout: 30_000 }, async (t) => {
  const port = await freePort();
  const env = { PORT: String(port), DATA_DIR: join(tempDir(t), 'data'), PUBLIC_URL: 'http://sabad.example.com' };
  const { child, output } = run(t, env);
  await untilReady(child, `http://127.0.0.1:${port}`);
  await stop(child, 'SIGTERM');
  assert.match(output.stderr, /هشدار: .+نوتیفیکیشن و نصب .+HTTPS/);
});
