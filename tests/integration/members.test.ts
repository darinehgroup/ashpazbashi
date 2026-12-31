import assert from 'node:assert/strict';
import { connect } from 'node:net';
import { type TestContext, test } from 'node:test';
import type { DeviceCode, History, Invites, NewInvite, SessionInfo, State } from '../../core/api.ts';
import {
  cookieOf,
  DAY,
  errorOf,
  fakeClock,
  openSql,
  readFiles,
  setupHome,
  signUpWith,
  START,
  startTestServer,
  WITHOUT_KITCHEN,
} from '../helpers/server.ts';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const CODE = /^[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){2}$/;
const WRONG = 'AAAA-AAAA-AAAA';

/** A home whose admin is مریم. */
async function startHome(t: TestContext) {
  const clock = fakeClock();
  const server = await startTestServer(t, { clock });
  const maryam = await setupHome(server);
  const sql = openSql(t, server);

  async function ok<T>(response: Response): Promise<T> {
    assert.equal(response.status, 200, await response.clone().text());
    return (await response.json()) as T;
  }
  const get = async <T>(path: string, cookie = maryam) => ok<T>(await server.request(path, { cookie }));
  const post = async <T>(path: string, cookie = maryam) => ok<T>(await server.post(path, {}, { cookie }));
  const remove = (path: string, cookie = maryam) => server.request(path, { method: 'DELETE', body: {}, cookie });
  const invite = () => post<NewInvite>('/api/invites');
  const join = (code: string, name: string) => signUpWith(server, code, name);
  const enter = (code: string) => server.post('/api/auth/device', { code });

  return {
    clock,
    server,
    sql,
    maryam,
    get,
    post,
    remove,
    invite,
    join,
    enter,
    state: (cookie?: string) => get<State>('/api/state', cookie),
    history: (query = '') => get<History>(`/api/history${query}`),
    invites: async () => (await get<Invites>('/api/invites')).invites,
    async check(kind: string, code: string) {
      return (await ok<{ status: string }>(await server.post('/api/codes/check', { kind, code }))).status;
    },
    /** Lets a new member in and returns their id and cookie. */
    async addMember(name: string) {
      const response = await join((await invite()).code, name);
      const { member } = await ok<SessionInfo>(response);
      return { id: member.id, cookie: cookieOf(response) };
    },
    async isSignedIn(cookie: string) {
      const { status } = await server.request('/api/state', { cookie });
      assert.ok(status === 200 || status === 401);
      return status === 200;
    },
  };
}

async function refused(response: Response, status: number, error: string, message?: RegExp) {
  const body = await errorOf(response);
  assert.deepEqual([response.status, body.error], [status, error]);
  assert.match(body.message, message ?? /[آ-ی]/);
  assert.equal(cookieOf(response), '');
}

test('an invite lets one new member into the same home', async (t) => {
  const home = await startHome(t);
  await home.server.post(
    '/api/ops',
    { opId: '7b0a3c1e-93b5-4c55-8a3e-0d8f6f0f7a11', type: 'add', name: 'شیر' },
    { cookie: home.maryam },
  );

  const invite = await home.invite();
  assert.match(invite.code, CODE);
  assert.equal(invite.link, `http://localhost:0/#/join/${invite.code}`);
  assert.equal(invite.expiresAt, START + 48 * HOUR);
  assert.deepEqual(await home.invites(), [{ id: invite.id, createdAt: START, expiresAt: invite.expiresAt }]);
  assert.equal(await home.check('invite', invite.code), 'valid');

  const { rev } = await home.state();
  const response = await home.join(invite.code.replaceAll('-', '').toLowerCase(), '  علی\u202e ');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    member: { id: 2, name: 'علی', role: 'member' },
    home: { id: 1, name: 'خانه‌ی ما', timezone: 'Asia/Tehran' },
  });
  assert.match(response.headers.getSetCookie()[0]!, /^sabad_sid=1\.[\w-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=7776000$/);

  const mine = await home.state(cookieOf(response));
  const hers = await home.state();
  assert.equal(mine.rev, rev + 1);
  assert.deepEqual(mine.me, { id: 2, name: 'علی', role: 'member' });
  assert.deepEqual(mine.items, hers.items);
  assert.equal(mine.items[0]!.name, 'شیر');
  assert.deepEqual(hers.members, [
    { id: 1, name: 'مریم', role: 'admin', removed: false },
    { id: 2, name: 'علی', role: 'member', removed: false },
  ]);
  assert.deepEqual(await home.invites(), []);
});

