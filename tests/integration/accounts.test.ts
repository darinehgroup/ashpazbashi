import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { type TestContext, test } from 'node:test';
import type { Account, DeviceCode, NewAccessKey, NewInvite, SessionInfo, State } from '../../core/api.ts';
import { homeFile } from '../../server/homes.ts';
import {
  APP_ORIGIN,
  addMember,
  cookieOf,
  DAY,
  errorOf,
  fakeClock,
  makeLegacy,
  MARYAM,
  newPhone,
  PASSWORD,
  setupHome,
  signUpWith,
  startTestServer,
  type TestServer,
} from '../helpers/server.ts';

const MINUTE = 60 * 1000;

async function start(t: TestContext) {
  const clock = fakeClock();
  const server = await startTestServer(t, { clock });
  return { clock, server, ...tools(server) };
}

function tools(server: TestServer) {
  async function ok<T>(response: Response): Promise<T> {
    assert.equal(response.status, 200, await response.clone().text());
    return (await response.json()) as T;
  }
  const get = async <T>(path: string, cookie: string) => ok<T>(await server.request(path, { cookie }));
  return {
    ok,
    get,
    post: async <T>(path: string, body: unknown, cookie?: string) => ok<T>(await server.post(path, body, cookie ? { cookie } : {})),
    login: (phone: string, password = PASSWORD) => server.post('/api/login', { phone, password }),
    account: (cookie: string) => get<Account>('/api/account', cookie),
    add: async (cookie: string, name: string) => void (await ok(await server.post('/api/ops', { opId: randomUUID(), type: 'add', name }, { cookie }))),
    names: async (cookie: string) => (await get<State>('/api/state', cookie)).items.map(({ name }) => name),
    invite: async (cookie: string) => (await ok<NewInvite>(await server.post('/api/invites', {}, { cookie }))).code,
    /** Somebody with a home of their own. */
    someone: async (name: string, phone = newPhone()) => ({ phone, cookie: await setupHome(server, phone, name, `خانه‌ی ${name}`) }),
  };
}

async function refused(response: Response | Promise<Response>, status: number, error: string) {
  const answer = await response;
  assert.deepEqual([answer.status, (await errorOf(answer)).error], [status, error]);
}

test('anyone makes an account with a home, and gets in again with the number and the password', async (t) => {
  const { server, ok, login, account } = await start(t);
  const response = await server.post('/api/signup', { phone: '۰۹۱۲ ۱۱۱-۱۱۱۱', password: PASSWORD, name: ' مریم\u202e ', homeName: ' خانه‌ی \n ما ' });
  const info = await ok<SessionInfo>(response);
  assert.deepEqual(info, { member: { id: 1, name: 'مریم', role: 'admin' }, home: { id: 1, name: 'خانه‌ی ما', timezone: 'Asia/Tehran' } });
  assert.deepEqual(await account(cookieOf(response)), {
    phone: MARYAM,
    homes: [{ id: 1, name: 'خانه‌ی ما', role: 'admin', current: true }],
    plan: { id: 'free', title: 'رایگان', aiDaily: 50, productId: null, price: '', until: null, renews: false, aiLeft: 50 },
    offers: server.central.getOffers(),
  });
  for (const phone of [MARYAM, '+989121111111', '00989121111111', '٠٩١٢١١١١١١١']) {
    assert.deepEqual(await ok<SessionInfo>(await login(phone)), info, phone);
  }
});

test('a sign-up is checked, and one that is refused leaves nothing behind', async (t) => {
  const { server } = await start(t);
  const good = { phone: MARYAM, password: PASSWORD, name: 'مریم', homeName: 'خانه' };
  const cases = [
    [{ phone: '0912' }, 'invalid_phone'],
    [{ phone: '02122222222' }, 'invalid_phone'],
    [{ password: 'short' }, 'weak_password'],
    [{ name: ' \u202e ' }, 'invalid_member_name'],
    [{ name: 'ا'.repeat(31) }, 'invalid_member_name'],
    [{ homeName: '' }, 'invalid_home_name'],
    [{ homeName: 'ا'.repeat(41) }, 'invalid_home_name'],
    [{ extra: 1 }, 'invalid_request'],
    [{ invite: 'x' }, 'invalid_request'],
  ] as const;
  for (const [change, error] of cases) await refused(server.post('/api/signup', { ...good, ...change }), 400, error);
  assert.equal(server.central.countHomes(), 0);
  assert.equal(existsSync(homeFile(server.dataDir, 1)), false);
  await setupHome(server);
  await refused(server.post('/api/signup', { ...good, name: 'علی' }), 409, 'phone_taken');
  assert.equal(server.central.countHomes(), 1);
});

