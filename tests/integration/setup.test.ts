import assert from 'node:assert/strict';
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { type TestContext, test } from 'node:test';
import { buildApp } from '../../server/app.ts';
import { loadConfig } from '../../server/config.ts';
import { createFakeSender } from '../../server/senders/fake.ts';
import { errorOf, setupHome, startTestServer, type TestServer } from '../helpers/server.ts';

const names = { homeName: 'خانه‌ی ما', memberName: 'مریم' };

function openDatabase(t: TestContext, server: TestServer) {
  const sql = new DatabaseSync(join(server.dataDir, 'sabad.db'));
  t.after(() => sql.close());
  return sql;
}

async function check(server: TestServer, code: string) {
  return (await server.post('/api/codes/check', { kind: 'setup', code })).json();
}

async function setupNeeded(server: TestServer) {
  return (await errorOf(await server.request('/api/session'))).setupNeeded;
}

test('setup creates the home, its admin and a session', async (t) => {
  const server = await startTestServer(t);
  assert.match(server.setupLink ?? '', /^http:\/\/localhost:0\/#\/setup\/[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(await setupNeeded(server), true);

  const response = await server.post('/api/setup', {
    code: server.setupCode,
    homeName: '  خانه‌ی \n ما ',
    memberName: '\u202eمریم',
  });
  const expected = {
    member: { id: 1, name: 'مریم', role: 'admin' },
    home: { name: 'خانه‌ی ما', timezone: 'Asia/Tehran' },
  };
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), expected);

  const cookie = response.headers.getSetCookie()[0]!.split(';')[0]!;
  const session = await server.request('/api/session', { cookie });
  assert.equal(session.status, 200);
  assert.deepEqual(await session.json(), expected);

  const anonymous = await server.request('/api/session');
  assert.equal(anonymous.status, 401);
  const body = await errorOf(anonymous);
  assert.equal(body.error, 'unauthenticated');
  assert.equal(body.setupNeeded, false);

  const sql = openDatabase(t, server);
  const event = sql.prepare('SELECT type, member_id, detail FROM events').all();
  assert.deepEqual(event.map((row) => ({ ...row })), [
    { type: 'home_created', member_id: 1, detail: '{"homeName":"خانه‌ی ما"}' },
  ]);
  assert.equal(sql.prepare(`SELECT value FROM settings WHERE key = 'rev'`).get()!.value, '1');
});

test('a setup link works once', async (t) => {
  const server = await startTestServer(t);
  await setupHome(server);
  assert.deepEqual(await check(server, server.setupCode), { status: 'used' });
  const again = await server.post('/api/setup', { code: server.setupCode, ...names });
  assert.equal(again.status, 409);
  assert.equal((await errorOf(again)).error, 'already_setup');
});

test('two setups at the same time create one home', async (t) => {
  const server = await startTestServer(t);
  const responses = await Promise.all(
    ['الف', 'ب', 'پ'].map((memberName) =>
      server.post('/api/setup', { code: server.setupCode, homeName: 'خانه', memberName }),
    ),
  );
  assert.deepEqual(responses.map((response) => response.status).sort(), [200, 409, 409]);
  const sql = openDatabase(t, server);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM members').get()!.n, 1);
});

test('a wrong code is invalid and creates nothing', async (t) => {
  const server = await startTestServer(t);
  assert.deepEqual(await check(server, 'AAAA-AAAA-AAAA'), { status: 'invalid' });
  const response = await server.post('/api/setup', { code: 'AAAA-AAAA-AAAA', ...names });
  assert.equal(response.status, 400);
  assert.equal((await errorOf(response)).error, 'invalid_code');
  assert.equal(await setupNeeded(server), true);
});

test('checking a code does not consume it', async (t) => {
  const server = await startTestServer(t);
  for (let i = 0; i < 12; i++) assert.deepEqual(await check(server, server.setupCode), { status: 'valid' });
  assert.deepEqual(await check(server, server.setupCode.replaceAll('-', '').toLowerCase()), { status: 'valid' });
  await setupHome(server);
});