test('the link of an invite starts with PUBLIC_URL', async (t) => {
  const server = await startTestServer(t, { publicUrl: 'https://sabad.example.com' });
  const response = await server.post('/api/invites', {}, { cookie: await setupHome(server) });
  const { code, link } = (await response.json()) as NewInvite;
  assert.equal(link, `https://sabad.example.com/#/join/${code}`);
});

test('a used, expired, revoked or unknown invite says why it does not work', async (t) => {
  const home = await startHome(t);
  const used = await home.invite();
  assert.equal((await home.join(used.code, 'علی')).status, 200);
  const revoked = await home.invite();
  assert.equal((await home.remove(`/api/invites/${revoked.id}`)).status, 200);
  const expired = await home.invite();
  home.clock.time += 48 * HOUR - 1;
  assert.equal(await home.check('invite', expired.code), 'valid');
  home.clock.time += SECOND + 1;

  const cases = [
    [used, 'used', /قبلاً استفاده شده/],
    [revoked, 'revoked', /لغو کرده/],
    [expired, 'expired', /مهلت ۴۸ ساعته/],
  ] as const;
  for (const [{ code }, status, message] of cases) {
    assert.equal(await home.check('invite', code), status);
    await refused(await home.join(code, 'سارا'), 410, `code_${status}`, message);
  }
  assert.equal(await home.check('invite', WRONG), 'invalid');
  await refused(await home.join(WRONG, 'سارا'), 400, 'invalid_code', /معتبر نیست/);
  assert.equal((await home.state()).members.length, 2);
  assert.deepEqual(await home.invites(), []);
});

test('a code works only as its own kind', async (t) => {
  const home = await startHome(t);
  const { code: invite } = await home.invite();
  const { code: device } = await home.post<DeviceCode>('/api/me/device-code');
  assert.equal(await home.check('device', invite), 'invalid');
  assert.equal(await home.check('invite', device), 'invalid');
  await refused(await home.enter(invite), 400, 'invalid_code');
  await refused(await home.join(device, 'علی'), 400, 'invalid_code');
  assert.equal(await home.check('invite', invite), 'valid');
  assert.equal(await home.check('device', device), 'valid');
});

test('checking an invite ten times does not consume it', async (t) => {
  const home = await startHome(t);
  const { code } = await home.invite();
  for (let i = 0; i < 10; i++) assert.equal(await home.check('invite', code), 'valid');
  assert.equal((await home.join(code, 'علی')).status, 200);
});

test('only an open invite can be revoked', async (t) => {
  const home = await startHome(t);
  const { code, id } = await home.invite();
  const revoke = (which: number | string) => home.remove(`/api/invites/${which}`);
  assert.deepEqual(await (await revoke(id)).json(), { ok: true });
  assert.equal(await home.check('invite', code), 'revoked');
  await refused(await revoke(id), 404, 'invite_not_found');

  const used = await home.invite();
  await home.join(used.code, 'علی');
  await refused(await revoke(used.id), 404, 'invite_not_found');
  assert.equal(await home.check('invite', used.code), 'used');

  await home.post('/api/me/device-code');
  const device = home.sql.prepare(`SELECT id FROM codes WHERE kind = 'device'`).get()!.id as number;
  await refused(await revoke(device), 404, 'invite_not_found');
  await refused(await revoke('x'), 400, 'invalid_request');
});

test('at most ten invites are open at a time', async (t) => {
  const home = await startHome(t);
  const invites = [];
  for (let i = 0; i < 10; i++) invites.push(await home.invite());
  const more = () => home.server.post('/api/invites', {}, { cookie: home.maryam });
  await refused(await more(), 409, 'too_many_invites');
  assert.equal((await home.invites()).length, 10);
  await home.remove(`/api/invites/${invites[0]!.id}`);
  await home.join(invites[1]!.code, 'علی');
  await home.invite();
  await home.invite();
  await refused(await more(), 409, 'too_many_invites');
  home.clock.time += 48 * HOUR;
  await home.invite();
});

