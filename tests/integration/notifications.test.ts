import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { type TestContext, test } from 'node:test';
import type { Notifications, NotificationSettings, OpResult, SubscriptionRequest, TestResult } from '../../core/api.ts';
import {
  addMember,
  DAY,
  errorOf,
  fakeClock,
  newSubscription,
  openSql,
  type OpInput,
  setupHome,
  START,
  startTestServer,
  WITHOUT_KITCHEN,
} from '../helpers/server.ts';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
/** The clock starts at 3:30 in Tehran, which is a quiet hour; most tests begin at 12:00. */
const NOON = START + 8.5 * HOUR;
/** The tests call tick() themselves. */
const timing = { tickMs: DAY };

/** A home with مریم, who has notifications on, and علی, who changes the list. */
async function startHome(t: TestContext) {
  const clock = fakeClock(NOON);
  let server = await startTestServer(t, { clock, timing });
  const maryam = await setupHome(server);
  const sql = openSql(t, server);
  const ali = addMember(sql, 'علی');

  async function call<T>(method: string, path: string, body: unknown, cookie: string): Promise<T> {
    const response = await server.request(path, { method, body, cookie });
    assert.equal(response.status, 200, await response.clone().text());
    return (await response.json()) as T;
  }
  async function refused(method: string, path: string, body: unknown, status: number, error: string) {
    const response = await server.request(path, { method, body, cookie: maryam });
    assert.deepEqual([response.status, (await errorOf(response)).error], [status, error], JSON.stringify(body));
  }
  const settings = (cookie = maryam) => call<Notifications>('GET', '/api/me/notifications', undefined, cookie);
  const change = (changes: Partial<NotificationSettings>, cookie = maryam) =>
    call<Notifications>('PATCH', '/api/me/notifications', changes, cookie);
  async function subscribe(cookie = maryam, subscription = newSubscription()): Promise<SubscriptionRequest> {
    assert.deepEqual(await call('POST', '/api/push/subscriptions', subscription, cookie), { ok: true });
    return subscription;
  }
  const op = (input: OpInput, cookie = ali) =>
    call<OpResult>('POST', '/api/ops', { opId: randomUUID(), ...input }, cookie);

  const subscription = await subscribe();
  await change({ notifyPush: true });

  return {
    clock,
    sql,
    maryam,
    ali,
    subscription,
    settings,
    change,
    subscribe,
    refused,
    unsubscribe: (endpoint: string, cookie = maryam) => call('DELETE', '/api/push/subscriptions', { endpoint }, cookie),
    sendTest: () => call<TestResult>('POST', '/api/notify/test', { channel: 'push' }, maryam),
    op,
    add: async (name: string, cookie = ali) => (await op({ type: 'add', name }, cookie)).item!,
    server: () => server,
    async restart() {
      await server.close();
      server = await startTestServer(t, { clock, timing, dataDir: server.dataDir });
    },
    /** Moves the clock and lets the server do its work. */
    async after(milliseconds: number) {
      clock.time += milliseconds;
      await server.tick(clock.time);
    },
    /** The bodies of everything the current server sent or tried to send. */
    bodies: () => server.push.attempts.map(({ delivery }) => delivery.payload.body),
    deliveries: () => sql.prepare('SELECT * FROM deliveries ORDER BY id').all(),
    cursor: () => sql.prepare('SELECT push_cursor AS cursor FROM members WHERE id = 1').get()!.cursor,
  };
}

test('three additions in 20 seconds are one notification, a minute after the first', async (t) => {
  const home = await startHome(t);
  for (const name of ['شیر', 'نان', 'پنیر']) {
    await home.add(name);
    await home.after(10 * SECOND);
  }
  await home.after(29 * SECOND);
  assert.deepEqual(home.bodies(), []);
  await home.after(SECOND);
  const [attempt] = home.server().push.attempts;
  assert.equal(home.server().push.attempts.length, 1);
  assert.deepEqual(attempt!.delivery.payload, {
    title: 'آشپزباشی · علی',
    body: 'لازم: شیر، نان، پنیر',
    tag: 'sabad-news',
    url: '/#/shop',
  });
  const { endpoint, keys } = home.subscription;
  assert.deepEqual({ ...attempt!.target }, { endpoint, ...keys });
  await home.after(HOUR);
  assert.equal(home.bodies().length, 1);
  const [row] = home.deliveries();
  assert.partialDeepStrictEqual({ ...row }, { member_id: 1, channel: 'push', kind: 'news', status: 'sent', attempts: 0 });
  assert.equal(row!.sent_at, NOON + MINUTE);
});