test('two sign-ups with one number at the same time make one account and one home', async (t) => {
  const { server } = await start(t);
  const body = { phone: MARYAM, password: PASSWORD, name: 'مریم', homeName: 'خانه' };
  const answers = await Promise.all([1, 2, 3].map(() => server.post('/api/signup', body)));
  assert.deepEqual(answers.map(({ status }) => status).sort(), [200, 409, 409]);
  assert.equal(server.central.countHomes(), 1);
});

test('the owner can close the sign-up', async (t) => {
  const { server, login } = await start(t);
  await setupHome(server);
  server.central.write('signup', { open: false });
  await refused(server.post('/api/signup', { phone: newPhone(), password: PASSWORD, name: 'علی', homeName: 'خانه' }), 403, 'signup_closed');
  assert.equal((await login(MARYAM)).status, 200);
});

test('a wrong password and an unknown number get the same answer, and only a few tries', async (t) => {
  const { server, clock, login } = await start(t);
  await setupHome(server);
  const answers = [await login(MARYAM, 'wrong password'), await login('09120000000')];
  assert.equal(await answers[0]!.text(), await answers[1]!.text());
  assert.equal(answers[0]!.status, 400);
  // At the same time too.
  const more = await Promise.all(Array.from({ length: 14 }, () => login(MARYAM, 'wrong password')));
  assert.equal(more.filter(({ status }) => status === 400).length, 9);
  await refused(login(MARYAM), 429, 'too_many_attempts');
  // Others behind the same address are not locked out with them.
  assert.equal((await login('09120000001')).status, 400);
  clock.time += 10 * MINUTE;
  assert.equal((await login(MARYAM)).status, 200);
});

test('the password is only there as a slow hash, and nowhere in the log', async (t) => {
  const { server, login } = await start(t);
  await setupHome(server);
  await login(MARYAM, 'another password');
  const { passwordHash } = server.central.findAccountByPhone(MARYAM)!;
  assert.match(passwordHash, /^scrypt\$32768\$/);
  for (const secret of [PASSWORD, 'another password', MARYAM, passwordHash]) assert.ok(!server.log().includes(secret), secret);
});