test('a name is unique among the active members, however it is written', async (t) => {
  const home = await startHome(t);
  const { code } = await home.invite();
  const ali = await home.addMember('علی رضا');
  // Arabic yeh, other spacing, a kashida.
  for (const name of ['مریم', 'مر\u064aم', 'عل\u064a\u200cرضا', 'علــی  رضا']) {
    await refused(await home.join(code, name), 409, 'name_taken', /^این نام در خانه هست؛ نام دیگری بنویسید$/);
  }
  // The last three are a lone fatha, kashida and hamza: nothing is left of them in the key.
  for (const name of ['', ' \u202e ', 'ا'.repeat(31), '\u064e', '\u0640', '\u0621']) {
    await refused(await home.join(code, name), 400, 'invalid_member_name');
  }
  assert.equal((await home.state()).members.length, 2);

  // The name of a removed member is free, and the refusals above did not consume the invite.
  await home.remove(`/api/members/${ali.id}`);
  assert.equal((await home.join(code, 'عل\u064a رضا')).status, 200);
  assert.deepEqual((await home.state()).members.map(({ id, removed }) => [id, removed]), [[1, false], [2, true], [3, false]]);
});

test('a name with markup is stored and returned as it is', async (t) => {
  const home = await startHome(t);
  await home.addMember('<img src=x onerror=1>');
  assert.equal((await home.state()).members[1]!.name, '<img src=x onerror=1>');
});

test('joins at the same time with one invite make one member', async (t) => {
  const home = await startHome(t);
  const { code } = await home.invite();
  const responses = await Promise.all(['علی', 'سارا', 'رضا'].map((name) => home.join(code, name)));
  assert.deepEqual(responses.map(({ status }) => status).sort(), [200, 410, 410]);
  assert.equal((await home.state()).members.length, 2);
  assert.equal(home.sql.prepare('SELECT count(*) AS n FROM sessions').get()!.n, 2);
});

test('a home has at most 20 active members', async (t) => {
  const home = await startHome(t);
  for (let i = 2; i <= 20; i++) await home.addMember(`عضو ${i}`);
  const { code } = await home.invite();
  await refused(await home.join(code, 'علی'), 409, 'home_full');
  await home.remove('/api/members/2');
  assert.equal((await home.join(code, 'علی')).status, 200);
});

test('a device code signs the same member in once, within ten minutes', async (t) => {
  const home = await startHome(t);
  const ali = await home.addMember('علی');
  const { rev } = await home.state();
  const { code, expiresAt } = await home.post<DeviceCode>('/api/me/device-code', ali.cookie);
  assert.match(code, CODE);
  assert.equal(expiresAt, START + 10 * MINUTE);

  home.clock.time += 10 * MINUTE - 1;
  assert.equal(await home.check('device', code), 'valid');
  const response = await home.enter(` ${code.replaceAll('-', '').toLowerCase()}`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    member: { id: ali.id, name: 'علی', role: 'member' },
    home: { id: 1, name: 'خانه‌ی ما', timezone: 'Asia/Tehran' },
  });
  const cookie = cookieOf(response);
  assert.notEqual(cookie, ali.cookie);
  assert.equal((await home.state(cookie)).me.id, ali.id);
  assert.ok(await home.isSignedIn(ali.cookie));
  const after = await home.state();
  assert.deepEqual([after.members.length, after.rev], [2, rev]);

  assert.equal(await home.check('device', code), 'used');
  await refused(await home.enter(code), 410, 'code_used', /قبلاً استفاده شده/);

  const late = await home.post<DeviceCode>('/api/me/device-code', ali.cookie);
  home.clock.time += 10 * MINUTE;
  await refused(await home.enter(late.code), 410, 'code_expired', /مهلت ۱۰ دقیقه‌ای/);
  await refused(await home.enter(WRONG), 400, 'invalid_code');
});

test('one device code used twice at the same time makes one session', async (t) => {
  const home = await startHome(t);
  const { code } = await home.post<DeviceCode>('/api/me/device-code');
  const responses = await Promise.all([home.enter(code), home.enter(code)]);
  assert.deepEqual(responses.map(({ status }) => status).sort(), [200, 410]);
  assert.equal(home.sql.prepare('SELECT count(*) AS n FROM sessions').get()!.n, 2);
});

test('a new device code ends the earlier one of the same member only', async (t) => {
  const home = await startHome(t);
  const ali = await home.addMember('علی');
  const hers = await home.post<DeviceCode>('/api/me/device-code');
  const first = await home.post<DeviceCode>('/api/me/device-code', ali.cookie);
  // The admin makes one for the lost phone of علی; it signs in علی, not the admin.
  const second = await home.post<DeviceCode>(`/api/members/${ali.id}/device-code`);
  await refused(await home.enter(first.code), 410, 'code_revoked', /باطل شده/);
  const { member } = (await (await home.enter(second.code)).json()) as SessionInfo;
  assert.deepEqual(member, { id: ali.id, name: 'علی', role: 'member' });
  assert.equal(await home.check('device', hers.code), 'valid');
});