test('nobody gets news of their own changes', async (t) => {
  const home = await startHome(t);
  await home.subscribe(home.ali);
  await home.change({ notifyPush: true }, home.ali);
  await home.add('برنج', home.maryam);
  await home.after(MINUTE);
  const [attempt, ...more] = home.server().push.attempts;
  assert.equal(more.length, 0);
  assert.equal(attempt!.delivery.memberId, 2);
  assert.equal(attempt!.delivery.payload.title, 'آشپزباشی · مریم');
  assert.equal(home.cursor(), home.sql.prepare('SELECT max(id) AS id FROM events').get()!.id);
});

test('an item that was added and removed in one window is no news', async (t) => {
  const home = await startHome(t);
  const { id } = await home.add('ماست');
  await home.op({ type: 'remove', itemId: id });
  await home.after(MINUTE);
  assert.deepEqual(home.deliveries(), []);
  // Nor does it come back later.
  const milk = await home.add('شیر');
  await home.after(MINUTE);
  await home.op({ type: 'buy', itemId: milk.id, wantId: milk.wantId! });
  await home.after(MINUTE);
  assert.deepEqual(home.bodies(), ['لازم: شیر', 'خریده شد: شیر']);
});

test('changes that leave the list alone are no news', async (t) => {
  const home = await startHome(t);
  const { id } = await home.add('چای');
  await home.after(MINUTE);
  await home.op({ type: 'setStock', itemId: id, stock: 'low' });
  await home.after(MINUTE);
  assert.equal(home.bodies().length, 1);
});

test('the quiet hours hold the news back until the morning', async (t) => {
  const home = await startHome(t);
  home.clock.time = NOON + 10 * HOUR + 29.5 * MINUTE; // 22:29:30
  await home.add('شیر');
  await home.after(MINUTE);
  home.clock.time += 3 * HOUR;
  await home.add('نان');
  await home.after(5 * HOUR + 59 * MINUTE); // 7:29:30
  assert.deepEqual(home.deliveries(), []);
  await home.after(MINUTE);
  assert.deepEqual(home.bodies(), ['لازم: شیر، نان']);
});

test('turning the quiet hours off releases the news', async (t) => {
  const home = await startHome(t);
  await home.change({ quietStart: '11:00', quietEnd: '13:00' });
  await home.add('کره');
  await home.after(2 * MINUTE);
  assert.deepEqual(home.bodies(), []);
  await home.change({ quietEnabled: false });
  await home.after(0);
  assert.deepEqual(home.bodies(), ['لازم: کره']);
});

test('a restart in the middle of the window neither loses nor repeats the news', async (t) => {
  const home = await startHome(t);
  await home.add('چای');
  await home.after(30 * SECOND);
  await home.restart();
  await home.after(29 * SECOND);
  assert.deepEqual(home.bodies(), []);
  await home.after(SECOND);
  assert.deepEqual(home.bodies(), ['لازم: چای']);
  await home.restart();
  await home.after(HOUR);
  assert.deepEqual(home.bodies(), []);
});

test('a delivery that was pending is sent once after a restart', async (t) => {
  const home = await startHome(t);
  home.server().push.failNext(1);
  await home.add('چای');
  await home.after(MINUTE);
  assert.equal(home.deliveries()[0]!.status, 'pending');
  await home.restart();
  await home.after(HOUR);
  await home.after(HOUR);
  assert.deepEqual(home.bodies(), ['لازم: چای']);
  assert.partialDeepStrictEqual({ ...home.deliveries()[0] }, { status: 'sent', attempts: 1 });
});