test('names are checked after cleaning, and a refused name keeps the code', async (t) => {
  const server = await startTestServer(t);
  const cases = [
    [{ homeName: ' \u202e ' }, 'invalid_home_name'],
    [{ homeName: 'ا'.repeat(41) }, 'invalid_home_name'],
    [{ memberName: '' }, 'invalid_member_name'],
    [{ memberName: 'ا'.repeat(31) }, 'invalid_member_name'],
    [{ memberName: '\u0640' }, 'invalid_member_name'],
    [{ memberName: 5 }, 'invalid_request'],
    [{ extra: 1 }, 'invalid_request'],
  ] as const;
  for (const [change, error] of cases) {
    const response = await server.post('/api/setup', { code: server.setupCode, ...names, ...change });
    assert.equal(response.status, 400);
    assert.equal((await errorOf(response)).error, error);
  }
  assert.equal(await setupNeeded(server), true);
  const longest = { homeName: ` ${'ا'.repeat(40)} `, memberName: 'ا'.repeat(30) };
  assert.equal((await server.post('/api/setup', { code: server.setupCode, ...longest })).status, 200);
});

test('a restart without a home gives a new code and ends the old one', async (t) => {
  const first = await startTestServer(t);
  await first.close();
  const second = await startTestServer(t, { dataDir: first.dataDir });
  assert.notEqual(second.setupCode, first.setupCode);
  assert.deepEqual(await check(second, first.setupCode), { status: 'invalid' });
  assert.deepEqual(await check(second, second.setupCode), { status: 'valid' });
});

test('a second server that cannot listen leaves the code of the running one valid', async (t) => {
  const running = await startTestServer(t);
  let link: string | undefined;
  const second = buildApp({
    config: { ...loadConfig({}), dataDir: running.dataDir },
    senders: () => ({ push: createFakeSender() }),
    logStream: { write: () => {} },
    onSetupLink: (value) => (link = value),
  });
  t.after(() => second.close());
  const port = Number(new URL(running.url).port);
  await assert.rejects(second.listen({ port, host: '127.0.0.1' }), { code: 'EADDRINUSE' });
  assert.equal(link, undefined);
  assert.deepEqual(await check(running, running.setupCode), { status: 'valid' });
});

test('a restart with a home gives no link and keeps the session', async (t) => {
  const first = await startTestServer(t);
  const cookie = await setupHome(first);
  await first.close();
  const second = await startTestServer(t, { dataDir: first.dataDir });
  assert.equal(second.setupLink, undefined);
  assert.equal((await second.request('/api/session', { cookie })).status, 200);
  assert.deepEqual(await check(second, first.setupCode), { status: 'used' });
});

test('the data folder and its files are private', async (t) => {
  const server = await startTestServer(t);
  await setupHome(server);
  const mode = (path: string) => (statSync(path).mode & 0o777).toString(8);
  assert.equal(mode(server.dataDir), '700');
  for (const file of ['sabad.db', 'sabad.db-wal', 'sabad.db-shm']) {
    assert.equal(mode(join(server.dataDir, file)), '600', file);
  }
});

test('only phone codes may share a hash', async (t) => {
  const sql = openDatabase(t, await startTestServer(t));
  const insert = sql.prepare(`INSERT INTO codes (kind, code_hash, created_at) VALUES (?, 'same', 0)`);
  insert.run('phone');
  insert.run('phone');
  insert.run('invite');
  assert.throws(() => insert.run('device'), /UNIQUE/);
});

test('a database of a newer version is refused', async (t) => {
  const server = await startTestServer(t);
  await server.close();
  const sql = openDatabase(t, server);
  sql.exec('PRAGMA user_version = 999');
  await assert.rejects(startTestServer(t, { dataDir: server.dataDir }), /نسخه‌ی تازه‌تری/);
});
