import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { cookieOf, DAY, fakeClock, setupHome, startTestServer } from '../helpers/server.ts';

test('the session cookie has the right attributes', async (t) => {
  for (const [publicUrl, secure] of [[undefined, false], ['https://sabad.example.com', true]] as const) {
    const server = await startTestServer(t, { publicUrl });
    const response = await server.post('/api/setup', { code: server.setupCode, homeName: 'خانه', memberName: 'مریم' });
    const [pair, ...attributes] = response.headers.getSetCookie()[0]!.split('; ');
    assert.match(pair!, /^sabad_sid=[A-Za-z0-9_-]{43}$/);
    assert.deepEqual(attributes, [
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      'Max-Age=7776000',
      ...(secure ? ['Secure'] : []),
    ]);
  }
});

test('the token, the code and the cookie are neither in the database nor in the log', async (t) => {
  const server = await startTestServer(t);
  const cookie = await setupHome(server);
  await server.request('/api/session?secret=in-query', { cookie, headers: { authorization: 'Bearer in-header' } });
  await server.post('/api/setup', '{"code": broken-body', { cookie });
  const files = readdirSync(server.dataDir).map((file) => readFileSync(join(server.dataDir, file), 'latin1'));
  const token = cookie.split('=')[1]!;
  const secrets = [token, server.setupCode, server.setupCode.replaceAll('-', '')];
  for (const secret of secrets) for (const file of files) assert.ok(!file.includes(secret));
  assert.match(server.log(), /"path":"\/api\/session"/);
  for (const secret of [...secrets, 'in-query', 'in-header', 'broken-body', 'sabad_sid']) {
    assert.ok(!server.log().includes(secret), secret);
  }
});

test('an expired session is refused and deleted', async (t) => {
  const clock = fakeClock();
  const server = await startTestServer(t, { clock });
  const cookie = await setupHome(server);
  clock.time += 90 * DAY;
  assert.equal((await server.request('/api/session', { cookie })).status, 401);
  clock.time -= 1 * DAY;
  assert.equal((await server.request('/api/session', { cookie })).status, 401);
});

test('a session is extended once a day', async (t) => {
  const clock = fakeClock();
  const server = await startTestServer(t, { clock });
  const cookie = await setupHome(server);

  clock.time += DAY;
  assert.equal(cookieOf(await server.request('/api/session', { cookie })), '');
  clock.time += 1;
  const renewed = await server.request('/api/session', { cookie });
  assert.equal(cookieOf(renewed), cookie);
  assert.match(renewed.headers.getSetCookie()[0]!, /Max-Age=7776000/);
  assert.equal(cookieOf(await server.request('/api/session', { cookie })), '');

  clock.time += 90 * DAY - 1;
  assert.equal((await server.request('/api/session', { cookie })).status, 200);
});

test('the session of a removed member is refused and deleted', async (t) => {
  const server = await startTestServer(t);
  const cookie = await setupHome(server);
  const sql = new DatabaseSync(join(server.dataDir, 'sabad.db'));
  t.after(() => sql.close());
  sql.exec('UPDATE members SET removed_at = 1');
  assert.equal((await server.request('/api/session', { cookie })).status, 401);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM sessions').get()!.n, 0);
});

test('logout deletes the session and empties the cookie', async (t) => {
  const clock = fakeClock();
  const server = await startTestServer(t, { clock });
  const cookie = await setupHome(server);
  clock.time += 2 * DAY; // The session is due for an extension; logout must still win.
  const response = await server.post('/api/logout', {}, { cookie });
  assert.equal(response.status, 200);
  assert.deepEqual(response.headers.getSetCookie(), ['sabad_sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0']);
  assert.equal((await server.request('/api/session', { cookie })).status, 401);
  assert.equal((await server.post('/api/logout', {}, { cookie })).status, 401);
});