test('nothing of one home can be seen or changed from another', async (t) => {
  const { server, someone, add, names, get, post } = await start(t);
  const maryam = await someone('مریم');
  const ali = await someone('علی');
  await add(maryam.cookie, 'شیر');
  await add(ali.cookie, 'نان');
  assert.deepEqual(await names(maryam.cookie), ['شیر']);
  assert.deepEqual(await names(ali.cookie), ['نان']);
  const state = await get<State>('/api/state', ali.cookie);
  assert.deepEqual(state.members.map(({ name }) => name), ['علی']);
  // The session of one home, dressed up as one of the other.
  const [, token] = ali.cookie.split('=2.');
  for (const cookie of [`sabad_sid=1.${token}`, `sabad_sid=${token}`, `sabad_sid=3.${token}`, `sabad_sid=../1.${token}`]) {
    assert.equal((await server.request('/api/state', { cookie })).status, 401, cookie);
  }
  // Likewise its key.
  const { key } = await post<NewAccessKey>('/api/me/keys', { name: 'x' }, ali.cookie);
  const ask = (which: string) =>
    fetch(`${server.url}/mcp`, {
      method: 'POST',
      headers: { authorization: `Bearer ${which}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_home', arguments: {} } }),
    });
  const answer = await (await ask(key)).text();
  assert.match(answer, /خانه‌ی علی/);
  assert.doesNotMatch(answer, /مریم/);
  assert.equal((await ask(key.replace('sabad_2.', 'sabad_1.'))).status, 401);
});

test('somebody with an account joins another home, goes back and forth, and leaves', async (t) => {
  const { server, someone, add, names, invite, account, ok, login } = await start(t);
  const maryam = await someone('مریم');
  const ali = await someone('علی');
  await add(maryam.cookie, 'شیر');
  await add(ali.cookie, 'نان');
  const code = await invite(maryam.cookie);
  const joined = await server.post('/api/join', { code }, { cookie: ali.cookie });
  assert.equal((await ok<SessionInfo>(joined)).home.name, 'خانه‌ی مریم');
  let cookie = cookieOf(joined);
  assert.deepEqual(await names(cookie), ['شیر']);
  assert.equal((await server.request('/api/state', { cookie: ali.cookie })).status, 401, 'the device has moved on');
  assert.deepEqual((await account(cookie)).homes, [
    { id: 1, name: 'خانه‌ی مریم', role: 'member', current: true },
    { id: 2, name: 'خانه‌ی علی', role: 'admin', current: false },
  ]);
  await refused(server.post('/api/join', { code: await invite(maryam.cookie) }, { cookie }), 409, 'already_member');

  cookie = cookieOf(await server.post('/api/account/switch', { homeId: 2 }, { cookie }));
  assert.deepEqual(await names(cookie), ['نان']);
  await refused(server.post('/api/account/switch', { homeId: 99 }, { cookie }), 404, 'home_not_found');
  // The next sign-in opens the home that was used last.
  assert.equal((await ok<SessionInfo>(await login(ali.phone))).home.name, 'خانه‌ی علی');

  // Out of his own home, where he was alone: it goes with everything in it.
  const left = await server.post('/api/account/leave', {}, { cookie });
  assert.equal((await ok<SessionInfo>(left)).home.name, 'خانه‌ی مریم');
  assert.equal(existsSync(homeFile(server.dataDir, 2)), false);
  assert.deepEqual((await account(cookieOf(left))).homes.map(({ id }) => id), [1]);
  // And out of the last one: there is always a home to be in.
  const alone = await ok<SessionInfo>(await server.post('/api/account/leave', {}, { cookie: cookieOf(left) }));
  assert.deepEqual(alone, { member: { id: 1, name: 'علی', role: 'admin' }, home: { id: 3, name: 'خانه‌ی من', timezone: 'Asia/Tehran' } });
});

test('when the admin leaves, the one who has been there longest takes over', async (t) => {
  const { server, someone, invite, get } = await start(t);
  const maryam = await someone('مریم');
  const ali = cookieOf(await signUpWith(server, await invite(maryam.cookie), 'علی'));
  await signUpWith(server, await invite(maryam.cookie), 'سارا');
  assert.equal((await server.post('/api/account/leave', {}, { cookie: maryam.cookie })).status, 200);
  const state = await get<State>('/api/state', ali);
  assert.deepEqual(state.members.map(({ name, role, removed }) => [name, role, removed]), [['مریم', 'admin', true], ['علی', 'admin', false], ['سارا', 'member', false]]);
  assert.equal(state.me.role, 'admin');
  const { events } = await get<{ events: { type: string }[] }>('/api/history', ali);
  assert.equal(events[0]!.type, 'member_left');
});

test('a new password ends every other session, and needs the old one', async (t) => {
  const { server, someone, login } = await start(t);
  const { phone, cookie } = await someone('مریم');
  const other = cookieOf(await login(phone));
  const change = (body: object, which = cookie) => server.post('/api/account/password', body, { cookie: which });
  await refused(change({ newPassword: 'a new password' }), 400, 'wrong_password');
  await refused(change({ password: 'wrong', newPassword: 'a new password' }), 400, 'wrong_password');
  await refused(change({ password: PASSWORD, newPassword: 'short' }), 400, 'weak_password');
  assert.equal((await change({ password: PASSWORD, newPassword: 'a new password' })).status, 200);
  assert.equal((await server.request('/api/state', { cookie })).status, 200);
  assert.equal((await server.request('/api/state', { cookie: other })).status, 401);
  await refused(login(phone), 400, 'wrong_password');
  assert.equal((await login(phone, 'a new password')).status, 200);
});

test('a code lets in somebody who has forgotten the password, and for a moment they can choose a new one', async (t) => {
  const { server, clock, someone, post, login } = await start(t);
  const { phone, cookie } = await someone('مریم');
  const enter = async () => cookieOf(await server.post('/api/auth/device', { code: (await post<DeviceCode>('/api/me/device-code', {}, cookie)).code }));
  const late = await enter();
  clock.time += 15 * MINUTE;
  await refused(server.post('/api/account/password', { newPassword: 'a new password' }, { cookie: late }), 400, 'wrong_password');
  assert.equal((await server.post('/api/account/password', { newPassword: 'a new password' }, { cookie: await enter() })).status, 200);
  assert.equal((await login(phone, 'a new password')).status, 200);
});

test('the admin of one home does not get into the other homes of a member', async (t) => {
  const { server, someone, invite, get } = await start(t);
  const maryam = await someone('مریم');
  const ali = await someone('علی');
  const joined = cookieOf(await server.post('/api/join', { code: await invite(maryam.cookie) }, { cookie: ali.cookie }));
  const members = (await get<State>('/api/state', maryam.cookie)).members;
  const id = members.find(({ name }) => name === 'علی')!.id;
  await refused(server.post(`/api/members/${id}/device-code`, {}, { cookie: maryam.cookie }), 409, 'has_other_homes');
  assert.ok(joined);

  // A session that the admin got while it was the only home ends when another one is added.
  const sara = cookieOf(await signUpWith(server, await invite(maryam.cookie), 'سارا'));
  const saraId = (await get<State>('/api/state', sara)).me.id;
  const { code } = (await (await server.post(`/api/members/${saraId}/device-code`, {}, { cookie: maryam.cookie })).json()) as DeviceCode;
  const lent = cookieOf(await server.post('/api/auth/device', { code }));
  assert.equal((await server.request('/api/state', { cookie: lent })).status, 200);
  const reza = await someone('رضا');
  await server.post('/api/join', { code: await invite(reza.cookie) }, { cookie: sara });
  assert.equal((await server.request('/api/state', { cookie: lent })).status, 401);
});

test('at most three homes of one’s own', async (t) => {
  const { server, someone } = await start(t);
  let { cookie } = await someone('مریم');
  for (const name of ['ویلا', 'خانه‌ی مامان']) {
    const response = await server.post('/api/account/homes', { name }, { cookie });
    assert.equal(response.status, 200);
    cookie = cookieOf(response);
  }
  await refused(server.post('/api/account/homes', { name: 'چهارمی' }, { cookie }), 409, 'too_many_homes');
});

test('deleting the account needs the password and takes everything along that is only theirs', async (t) => {
  const { server, someone, invite, add, names, login } = await start(t);
  const maryam = await someone('مریم');
  const ali = await someone('علی');
  await add(maryam.cookie, 'شیر');
  const cookie = cookieOf(await server.post('/api/join', { code: await invite(maryam.cookie) }, { cookie: ali.cookie }));
  const remove = (password: string) => server.request('/api/account', { method: 'DELETE', body: { password }, cookie });
  await refused(remove('wrong password'), 400, 'wrong_password');
  assert.equal((await remove(PASSWORD)).status, 200);
  await refused(login(ali.phone), 400, 'wrong_password');
  assert.equal(server.central.findAccountByPhone(ali.phone), undefined);
  assert.equal(existsSync(homeFile(server.dataDir, 2)), false);
  assert.deepEqual(await names(maryam.cookie), ['شیر']);
  // The number is free again.
  await setupHome(server, ali.phone, 'علی');
});

test('the app gets a token instead of a cookie', async (t) => {
  const { server } = await start(t);
  const headers = { origin: APP_ORIGIN };
  const response = await server.post('/api/signup', { phone: MARYAM, password: PASSWORD, name: 'مریم', homeName: 'خانه' }, { headers });
  const { token } = (await response.json()) as SessionInfo;
  assert.match(token!, /^1\.[\w-]{43}$/);
  assert.equal(cookieOf(response), '');
  const inside = { headers: { ...headers, authorization: `Bearer ${token}` } };
  assert.equal((await server.request('/api/session', inside)).status, 200);
  assert.equal((await server.post('/api/ops', { opId: randomUUID(), type: 'add', name: 'شیر' }, inside)).status, 200);
  assert.equal((await server.post('/api/logout', {}, inside)).status, 200);
  assert.equal((await server.request('/api/session', inside)).status, 401);
});

test('a home from before the accounts goes on as the first one, and its members get accounts', async (t) => {
  const clock = fakeClock();
  const old = await startTestServer(t, { clock });
  const cookie = await setupHome(old);
  await tools(old).add(cookie, 'شیر');
  const sql = new DatabaseSync(homeFile(old.dataDir, 1));
  const ali = addMember(sql, 'علی');
  const code = await tools(old).invite(cookie);
  const keys = old.central.getSetting('vapid_keys')!;
  await old.close();
  // As such a server left it, with the keys of the notifications in its only database.
  sql.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('vapid_keys', keys);
  sql.close();
  makeLegacy(old.dataDir);

  const server = await startTestServer(t, { clock, dataDir: old.dataDir });
  const { names, account, post, login, ok } = tools(server);
  assert.deepEqual(await names(ali), ['شیر']);
  assert.equal(server.central.getSetting('vapid_keys'), keys, 'or every device would lose its news');
  const before = await account(cookie);
  assert.equal(before.phone, null);
  assert.equal(before.plan.id, 'pro');
  assert.equal(before.plan.until, null);
  assert.equal(existsSync(join(old.dataDir, 'sabad.db')), false);
  await refused(server.post('/api/account/homes', { name: 'ویلا' }, { cookie }), 409, 'no_account');
  // An invite that was open still is.
  assert.equal((await signUpWith(server, code, 'سارا')).status, 200);

  await post('/api/account', { phone: MARYAM, password: PASSWORD }, cookie);
  await refused(server.post('/api/account', { phone: newPhone(), password: PASSWORD }, { cookie }), 409, 'has_account');
  await refused(server.post('/api/account', { phone: MARYAM, password: PASSWORD }, { cookie: ali }), 409, 'phone_taken');
  assert.equal((await ok<SessionInfo>(await login(MARYAM))).member.name, 'مریم');
});

test('a home that nobody uses is closed, and opened again when something is due', async (t) => {
  const { server, clock, someone, post, names, add } = await start(t);
  const { cookie } = await someone('مریم');
  await add(cookie, 'شیر');
  await server.tick(clock.time);
  assert.equal(server.homes.countOpen(), 1);
  clock.time += 10 * MINUTE;
  await server.tick(clock.time);
  assert.equal(server.homes.countOpen(), 0);
  assert.equal(server.central.findHome(1)!.wakeAt, null);
  assert.deepEqual(await names(cookie), ['شیر']);

  const plan = { requestId: randomUUID(), dishes: [{ recipeId: 'kateh', servings: 2 }], day: '2026-12-29', time: '20:00' };
  await post('/api/plans', plan, cookie);
  clock.time += 10 * MINUTE;
  await server.tick(clock.time);
  assert.equal(server.homes.countOpen(), 0);
  const { wakeAt } = server.central.findHome(1)!;
  assert.ok(wakeAt! > clock.time && wakeAt! < clock.time + 2 * DAY);
  clock.time = wakeAt! - 1;
  await server.tick(clock.time);
  assert.equal(server.homes.countOpen(), 0);
  clock.time += 1;
  await server.tick(clock.time);
  assert.equal(server.homes.countOpen(), 1);
});

test('the files of the accounts and the homes are private', async (t) => {
  const { server } = await start(t);
  await setupHome(server);
  const mode = (path: string) => (statSync(join(server.dataDir, path)).mode & 0o777).toString(8);
  assert.equal(mode('.'), '700');
  assert.equal(mode('homes'), '700');
  for (const file of ['central.db', 'central.db-wal', 'homes/1.db', 'homes/1.db-wal']) assert.equal(mode(file), '600', file);
});

test('a database of a newer version is refused', async (t) => {
  const server = await startTestServer(t);
  await server.close();
  const sql = new DatabaseSync(join(server.dataDir, 'central.db'));
  sql.exec('PRAGMA user_version = 999');
  sql.close();
  await assert.rejects(startTestServer(t, { dataDir: server.dataDir }), /نسخه‌ی تازه‌تری/);
});