test('the admin gives device codes only to other active members', async (t) => {
  const home = await startHome(t);
  const ali = await home.addMember('علی');
  await home.remove(`/api/members/${ali.id}`);
  const give = (id: number) => home.server.post(`/api/members/${id}/device-code`, {}, { cookie: home.maryam });
  await refused(await give(1), 409, 'not_yourself');
  await refused(await give(ali.id), 404, 'member_not_found');
  await refused(await give(99), 404, 'member_not_found');
});

test('a removed member loses every access at once, and the name stays in the history', async (t) => {
  const home = await startHome(t);
  const ali = await home.addMember('علی');
  const { code: second } = await home.post<DeviceCode>('/api/me/device-code', ali.cookie);
  const phone = cookieOf(await home.enter(second));
  const { code: open } = await home.post<DeviceCode>('/api/me/device-code', ali.cookie);
  home.sql.exec('UPDATE members SET notify_push = 1');
  assert.ok(!JSON.stringify(await home.state(ali.cookie)).includes('0935'), 'nobody sees the number of another');
  const { rev } = await home.state();

  home.clock.time += MINUTE;
  assert.deepEqual(await (await home.remove(`/api/members/${ali.id}`)).json(), { ok: true });

  for (const cookie of [ali.cookie, phone]) {
    await refused(await home.server.request('/api/state', { cookie }), 401, 'unauthenticated');
  }
  assert.equal(await home.check('device', open), 'invalid');
  await refused(await home.enter(open), 400, 'invalid_code');
  const after = await home.state();
  assert.equal(after.rev, rev + 1);
  assert.deepEqual(after.members[1], { id: ali.id, name: 'علی', role: 'member', removed: true });
  const row = home.sql
    .prepare('SELECT removed_at, notify_push FROM members ORDER BY id')
    .all()
    .map((columns) => Object.values(columns));
  assert.deepEqual(row, [[null, 1], [START + MINUTE, 0]]);
  assert.equal(home.sql.prepare('SELECT count(*) AS n FROM sessions WHERE member_id = ?').get(ali.id)!.n, 0);

  assert.deepEqual((await home.history()).events, [
    {
      id: 3,
      type: 'member_removed',
      memberId: 1,
      memberName: 'مریم',
      at: START + MINUTE,
      detail: { removedId: ali.id, removedName: 'علی' },
    },
    { id: 2, type: 'member_joined', memberId: ali.id, memberName: 'علی', at: START, detail: {} },
  ]);
  assert.deepEqual((await home.history('?filter=purchases')).events, []);

  await refused(await home.remove(`/api/members/${ali.id}`), 404, 'member_not_found');
  await refused(await home.remove('/api/members/99'), 404, 'member_not_found');
});

test('a request whose body arrives after the removal does nothing', async (t) => {
  const home = await startHome(t);
  const ali = await home.addMember('علی');
  const body = JSON.stringify({ opId: '7b0a3c1e-93b5-4c55-8a3e-0d8f6f0f7a12', type: 'add', name: 'نان' });
  const { host, hostname, port } = new URL(home.server.url);
  const socket = connect(Number(port), hostname);
  t.after(() => socket.destroy());
  let answer = '';
  socket.on('data', (chunk) => (answer += chunk));
  const ended = new Promise((resolve) => socket.on('end', resolve));
  const lines = [
    'POST /api/ops HTTP/1.1',
    `Host: ${host}`,
    `Origin: ${home.server.url}`,
    'Content-Type: application/json',
    `Content-Length: ${Buffer.byteLength(body)}`,
    `Cookie: ${ali.cookie}`,
    'Connection: close',
  ];
  socket.write(`${lines.join('\r\n')}\r\n\r\n`);
  // The request is logged once its headers have arrived, just before the session is read.
  while (!home.server.log().includes('/api/ops')) await new Promise((resolve) => setTimeout(resolve, 5));
  await home.remove(`/api/members/${ali.id}`);
  socket.write(body);
  await ended;
  assert.match(answer, /^HTTP\/1\.1 401 [^]*unauthenticated/);
  assert.deepEqual((await home.state()).items, []);
});

test('the admin cannot remove herself', async (t) => {
  const home = await startHome(t);
  await refused(await home.remove('/api/members/1'), 409, 'not_yourself', /خودش را/);
  assert.ok(await home.isSignedIn(home.maryam));
});