test('the server finishes what it is sending before it stops, and no tick sends it twice', async (t) => {
  const home = await startHome(t);
  const { app, push } = home.server();
  let accept = () => {};
  const accepted = new Promise<void>((resolve) => (accept = resolve));
  const { send } = push;
  push.send = async (delivery, target) => {
    await accepted;
    return send(delivery, target);
  };
  await home.add('چای');
  home.clock.time += MINUTE;
  const ticks = [app.notifier.tick(home.clock.time), app.notifier.tick(home.clock.time)];
  const closing = app.close();
  accept();
  await Promise.all([...ticks, closing]);
  assert.equal(push.attempts.length, 1);
  assert.equal(home.deliveries()[0]!.status, 'sent');
});

test('a push service out of reach is tried for an hour, then the failure is in the settings until something gets through', async (t) => {
  const home = await startHome(t);
  home.server().push.failNext(7);
  await home.add('قند');
  await home.after(MINUTE);
  const failed = home.clock.time + 62.5 * MINUTE;
  const counts = [];
  for (const wait of [0, 29 * SECOND, SECOND, 119 * SECOND, SECOND, 5 * MINUTE, 10 * MINUTE, 15 * MINUTE, 30 * MINUTE - 1]) {
    await home.after(wait);
    counts.push(home.bodies().length);
  }
  assert.deepEqual(counts, [1, 1, 2, 2, 3, 4, 5, 6, 6]);
  assert.equal((await home.settings()).lastFailure, null);
  await home.after(1);
  await home.after(HOUR);
  assert.equal(home.bodies().length, 7);
  assert.partialDeepStrictEqual({ ...home.deliveries()[0] }, { status: 'failed', attempts: 7, last_error: 'unreachable' });
  const failure = { channel: 'push', at: failed, reason: 'unreachable' };
  assert.deepEqual((await home.settings()).lastFailure, failure);
  assert.equal((await home.settings(home.ali)).lastFailure, null);

  home.clock.time = failed + 7 * DAY;
  assert.deepEqual((await home.settings()).lastFailure, failure);
  home.clock.time += 1;
  assert.equal((await home.settings()).lastFailure, null);

  home.clock.time = failed + HOUR;
  await home.add('چای');
  await home.after(MINUTE);
  assert.equal(home.bodies().length, 8);
  assert.equal((await home.settings()).lastFailure, null);
});

test('what waiting does not mend is given up after three attempts', async (t) => {
  const home = await startHome(t);
  home.server().push.failNext(7, 'rejected');
  await home.add('قند');
  for (const wait of [60, 30, 120, 3600]) await home.after(wait * SECOND);
  assert.partialDeepStrictEqual({ ...home.deliveries()[0] }, { status: 'failed', attempts: 3, last_error: 'rejected' });
});

test('news that did not get through before the quiet hours comes once in the morning', async (t) => {
  const home = await startHome(t);
  home.clock.time = NOON + 10 * HOUR + 20 * MINUTE; // 22:20
  home.server().push.failNext(4);
  await home.add('شیر');
  for (const wait of [60, 30, 120, 300]) await home.after(wait * SECOND); // 22:28:30
  assert.equal(home.bodies().length, 4);
  await home.after(HOUR);
  await home.after(8 * HOUR + 1 * MINUTE); // 7:29:30
  assert.equal(home.bodies().length, 4);
  await home.after(MINUTE);
  await home.after(HOUR);
  assert.deepEqual(home.bodies(), Array(5).fill('لازم: شیر'));
  assert.equal(home.deliveries()[0]!.status, 'sent');
});

test('one device that accepts is enough, and one that is gone is forgotten', async (t) => {
  const home = await startHome(t);
  home.clock.time += SECOND;
  // The newest comes first, so this is the one that is gone.
  await home.subscribe();
  home.server().push.failNext(1, 'gone');
  await home.add('شیر');
  await home.after(MINUTE);
  assert.equal(home.deliveries()[0]!.status, 'sent');
  assert.equal(home.server().push.attempts.length, 2);
  const left = home.sql.prepare('SELECT endpoint FROM push_subscriptions').all();
  assert.deepEqual(left.map(({ endpoint }) => endpoint), [home.subscription.endpoint]);
});

