import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { type TestContext, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { DeviceCode, NewInvite, SessionInfo, State } from '../../core/api.ts';
import {
  changedEvents,
  cookieOf,
  DAY,
  errorOf,
  fakeClock,
  openStream,
  newPhone,
  PASSWORD,
  setupHome,
  startTestServer,
} from '../helpers/server.ts';

const BEAT = 25 * 1000;

/** A home whose admin is مریم. */
async function startHome(t: TestContext) {
  const clock = fakeClock();
  const server = await startTestServer(t, { clock });
  const maryam = await setupHome(server);

  async function post<T>(path: string, body: object = {}, cookie = maryam) {
    const response = await server.post(path, body, { cookie });
    assert.equal(response.status, 200, await response.clone().text());
    return { data: (await response.json()) as T, cookie: cookieOf(response) };
  }
  return {
    clock,
    server,
    maryam,
    post,
    open: (cookie = maryam) => openStream(server, cookie),
    rev: async () => ((await (await server.request('/api/state', { cookie: maryam })).json()) as State).rev,
    add: (name: string, cookie?: string, opId: string = randomUUID()) =>
      post('/api/ops', { opId, type: 'add', name }, cookie),
    async addMember(name: string) {
      const { code } = (await post<NewInvite>('/api/invites')).data;
      const { data, cookie } = await post<SessionInfo>('/api/signup', { phone: newPhone(), password: PASSWORD, name, invite: code });
      return { id: data.member.id, cookie };
    },
    /** Signs another device of the same member in and returns its cookie. */
    async addDevice(cookie: string) {
      const { code } = (await post<DeviceCode>('/api/me/device-code', {}, cookie)).data;
      return (await post('/api/auth/device', { code })).cookie;
    },
  };
}

test('the stream has its headers and starts with the current rev', async (t) => {
  const home = await startHome(t);
  await home.add('شیر');
  const { response, sent } = await home.open();
  await sent(changedEvents(await home.rev()));
  assert.equal(response.headers.get('content-type'), 'text/event-stream');
  assert.equal(response.headers.get('cache-control'), 'no-cache, no-store');
  assert.equal(response.headers.get('x-accel-buffering'), 'no');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.match(response.headers.get('content-security-policy') ?? '', /^default-src 'self'/);
});

test('opening a stream extends the session like any other request', async (t) => {
  const home = await startHome(t);
  home.clock.time += 2 * DAY;
  const { response } = await home.open();
  assert.match(response.headers.getSetCookie().join(), /^sabad_sid=.+Max-Age=7776000$/);
});

test('without a session there is no stream', async (t) => {
  const home = await startHome(t);
  for (const cookie of [undefined, 'sabad_sid=wrong']) {
    const response = await home.server.request('/api/stream', { cookie });
    assert.equal(response.status, 401);
    assert.equal((await errorOf(response)).error, 'unauthenticated');
  }
  const { url } = home.server;
  const headers = { cookie: home.maryam, origin: url, 'content-type': 'application/json' };
  assert.equal((await fetch(`${url}/api/stream`, { method: 'HEAD', headers })).status, 404);
});

test('every member hears of a change within a second, and only its rev', async (t) => {
  const home = await startHome(t);
  const ali = await home.addMember('علی');
  const rev = await home.rev();
  const his = await home.open(ali.cookie);
  const hers = await home.open();
  await his.sent(changedEvents(rev));

  const opId = randomUUID();
  await home.add('شیر', home.maryam, opId);
  await his.sent(changedEvents(rev, rev + 1));
  await hers.sent(changedEvents(rev, rev + 1));

  // Neither a repeated operation nor a refused one changes rev.
  await home.add('شیر', home.maryam, opId);
  const refused = { opId: randomUUID(), type: 'remove', itemId: 99 };
  assert.equal((await home.server.post('/api/ops', refused, { cookie: home.maryam })).status, 404);
  await home.add('نان', ali.cookie);
  await his.sent(changedEvents(rev, rev + 1, rev + 2));
  await hers.sent(changedEvents(rev, rev + 1, rev + 2));
});

test('a join and a removal are announced; the removed member hears nothing more', async (t) => {
  const home = await startHome(t);
  const rev = await home.rev();
  const hers = await home.open();
  const ali = await home.addMember('علی');
  await hers.sent(changedEvents(rev, rev + 1));

  const phone = await home.addDevice(ali.cookie);
  const his = [await home.open(ali.cookie), await home.open(phone)];
  const response = await home.server.request(`/api/members/${ali.id}`, { method: 'DELETE', body: {}, cookie: home.maryam });
  assert.equal(response.status, 200);
  for (const stream of his) {
    await stream.closed();
    assert.equal(stream.text(), changedEvents(rev + 1));
  }
  await hers.sent(changedEvents(rev, rev + 1, rev + 2));
  assert.equal((await home.server.request('/api/stream', { cookie: ali.cookie })).status, 401);
});

test('logout closes the streams of that session only, logout-all those of the member', async (t) => {
  const home = await startHome(t);
  const ali = await home.addMember('علی');
  const [second, third] = [await home.addDevice(home.maryam), await home.addDevice(home.maryam)];
  const his = await home.open(ali.cookie);
  const tabs = [await home.open(second), await home.open(second)];
  const others = [await home.open(), await home.open(third)];

  await home.post('/api/logout', {}, second);
  for (const tab of tabs) await tab.closed();
  assert.ok(others.every((stream) => stream.isOpen()));

  await home.post('/api/logout-all', {}, third);
  for (const stream of others) await stream.closed();

  await home.add('شیر', ali.cookie);
  const rev = Number(his.text().match(/\d+/)![0]);
  await his.sent(changedEvents(rev, rev + 1));
});

test('the sixth stream of a member closes the oldest one', async (t) => {
  const home = await startHome(t);
  const ali = await home.addMember('علی');
  const his = await home.open(ali.cookie);
  // The limit counts the member, not the session.
  const phone = await home.addDevice(home.maryam);
  const hers = [];
  for (let i = 0; i < 5; i++) hers.push(await home.open(i % 2 ? phone : home.maryam));
  assert.ok(hers.every((stream) => stream.isOpen()));

  hers.push(await home.open());
  await hers[0]!.closed();
  const rev = await home.rev();
  await home.add('شیر');
  for (const stream of [his, ...hers.slice(1)]) await stream.sent(changedEvents(rev, rev + 1));
});

test('a stream that the device closed no longer counts', async (t) => {
  const home = await startHome(t);
  const streams = [];
  for (let i = 0; i < 5; i++) streams.push(await home.open());
  streams[2]!.abort();
  await sleep(100);
  const newest = await home.open();
  const rev = await home.rev();
  await home.add('شیر');
  for (const stream of [streams[0]!, newest]) await stream.sent(changedEvents(rev, rev + 1));
});

test('a comment every 25 seconds keeps the stream open, as long as the session is valid', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const home = await startHome(t);
  const stream = await home.open();
  const start = changedEvents(await home.rev());
  await stream.sent(start);
  t.mock.timers.tick(BEAT - 1);
  t.mock.timers.tick(1);
  await stream.sent(`${start}:\n\n`);
  t.mock.timers.tick(BEAT);
  await stream.sent(`${start}:\n\n:\n\n`);

  home.clock.time += 90 * DAY;
  t.mock.timers.tick(BEAT);
  await stream.closed();
  assert.equal(stream.text(), `${start}:\n\n:\n\n`);
});

test('a device that does not read is cut off', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const home = await startHome(t);
  const stream = await home.open();
  // The client shares this thread, so it cannot read during the tick. Node holds 64 KB before it says stop.
  const beats = 30_000;
  t.mock.timers.tick(beats * BEAT);
  await stream.closed();
  assert.ok(stream.text().length < beats * ':\n\n'.length);
});

test('open streams do not hold up the shutdown', async (t) => {
  const home = await startHome(t);
  const streams = [await home.open(), await home.open()];
  const start = performance.now();
  await home.server.close();
  assert.ok(performance.now() - start < 1000);
  for (const stream of streams) await stream.closed();
});