test('logout-all ends every session and open device code of the member, and of nobody else', async (t) => {
  const home = await startHome(t);
  const ali = await home.addMember('علی');
  const { code } = await home.post<DeviceCode>('/api/me/device-code');
  const second = cookieOf(await home.enter(code));
  const { code: open } = await home.post<DeviceCode>('/api/me/device-code', second);

  home.clock.time += 2 * DAY; // The sessions are due for an extension; logging out must still win.
  const { code: fresh } = await home.post<DeviceCode>('/api/me/device-code', second);
  const response = await home.server.post('/api/logout-all', {}, { cookie: second });
  assert.equal(response.status, 200);
  assert.deepEqual(response.headers.getSetCookie(), ['sabad_sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0']);
  assert.equal(await home.isSignedIn(home.maryam), false);
  assert.equal(await home.isSignedIn(second), false);
  assert.equal(await home.isSignedIn(ali.cookie), true);
  for (const old of [open, fresh]) await refused(await home.enter(old), 410, 'code_revoked');
});

test('wrong codes on all routes count together', async (t) => {
  const home = await startHome(t);
  const { code } = await home.invite();
  for (let i = 0; i < 4; i++) {
    assert.equal(await home.check('device', WRONG), 'invalid');
    await refused(await home.join(WRONG, 'علی'), 400, 'invalid_code');
  }
  for (let i = 0; i < 2; i++) await refused(await home.enter(WRONG), 400, 'invalid_code');
  for (const [path, body] of [
    ['/api/codes/check', { kind: 'invite', code }],
    ['/api/signup', { phone: '09350000000', password: 'long enough', name: 'علی', invite: code }],
    ['/api/auth/device', { code: WRONG }],
  ] as const) {
    const response = await home.server.post(path, body);
    assert.equal(response.headers.get('retry-after'), '600');
    await refused(response, 429, 'too_many_attempts');
  }
  home.clock.time += 10 * MINUTE;
  assert.equal((await home.join(code, 'علی')).status, 200);
});

test('codes are neither in the database nor in the log', async (t) => {
  const home = await startHome(t);
  const invite = await home.invite();
  await home.check('invite', invite.code);
  await home.join(invite.code, 'علی');
  const { code } = await home.post<DeviceCode>('/api/me/device-code');
  await home.enter(code);
  const { dataDir, log } = home.server;
  const files = readFiles(dataDir);
  for (const secret of [invite.code, code].flatMap((text) => [text, text.replaceAll('-', '')])) {
    for (const text of [log(), ...files]) assert.ok(!text.includes(secret));
  }
});