test('when the only device is gone, the news waits for the next one', async (t) => {
  const home = await startHome(t);
  home.server().push.failNext(1, 'gone');
  await home.add('شیر');
  await home.after(MINUTE);
  assert.equal((await home.settings()).subscriptionCount, 0);
  for (const wait of [30, 120]) await home.after(wait * SECOND);
  assert.equal((await home.settings()).lastFailure!.reason, 'gone');
  assert.equal(home.bodies().length, 1);

  await home.add('نان');
  await home.after(HOUR);
  await home.subscribe();
  await home.after(0);
  assert.equal(home.bodies().at(-1), 'لازم: نان');
});

test('the settings begin with the defaults and take only valid changes', async (t) => {
  const home = await startHome(t);
  const { pushKey, ...rest } = await home.settings(home.ali);
  assert.equal(Buffer.from(pushKey, 'base64url').length, 65);
  assert.deepEqual(rest, {
    notifyPush: false,
    notifySms: false,
    quietEnabled: true,
    quietStart: '22:30',
    quietEnd: '07:30',
    subscriptionCount: 0,
    smsConfigured: true,
    phone: null,
    phoneVerified: false,
    smsToday: 0,
    smsCap: 10,
    lastFailure: null,
  });
  const changed = await home.change({ quietEnabled: false, quietStart: '00:00', quietEnd: '23:59' });
  assert.partialDeepStrictEqual(changed, { notifyPush: true, quietEnabled: false, quietStart: '00:00', quietEnd: '23:59' });
  assert.deepEqual(await home.settings(), changed);
  for (const wrong of [{ quietStart: '24:00' }, { quietEnd: '7:30' }, { quietEnd: '۰۷:۳۰' }, { notifyPush: 1 }, { memberId: 2 }]) {
    await home.refused('PATCH', '/api/me/notifications', wrong, 400, 'invalid_request');
  }
  assert.deepEqual(await home.settings(), changed);
});

test('turning the channel on does not send what happened before', async (t) => {
  const home = await startHome(t);
  home.server().push.failNext(1);
  await home.add('شیر');
  await home.after(MINUTE);
  await home.add('نان');
  // Off: neither the news that is waiting for its next attempt nor the one in the window goes out.
  await home.change({ notifyPush: false });
  await home.after(HOUR);
  assert.equal(home.bodies().length, 1);
  await home.change({ notifyPush: true });
  await home.after(HOUR);
  assert.equal(home.bodies().length, 1);
  // Saying it again must not skip the news that waits.
  await home.add('پنیر');
  await home.change({ notifyPush: true });
  await home.after(MINUTE);
  assert.deepEqual(home.bodies().slice(1), ['لازم: پنیر']);
});

test('only addresses of the push services are accepted', async (t) => {
  const home = await startHome(t);
  const { keys } = newSubscription();
  for (const endpoint of [
    'http://fcm.googleapis.com/x',
    'https://localhost/x',
    'https://127.0.0.1/x',
    'https://[::1]/x',
    'https://192.168.1.1/x',
    'https://example.com/x',
    'https://fcm.googleapis.com.evil.example/x',
    'https://evilfcm.googleapis.com/x',
    'https://evil.example/fcm.googleapis.com',
    'https://fcm.googleapis.com@evil.example/x',
    'https://evil.example\\@fcm.googleapis.com/x',
    'https://user:pass@fcm.googleapis.com/x',
    'https://fcm.googleapis.com:8443/x',
    'https://googleapis.com/x',
    'fcm.googleapis.com/x',
    '',
    `https://fcm.googleapis.com/${'x'.repeat(1000)}`,
  ]) {
    await home.refused('POST', '/api/push/subscriptions', { endpoint, keys }, 400, 'invalid_request');
  }
  const { endpoint } = newSubscription();
  for (const wrong of [{ ...keys, auth: 'x' }, { ...keys, p256dh: `A${keys.p256dh.slice(1)}` }, { auth: keys.auth }]) {
    await home.refused('POST', '/api/push/subscriptions', { endpoint, keys: wrong }, 400, 'invalid_request');
  }
  for (const host of ['updates.push.services.mozilla.com', 'web.push.apple.com', 'wns2-by3p.notify.windows.com']) {
    await home.subscribe(home.maryam, newSubscription(host));
  }
  assert.equal((await home.settings()).subscriptionCount, 4);
});

