import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFileSync, existsSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import type { SessionInfo, State } from '../../core/api.ts';
import { cookieOf, setupHome, startTestServer, tempDir } from '../helpers/server.ts';

const root = join(import.meta.dirname, '../..');

/** A folder with the program in it, as someone who installed it has, and with this .env. */
function installation(t: TestContext, env: string): string {
  const dir = tempDir(t);
  copyFileSync(join(root, 'package.json'), join(dir, 'package.json'));
  symlinkSync(join(root, 'server'), join(dir, 'server'));
  writeFileSync(join(dir, '.env'), env);
  return dir;
}

/** Runs the real npm script; only .env may say where the data is. */
function ownerCode(cwd: string): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const { DATA_DIR: _, ...env } = process.env;
  return new Promise((resolve) => {
    execFile('npm', ['run', '--silent', 'owner-code'], { cwd, env }, (error, stdout, stderr) =>
      resolve({ exitCode: Number(error?.code ?? 0), stdout, stderr }),
    );
  });
}

test('owner-code lets the admin back in while the server runs, with the DATA_DIR of .env', async (t) => {
  const server = await startTestServer(t);
  const lost = await setupHome(server);
  await server.post('/api/logout-all', {}, { cookie: lost });
  const dir = installation(t, `DATA_DIR=${server.dataDir}\n`);

  const { exitCode, stdout } = await ownerCode(dir);
  assert.equal(exitCode, 0);
  assert.equal(existsSync(join(dir, 'data')), false);
  const lines = stdout.trimEnd().split('\n');
  assert.equal(lines.length, 2);
  assert.match(lines[1]!, /۱۰ دقیقه‌ی دیگر/);
  const code = lines[0]!.replace('کد ورود مدیر: ', '');
  assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);

  const response = await server.post('/api/auth/device', { code });
  assert.equal(response.status, 200);
  assert.deepEqual(((await response.json()) as SessionInfo).member, { id: 1, name: 'مریم', role: 'admin' });
  const state = (await (await server.request('/api/state', { cookie: cookieOf(response) })).json()) as State;
  assert.equal(state.members.length, 1);
});

test('owner-code without a home says so and creates nothing', async (t) => {
  const message = 'خانه هنوز راه‌اندازی نشده است؛ سرور را اجرا و پیوند راه‌اندازی را باز کنید\n';
  const dir = installation(t, 'DATA_DIR=./nowhere\n');
  assert.deepEqual(await ownerCode(dir), { exitCode: 1, stdout: '', stderr: message });
  assert.equal(existsSync(join(dir, 'nowhere')), false);

  // A database exists, but nobody has opened the setup link yet.
  const server = await startTestServer(t);
  const waiting = installation(t, `DATA_DIR=${server.dataDir}\n`);
  assert.deepEqual(await ownerCode(waiting), { exitCode: 1, stdout: '', stderr: message });
});

test('owner-code explains a wrong configuration', async (t) => {
  const { exitCode, stderr } = await ownerCode(installation(t, 'PORT=abc\n'));
  assert.equal(exitCode, 1);
  assert.match(stderr, /پیکربندی نادرست است:\n- PORT /);
});