test('every route is open to exactly the right people', async (t) => {
  const home = await startHome(t);
  const ali = await home.addMember('علی');
  // The statuses for anonymous, member and admin. The requests are harmless: they pass the check
  // of the access and are refused afterwards, except for the reading ones.
  const table: Record<string, [body: unknown, anonymous: number, member: number, admin: number]> = {
    'GET /api/health': [undefined, 200, 200, 200],
    'GET /api/session': [undefined, 401, 200, 200],
    'POST /api/codes/check': [{}, 400, 400, 400],
    'POST /api/signup': [{}, 400, 400, 400],
    'POST /api/login': [{}, 400, 400, 400],
    'POST /api/device': [{}, 400, 400, 400],
    'POST /api/join': [{}, 401, 400, 400],
    'GET /api/account': [undefined, 401, 200, 200],
    'POST /api/account': [{}, 401, 400, 400],
    'DELETE /api/account': [{}, 401, 400, 400],
    'POST /api/account/password': [{}, 401, 400, 400],
    'POST /api/account/switch': [{}, 401, 400, 400],
    'POST /api/account/homes': [{}, 401, 400, 400],
    'POST /api/account/leave': [{ x: 1 }, 401, 400, 400],
    'POST /api/plan/bazaar': [{}, 401, 400, 400],
    'POST /api/auth/device': [{}, 400, 400, 400],
    'GET /api/state': [undefined, 401, 200, 200],
    'GET /api/history': [undefined, 401, 200, 200],
    'GET /api/stream': [undefined, 401, 200, 200],
    'POST /api/ops': [{}, 401, 400, 400],
    'POST /api/logout': [{ x: 1 }, 401, 400, 400],
    'POST /api/logout-all': [{ x: 1 }, 401, 400, 400],
    'POST /api/me/device-code': [{ x: 1 }, 401, 400, 400],
    'GET /api/me/notifications': [undefined, 401, 200, 200],
    'PATCH /api/me/notifications': [{ x: 1 }, 401, 400, 400],
    'POST /api/push/subscriptions': [{}, 401, 400, 400],
    'DELETE /api/push/subscriptions': [{}, 401, 400, 400],
    'POST /api/notify/test': [{ x: 1 }, 401, 400, 400],
    'POST /api/pantry': [{}, 401, 400, 400],
    'PATCH /api/lots/:id': [{}, 401, 404, 404],
    'DELETE /api/lots/:id': [{ finished: true }, 401, 404, 404],
    'GET /api/recipes': [undefined, 401, 200, 200],
    'GET /api/recipes/:id': [undefined, 401, 404, 404],
    'POST /api/recipes': [{}, 401, 400, 400],
    'DELETE /api/recipes/:id': [{}, 401, 404, 404],
    'GET /api/plans': [undefined, 401, 200, 200],
    'GET /api/plans/:id': [undefined, 401, 404, 404],
    'POST /api/plans/preview': [{}, 401, 400, 400],
    'POST /api/plans': [{}, 401, 400, 400],
    'POST /api/plans/:id/tasks': [{ key: 'x', done: true }, 401, 404, 404],
    'POST /api/plans/:id/end': [{ status: 'cooked' }, 401, 404, 404],
    'GET /api/ai': [undefined, 401, 200, 200],
    'POST /api/pantry/scan': [{}, 401, 400, 400],
    'POST /api/plans/ask': [{}, 401, 400, 400],
    'POST /api/recipes/write': [{}, 401, 400, 400],
    'GET /api/me/keys': [undefined, 401, 200, 200],
    'POST /api/me/keys': [{}, 401, 400, 400],
    'DELETE /api/me/keys/:id': [{}, 401, 404, 404],
    'GET /api/invites': [undefined, 401, 403, 200],
    'POST /api/invites': [{ x: 1 }, 401, 403, 400],
    'DELETE /api/invites/:id': [{}, 401, 403, 404],
    'DELETE /api/members/:id': [{}, 401, 403, 404],
    'POST /api/members/:id/device-code': [{}, 401, 403, 404],
  };
  // The panel has its own test.
  const isOwn = (route: string) => /^(GET|POST|PUT|PATCH|DELETE) \/api\/(?!panel\/)[^*]+$/.test(route);
  assert.deepEqual([...new Set(home.server.routes.filter(isOwn))].sort(), Object.keys(table).sort());

  for (const [route, [body, ...statuses]] of Object.entries(table)) {
    const [method, path] = route.split(' ') as [string, string];
    for (const [index, cookie] of [undefined, ali.cookie, home.maryam].entries()) {
      const response = await home.server.request(path.replace(':id', '99'), { method, body, cookie });
      assert.equal(response.status, statuses[index], `${route} ${['anonymous', 'member', 'admin'][index]}`);
      assert.match(response.headers.get('cache-control') ?? '', /\bno-store$/, route);
      if (response.status === 403) await refused(response, 403, 'admin_only', /^این کار فقط برای مدیر خانه است$/);
    }
  }
  // A member cannot use a real id either.
  const { id } = await home.invite();
  for (const path of [`/api/invites/${id}`, '/api/members/1', `/api/members/${ali.id}`]) {
    await refused(await home.remove(path, ali.cookie), 403, 'admin_only');
  }
  assert.equal((await home.invites()).length, 1);
});

test('an older database gets the new name keys', async (t) => {
  const first = await startTestServer(t);
  const cookie = await setupHome(first);
  await first.close();
  const sql = openSql(t, first);
  // As step 2 left it: the key was the name itself.
  sql.exec(`${WITHOUT_KITCHEN} DROP TABLE push_subscriptions; DROP TABLE deliveries`);
  sql.exec(`DROP INDEX members_active_name; UPDATE members SET name = 'عل\u064a رضا', name_key = 'عل\u064a رضا'; PRAGMA user_version = 2`);
  const second = await startTestServer(t, { dataDir: first.dataDir });
  second.homes.get(1);
  assert.equal(sql.prepare('SELECT name_key FROM members').get()!.name_key, 'علیرضا');
  assert.equal((await second.request('/api/session', { cookie })).status, 200);
  const insert = sql.prepare(`INSERT INTO members (name, name_key, role, created_at, removed_at) VALUES ('x', 'علیرضا', 'member', 0, ?)`);
  assert.throws(() => insert.run(null), /UNIQUE/);
  insert.run(1);
});