test('a member has five devices at most, and the oldest makes room', async (t) => {
  const home = await startHome(t);
  const all = [home.subscription];
  for (let i = 0; i < 4; i++) all.push(await home.subscribe());
  home.clock.time += SECOND;
  // The first one is the freshest now, though its row is the oldest.
  await home.subscribe(home.maryam, home.subscription);
  assert.equal((await home.settings()).subscriptionCount, 5);
  const last = await home.subscribe();
  const left = home.sql.prepare('SELECT endpoint FROM push_subscriptions').all().map(({ endpoint }) => endpoint);
  assert.deepEqual(left.toSorted(), [all[0]!, ...all.slice(2), last].map(({ endpoint }) => endpoint).toSorted());
});

test('an address moves to the member who registers it, and only they can delete it', async (t) => {
  const home = await startHome(t);
  await home.unsubscribe(home.subscription.endpoint, home.ali);
  assert.equal((await home.settings()).subscriptionCount, 1);
  await home.subscribe(home.ali, home.subscription);
  assert.equal((await home.settings()).subscriptionCount, 0);
  assert.equal((await home.settings(home.ali)).subscriptionCount, 1);
  await home.unsubscribe(home.subscription.endpoint, home.ali);
  assert.equal((await home.settings(home.ali)).subscriptionCount, 0);
});

test('a subscription that the browser already had is not taken back once the server has dropped it', async (t) => {
  const home = await startHome(t);
  const post = (held: boolean, subscription = home.subscription, cookie = home.maryam) =>
    home.server().post('/api/push/subscriptions', { ...subscription, held }, { cookie });
  const other = await home.subscribe();
  // Known: confirmed as before, also for the member who registers it now.
  assert.equal((await post(true)).status, 200);
  assert.equal((await post(true, other, home.ali)).status, 200);
  await home.unsubscribe(other.endpoint, home.ali);

  // Dropped, such as after the push service said it is gone: it stays dropped.
  await home.unsubscribe(home.subscription.endpoint);
  const response = await post(true);
  assert.deepEqual([response.status, (await errorOf(response)).error], [410, 'subscription_dropped']);
  assert.equal((await home.settings()).subscriptionCount, 0);
  // A new one is taken.
  assert.equal((await post(false, newSubscription())).status, 200);
  assert.equal((await home.settings()).subscriptionCount, 1);
});

test('a test goes out at once, also in the quiet hours, three times in ten minutes', async (t) => {
  const home = await startHome(t);
  await home.change({ notifyPush: false, quietStart: '11:00', quietEnd: '13:00' });
  await home.subscribe(home.ali);
  assert.deepEqual(await home.sendTest(), { ok: true });
  const [attempt] = home.server().push.attempts;
  assert.equal(attempt!.delivery.memberId, 1);
  assert.partialDeepStrictEqual(attempt!.delivery.payload, { title: 'آشپزباشی', body: 'این یک خبر آزمایشی است' });

  home.server().push.failNext(1, 'rejected');
  assert.deepEqual(await home.sendTest(), { ok: false, reason: 'rejected' });
  assert.deepEqual((await home.settings()).lastFailure, { channel: 'push', at: NOON, reason: 'rejected' });
  // It is over for the member who waited for it, so it is not tried again.
  await home.after(5 * MINUTE);
  assert.equal(home.server().push.attempts.length, 2);
  assert.deepEqual(await home.sendTest(), { ok: true });
  assert.equal((await home.settings()).lastFailure, null);
  assert.deepEqual(home.deliveries().map(({ kind, status }) => `${kind} ${status}`), ['test sent', 'test failed', 'test sent']);

  await home.restart();
  await home.refused('POST', '/api/notify/test', { channel: 'push' }, 429, 'too_many_tests');
  await home.refused('POST', '/api/notify/test', { channel: 'mail' }, 400, 'invalid_request');
  home.clock.time = NOON + 10 * MINUTE;
  assert.deepEqual(await home.sendTest(), { ok: true });
  assert.equal(home.server().push.attempts.length, 1);
});

test('a test without a device says so', async (t) => {
  const home = await startHome(t);
  await home.unsubscribe(home.subscription.endpoint);
  assert.deepEqual(await home.sendTest(), { ok: false, reason: 'gone' });
});

test('a removed member gets no more news', async (t) => {
  const home = await startHome(t);
  await home.subscribe(home.ali);
  await home.change({ notifyPush: true }, home.ali);
  home.server().push.failNext(1);
  await home.add('شیر', home.maryam);
  await home.after(MINUTE);
  await home.add('نان', home.maryam);
  const response = await home.server().request('/api/members/2', { method: 'DELETE', body: {}, cookie: home.maryam });
  assert.equal(response.status, 200);
  await home.after(HOUR);
  assert.equal(home.bodies().length, 1);
  assert.equal(home.sql.prepare('SELECT count(*) AS n FROM push_subscriptions WHERE member_id = 2').get()!.n, 0);
  assert.deepEqual(home.deliveries(), []);
});

test('logging out everywhere also disconnects the devices from the news', async (t) => {
  const home = await startHome(t);
  assert.equal((await home.server().post('/api/logout-all', {}, { cookie: home.maryam })).status, 200);
  assert.equal(home.sql.prepare('SELECT count(*) AS n FROM push_subscriptions').get()!.n, 0);
});

test('the VAPID keys are made once, and the private one stays in the database', async (t) => {
  const home = await startHome(t);
  const { pushKey } = await home.settings();
  const { value } = home.sql.prepare(`SELECT value FROM settings WHERE key = 'vapid_keys'`).get()!;
  const { publicKey, privateKey } = JSON.parse(value as string);
  assert.equal(pushKey, publicKey);
  assert.equal(Buffer.from(privateKey, 'base64url').length, 32);
  const { log: earlierLog } = home.server();
  await home.restart();
  assert.equal((await home.settings()).pushKey, pushKey);
  for (const path of ['/api/me/notifications', '/api/state', '/api/history', '/api/session']) {
    const text = await (await home.server().request(path, { cookie: home.maryam })).text();
    assert.ok(!text.includes(privateKey), path);
  }
  const log = earlierLog() + home.server().log();
  assert.ok(!log.includes(privateKey));
  assert.ok(!log.includes(home.subscription.endpoint));
});

test('the server ticks by itself', async (t) => {
  const server = await startTestServer(t, { timing: { tickMs: 20, pushWindowMs: 50 }, clock: { now: () => Date.now() } });
  const maryam = await setupHome(server);
  const sql = openSql(t, server);
  const ali = addMember(sql, 'علی');
  // The helper makes sessions for the fake clock; this one has to last now.
  sql.exec(`UPDATE sessions SET expires_at = ${Date.now() + 90 * DAY}`);
  await server.post('/api/push/subscriptions', newSubscription(), { cookie: maryam });
  await server.request('/api/me/notifications', {
    method: 'PATCH',
    body: { notifyPush: true, quietEnabled: false },
    cookie: maryam,
  });
  await server.post('/api/ops', { opId: randomUUID(), type: 'add', name: 'شیر' }, { cookie: ali });
  for (let i = 0; i < 100 && server.push.attempts.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(server.push.attempts.length, 1);
});

test('a database of the step before keeps its members and gets the new tables', async (t) => {
  const first = await startTestServer(t);
  const cookie = await setupHome(first);
  await first.close();
  openSql(t, first).exec(`
    ${WITHOUT_KITCHEN}
    DROP TABLE push_subscriptions; DROP TABLE deliveries; DELETE FROM settings WHERE key = 'vapid_keys';
    PRAGMA user_version = 3`);
  const second = await startTestServer(t, { dataDir: first.dataDir });
  assert.equal((await second.request('/api/me/notifications', { cookie })).status, 200);
});
