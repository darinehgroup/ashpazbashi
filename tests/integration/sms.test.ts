import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { type TestContext, test } from 'node:test';
import type { Notifications, NotificationSettings, OpResult, PhoneCode, TestResult } from '../../core/api.ts';
import type { CodeSms, NewsSms } from '../../core/smsText.ts';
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
} from '../helpers/server.ts';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
/** 12:00 in Tehran. */
const NOON = START + 8.5 * HOUR;
/** The tests call tick() themselves. */
const timing = { tickMs: DAY };
const PHONE = '09123454567';
const CODE = '01234';
const WRONG = '99999';

type Options = { sms?: boolean; smsCap?: number };

/** A home with مریم and علی, where every code is the same one. */
async function startHome(t: TestContext, options: Options = {}) {
  const clock = fakeClock(NOON);
  const all = { clock, timing, newPhoneCode: () => CODE, ...options };
  let server = await startTestServer(t, all);
  const maryam = await setupHome(server);
  const sql = openSql(t, server);
  const ali = addMember(sql, 'علی');

  const send = (method: string, path: string, body: unknown, cookie = maryam) =>
    server.request(path, { method, body, cookie });
  async function call<T>(method: string, path: string, body?: unknown, cookie = maryam): Promise<T> {
    const response = await send(method, path, body, cookie);
    assert.equal(response.status, 200, await response.clone().text());
    return (await response.json()) as T;
  }
  async function refused(status: number, error: string, method: string, path: string, body: unknown, cookie = maryam) {
    const response = await send(method, path, body, cookie);
    const answer = await errorOf(response);
    assert.deepEqual([response.status, answer.error], [status, error]);
    return { message: answer.message, retryAfter: response.headers.get('retry-after') };
  }
  const settings = (cookie = maryam) => call<Notifications>('GET', '/api/me/notifications', undefined, cookie);
  const change = (changes: Partial<NotificationSettings>, cookie = maryam) =>
    call<Notifications>('PATCH', '/api/me/notifications', changes, cookie);
  const askCode = (cookie = maryam, phone = PHONE) => call<PhoneCode>('POST', '/api/me/phone', { phone }, cookie);
  const verify = (cookie = maryam, code = CODE) =>
    call<Notifications>('POST', '/api/me/phone/verify', { code }, cookie);
  const op = (input: OpInput, cookie = ali) =>
    call<OpResult>('POST', '/api/ops', { opId: randomUUID(), ...input }, cookie);

  return {
    clock,
    sql,
    maryam,
    ali,
    send,
    refused,
    settings,
    change,
    askCode,
    verify,
    refuseCode: (code: string, status: number, error: string, cookie = maryam) =>
      refused(status, error, 'POST', '/api/me/phone/verify', { code }, cookie),
    refuseSending: (cookie = maryam, phone = PHONE) =>
      refused(429, 'too_many_codes', 'POST', '/api/me/phone', { phone }, cookie),
    sendTest: () => call<TestResult>('POST', '/api/notify/test', { channel: 'sms' }),
    /** مریم verifies her number and turns SMS on. */
    async turnOn() {
      await askCode();
      await verify();
      await change({ notifySms: true });
    },
    deletePhone: (cookie = maryam) => call<Notifications>('DELETE', '/api/me/phone', {}, cookie),
    op,
    add: async (name: string, cookie = ali) => (await op({ type: 'add', name }, cookie)).item!,
    server: () => server,
    async restart(changes: Options = {}) {
      await server.close();
      server = await startTestServer(t, { ...all, ...changes, dataDir: server.dataDir });
    },
    async after(milliseconds: number) {
      clock.time += milliseconds;
      await server.tick(clock.time);
    },
    codes: () => server.sms.attempts.filter(({ delivery }) => 'CODE' in delivery.payload),
    /** What went, or tried to go, to the template for news. */
    news: () => server.sms.attempts.map(({ delivery }) => delivery.payload).filter((one): one is NewsSms => 'ADDED' in one),
    statuses: () => sql.prepare('SELECT status FROM deliveries ORDER BY id').all().map(({ status }) => status),
    row: (id = 1) => ({ ...sql.prepare('SELECT phone, phone_verified_at, notify_sms FROM members WHERE id = ?').get(id) }),
  };
}

test('a number is stored once the code that was sent to it comes back', async (t) => {
  const home = await startHome(t);
  assert.partialDeepStrictEqual(await home.settings(), {
    smsConfigured: true, notifySms: false, phone: null, phoneVerified: false, smsToday: 0, smsCap: 10,
  });
  const answer = await home.askCode(home.maryam, '+۹۸ ۹۱۲ ۳۴۵ ۴۵۶۷');
  assert.deepEqual(answer, { expiresInMs: 2 * MINUTE, resendInMs: MINUTE });
  const [sent] = home.codes();
  assert.deepEqual([sent!.target, sent!.delivery.payload], [PHONE, { CODE }]);
  assert.equal((await home.settings()).phone, null);

  const row = home.sql.prepare(`SELECT * FROM codes WHERE kind = 'phone'`).get()!;
  assert.match(row.code_hash as string, /^[0-9a-f]{64}$/);
  const payload = JSON.parse(row.payload as string);
  assert.equal(payload.phone, PHONE);
  assert.match(payload.salt, /^[0-9a-f]{32}$/);

  const verified = await home.verify(home.maryam, ' ۰۱۲۳۴ ');
  assert.partialDeepStrictEqual(verified, { phone: PHONE, phoneVerified: true, notifySms: false, smsToday: 0 });
  assert.deepEqual(await home.settings(), verified);
  assert.deepEqual(home.row(), { phone: PHONE, phone_verified_at: NOON, notify_sms: 0 });
  // It works once.
  await home.refuseCode(CODE, 410, 'code_ended');
});

test('a wrong number is refused and costs nothing', async (t) => {
  const home = await startHome(t);
  for (const phone of ['', '0912345', '02112345678', 'x'.repeat(1000)]) {
    const { message } = await home.refused(400, 'invalid_phone', 'POST', '/api/me/phone', { phone });
    assert.equal(message, 'شماره‌ی همراه درست نیست');
  }
  for (const body of [{}, { phone: 9123454567 }, { phone: PHONE, memberId: 2 }]) {
    await home.refused(400, 'invalid_request', 'POST', '/api/me/phone', body);
  }
  assert.equal(home.codes().length, 0);
  await home.askCode();
});

test('two members with the same code each verify only their own number', async (t) => {
  const home = await startHome(t);
  await home.askCode(home.maryam);
  // Ali has no code yet, and that of مریم is none for him.
  await home.refuseCode(CODE, 410, 'code_ended', home.ali);
  await home.askCode(home.ali, '09351112233');
  const hashes = home.sql.prepare(`SELECT DISTINCT code_hash FROM codes WHERE kind = 'phone'`).all();
  assert.equal(hashes.length, 2);
  assert.equal((await home.verify(home.ali)).phone, '09351112233');
  assert.equal((await home.settings()).phone, null);
  assert.equal((await home.verify(home.maryam)).phone, PHONE);
  assert.equal((await home.settings(home.ali)).phone, '09351112233');
});

test('after five wrong codes the right one does not work either', async (t) => {
  const home = await startHome(t);
  await home.askCode();
  for (const left of ['۴', '۳', '۲', '۱']) {
    const { message } = await home.refuseCode(WRONG, 400, 'invalid_code');
    assert.ok(message.includes(`${left} بار دیگر`), message);
    // A slip is no attempt.
    await home.refuseCode('123', 400, 'invalid_code');
  }
  const { message } = await home.refuseCode(WRONG, 410, 'code_ended');
  assert.equal(message, 'کد دیگر معتبر نیست؛ کد تازه بگیرید');
  await home.refuseCode(CODE, 410, 'code_ended');
  assert.equal((await home.settings()).phone, null);
  // A new code has attempts of its own.
  home.clock.time += MINUTE;
  await home.askCode();
  await home.refuseCode(WRONG, 400, 'invalid_code');
  await home.verify();
});

test('parallel guesses count one by one', async (t) => {
  const home = await startHome(t);
  await home.askCode();
  const guesses = Array.from({ length: 20 }, () => home.send('POST', '/api/me/phone/verify', { code: WRONG }));
  const statuses = (await Promise.all(guesses)).map(({ status }) => status);
  assert.equal(statuses.filter((status) => status === 400).length, 4);
  assert.equal(statuses.filter((status) => status === 410).length, 16);
});

test('a code works for two minutes, and only the newest one', async (t) => {
  const home = await startHome(t);
  await home.askCode();
  home.clock.time += 2 * MINUTE;
  await home.refuseCode(CODE, 410, 'code_ended');

  let next = 0;
  const codes = ['11111', '22222'];
  const other = await startTestServer(t, { clock: home.clock, timing, newPhoneCode: () => codes[next++]! });
  const cookie = await setupHome(other);
  await other.post('/api/me/phone', { phone: PHONE }, { cookie });
  home.clock.time += MINUTE;
  await other.post('/api/me/phone', { phone: '09350000000' }, { cookie });
  assert.equal((await other.post('/api/me/phone/verify', { code: '11111' }, { cookie })).status, 400);
  home.clock.time += 2 * MINUTE - 1;
  const response = await other.post('/api/me/phone/verify', { code: '22222' }, { cookie });
  assert.equal(((await response.json()) as Notifications).phone, '09350000000');
});

test('a member gets one code in a minute, three in an hour and five in a day', async (t) => {
  const home = await startHome(t);
  await home.askCode();
  home.clock.time += MINUTE - 1;
  const { message, retryAfter } = await home.refuseSending(home.maryam, '09350000000');
  assert.match(message, /کمی بعد دوباره امتحان کنید/);
  assert.equal(retryAfter, '1');
  // The refused request has not ended the code that is there.
  await home.verify();
  home.clock.time += 1;
  await home.askCode();
  home.clock.time += MINUTE;
  await home.askCode();
  home.clock.time += MINUTE;
  assert.equal((await home.refuseSending()).retryAfter, String(57 * 60));
  // Ali has limits of his own.
  await home.askCode(home.ali);

  home.clock.time = NOON + HOUR;
  await home.askCode();
  home.clock.time += HOUR;
  await home.askCode();
  home.clock.time += HOUR;
  await home.restart();
  await home.refuseSending();
  // Deleting the number does not open the way for more.
  await home.deletePhone();
  await home.refuseSending();
  home.clock.time = NOON + DAY - 1;
  await home.refuseSending();
  home.clock.time += 1;
  await home.askCode();
});

test('when several limits hold, the wait and the message are those of the longest', async (t) => {
  const home = await startHome(t);
  for (const minutes of [0, 2, 3]) {
    home.clock.time = NOON + minutes * MINUTE;
    await home.askCode();
  }
  // Within the minute after the last one, but the limit of the hour lasts longer.
  home.clock.time += 10 * SECOND;
  const { message, retryAfter } = await home.refuseSending();
  assert.equal(retryAfter, String(57 * 60 - 10));
  assert.match(message, /در یک ساعت سه بار/);
  // The promise holds: refused until then, and not a moment longer.
  home.clock.time = NOON + HOUR - 1;
  assert.equal((await home.refuseSending()).retryAfter, '1');
  home.clock.time += 1;
  await home.askCode();
  home.clock.time += HOUR;
  // The fifth one of this day.
  await home.askCode();
  const day = await home.refuseSending();
  assert.equal(day.retryAfter, String(22 * 60 * 60));
  assert.match(day.message, /در یک روز پنج بار/);
});

test('parallel requests get one code', async (t) => {
  const home = await startHome(t);
  const responses = await Promise.all(Array.from({ length: 10 }, () => home.send('POST', '/api/me/phone', { phone: PHONE })));
  assert.deepEqual(responses.map(({ status }) => status).toSorted(), [200, ...Array(9).fill(429)]);
  assert.equal(home.codes().length, 1);
});

test('the whole home gets twenty codes in a day, also when members come and go', async (t) => {
  const home = await startHome(t);
  for (const name of ['رضا', 'سارا', 'نیما', 'مینا']) {
    const cookie = addMember(home.sql, name);
    for (let i = 0; i < 5; i++) {
      home.clock.time += HOUR / 2;
      await home.askCode(cookie);
    }
  }
  await home.refuseSending();
  assert.equal((await home.send('DELETE', '/api/members/3', {})).status, 200);
  await home.refuseSending();
  assert.equal(home.codes().length, 20);
  home.clock.time = NOON + DAY + HOUR / 2;
  await home.askCode();
});

test('a code that could not be sent is an error, and counts', async (t) => {
  const home = await startHome(t);
  home.server().sms.failNext(1, 'rejected');
  const { message } = await home.refused(502, 'sms_not_sent', 'POST', '/api/me/phone', { phone: PHONE });
  assert.equal(message, 'پیامک فرستاده نشد');
  await home.refuseSending();
});

test('without the variables of sms.ir everything about SMS is off', async (t) => {
  const home = await startHome(t);
  await home.turnOn();
  // Still open when the variables go: it must not store a number any more.
  home.clock.time += MINUTE;
  await home.askCode(home.maryam, '09350000000');
  await home.restart({ sms: false });
  assert.partialDeepStrictEqual(await home.settings(), { smsConfigured: false, notifySms: true, phone: PHONE });
  for (const [method, path, body] of [
    ['POST', '/api/me/phone', { phone: PHONE }],
    ['POST', '/api/me/phone/verify', { code: CODE }],
    ['PATCH', '/api/me/notifications', { notifySms: true }],
    ['POST', '/api/notify/test', { channel: 'sms' }],
  ] as const) {
    await home.refused(409, 'sms_not_configured', method, path, body);
  }
  assert.equal((await home.settings()).phone, PHONE);
  await home.add('شیر');
  await home.after(HOUR);
  assert.deepEqual(home.statuses(), []);
  // The rest works, also turning it off and deleting the number.
  assert.equal((await home.change({ quietStart: '23:00' })).quietStart, '23:00');
  assert.equal((await home.change({ notifySms: false })).notifySms, false);
  assert.equal((await home.deletePhone()).phone, null);
});

test('SMS cannot be turned on or tested without a verified number', async (t) => {
  const home = await startHome(t);
  await home.askCode();
  await home.refused(409, 'phone_not_verified', 'PATCH', '/api/me/notifications', { notifySms: true, quietEnabled: false });
  await home.refused(409, 'phone_not_verified', 'POST', '/api/notify/test', { channel: 'sms' });
  // None of the refused change has happened.
  assert.partialDeepStrictEqual(await home.settings(), { notifySms: false, quietEnabled: true });
});

test('no news goes to a number that is not verified, whatever the database says', async (t) => {
  const home = await startHome(t);
  home.sql.exec(`UPDATE members SET notify_sms = 1, phone = '${PHONE}' WHERE id = 1`);
  await home.add('شیر');
  await home.after(HOUR);
  assert.deepEqual(home.statuses(), []);

  // Not verified any more when the row that waits is due.
  home.sql.exec('UPDATE members SET phone_verified_at = 1 WHERE id = 1');
  home.server().sms.failNext(1);
  await home.after(0);
  assert.equal(home.news().length, 1);
  home.sql.exec('UPDATE members SET phone_verified_at = NULL WHERE id = 1');
  await home.after(HOUR);
  assert.equal(home.news().length, 1);
});

test('three additions in 20 seconds are one SMS, five minutes after the first', async (t) => {
  const home = await startHome(t);
  await home.add('چای');
  await home.turnOn();
  for (const name of ['شیر', 'نان', 'پنیر']) {
    await home.add(name);
    await home.after(10 * SECOND);
  }
  await home.after(4 * MINUTE + 29 * SECOND);
  assert.deepEqual(home.news(), []);
  await home.after(SECOND);
  assert.deepEqual(home.news(), [{ ADDED: 'شیر، نان، پنیر', BOUGHT: '-' }]);
  assert.equal(home.server().sms.attempts.at(-1)!.target, PHONE);
  await home.after(HOUR);
  assert.equal(home.news().length, 1);
  assert.equal((await home.settings()).smsToday, 1);
  assert.equal((await home.settings(home.ali)).smsToday, 0);
});

test('the names are cut to the limit, and what was bought has its own place', async (t) => {
  const home = await startHome(t);
  const milk = await home.add('شیر');
  await home.turnOn();
  for (const name of ['نان سنگک', 'پنیر لیقوان', 'کره‌ی محلی', 'برنج هاشمی']) await home.add(name);
  await home.op({ type: 'buy', itemId: milk.id, wantId: milk.wantId! });
  await home.after(5 * MINUTE);
  const [news] = home.news();
  assert.deepEqual(news, { ADDED: 'نان سنگک و ۳ قلم دیگر', BOUGHT: 'شیر' });
  assert.ok(news!.ADDED.length <= 25);
});

test('nothing is sent when items were only taken off the list, nor for own changes', async (t) => {
  const home = await startHome(t);
  const { id } = await home.add('کره');
  await home.turnOn();
  await home.op({ type: 'remove', itemId: id });
  await home.after(5 * MINUTE);
  await home.add('برنج', home.maryam);
  await home.after(5 * MINUTE);
  assert.deepEqual(home.statuses(), []);
  const { cursor } = home.sql.prepare('SELECT sms_cursor AS cursor FROM members WHERE id = 1').get()!;
  assert.equal(cursor, home.sql.prepare('SELECT max(id) AS id FROM events').get()!.id);
});

test('both channels tell the same news, each in its time', async (t) => {
  const home = await startHome(t);
  await home.turnOn();
  await home.send('POST', '/api/push/subscriptions', newSubscription());
  await home.change({ notifyPush: true });
  await home.add('شیر');
  await home.after(MINUTE);
  assert.deepEqual([home.server().push.attempts.length, home.news().length], [1, 0]);
  await home.after(4 * MINUTE);
  assert.deepEqual([home.server().push.attempts.length, home.news().length], [1, 1]);
});

test('the eleventh news of a day is capped, and tomorrow there is news again', async (t) => {
  const home = await startHome(t);
  await home.turnOn();
  await home.change({ quietEnabled: false });
  for (let i = 1; i <= 9; i++) {
    await home.add(`قلم ${i}`);
    await home.after(5 * MINUTE);
  }
  // A test counts too.
  assert.deepEqual(await home.sendTest(), { ok: true });
  assert.equal((await home.settings()).smsToday, 10);
  await home.add('قلم ۱۱');
  await home.after(5 * MINUTE);
  assert.equal(home.news().length, 10);
  assert.equal(home.statuses().at(-1), 'capped');
  await home.refused(429, 'sms_cap_reached', 'POST', '/api/notify/test', { channel: 'sms' });
  await home.after(HOUR);
  assert.partialDeepStrictEqual(await home.settings(), { smsToday: 10, lastFailure: null });

  // Midnight in Tehran.
  home.clock.time = NOON + 12 * HOUR - 1;
  assert.equal((await home.settings()).smsToday, 10);
  home.clock.time += 1;
  assert.equal((await home.settings()).smsToday, 0);
  await home.add('قلم ۱۲');
  await home.after(5 * MINUTE);
  assert.deepEqual(home.news().at(-1), { ADDED: 'قلم ۱۲', BOUGHT: '-' });
  assert.equal((await home.settings()).smsToday, 1);
});

test('the cap counts what waits for its next attempt, but not what has failed', async (t) => {
  const home = await startHome(t, { smsCap: 1 });
  await home.turnOn();
  home.server().sms.failNext(3);
  await home.add('شیر');
  await home.after(5 * MINUTE);
  assert.equal((await home.settings()).smsToday, 1);
  await home.refused(429, 'sms_cap_reached', 'POST', '/api/notify/test', { channel: 'sms' });
  await home.after(30 * SECOND);
  await home.after(120 * SECOND);
  assert.deepEqual(home.statuses(), ['failed']);
  assert.partialDeepStrictEqual(await home.settings(), { smsToday: 0, smsCap: 1 });
  assert.deepEqual(await home.sendTest(), { ok: true });
});

test('the quiet hours hold the SMS back until the morning', async (t) => {
  const home = await startHome(t);
  await home.turnOn();
  home.clock.time = NOON + 10 * HOUR + 27 * MINUTE; // 22:27
  await home.add('شیر');
  await home.after(5 * MINUTE);
  await home.add('نان');
  await home.after(8 * HOUR + 57 * MINUTE); // 7:29
  assert.deepEqual(home.statuses(), []);
  await home.after(MINUTE);
  assert.deepEqual(home.news(), [{ ADDED: 'شیر، نان', BOUGHT: '-' }]);
});

test('three attempts, then the failure is in the settings until an SMS gets through', async (t) => {
  const home = await startHome(t);
  await home.turnOn();
  home.server().sms.failNext(3);
  await home.add('قند');
  await home.after(5 * MINUTE);
  await home.after(30 * SECOND);
  assert.equal((await home.settings()).lastFailure, null);
  await home.after(120 * SECOND);
  await home.after(HOUR);
  assert.equal(home.news().length, 3);
  const failure = { channel: 'sms', at: NOON + 7.5 * MINUTE, reason: 'unreachable' };
  assert.deepEqual((await home.settings()).lastFailure, failure);
  assert.equal((await home.settings(home.ali)).lastFailure, null);
  assert.deepEqual(await home.sendTest(), { ok: true });
  assert.equal((await home.settings()).lastFailure, null);
});

test('a test goes at once to the own number, also in the quiet hours', async (t) => {
  const home = await startHome(t);
  await home.askCode();
  await home.verify();
  await home.change({ quietStart: '11:00', quietEnd: '13:00' });
  assert.deepEqual(await home.sendTest(), { ok: true });
  assert.deepEqual(home.news(), [{ ADDED: 'خبر آزمایشی', BOUGHT: '-' }]);
  assert.equal(home.server().sms.attempts.at(-1)!.target, PHONE);
  home.server().sms.failNext(1, 'rejected');
  assert.deepEqual(await home.sendTest(), { ok: false, reason: 'rejected' });
  await home.sendTest();
  await home.refused(429, 'too_many_tests', 'POST', '/api/notify/test', { channel: 'sms' });
});

test('deleting the number turns SMS off and leaves it nowhere', async (t) => {
  const home = await startHome(t);
  await home.turnOn();
  home.server().sms.failNext(1);
  await home.add('شیر');
  await home.after(5 * MINUTE);
  // Another code is on its way, and one news waits for its next attempt.
  await home.askCode(home.maryam, '09350000000');
  const deleted = await home.deletePhone();
  assert.partialDeepStrictEqual(deleted, { phone: null, phoneVerified: false, notifySms: false });
  assert.deepEqual(home.row(), { phone: null, phone_verified_at: null, notify_sms: 0 });
  await home.refuseCode(CODE, 410, 'code_ended');
  await home.add('نان');
  await home.after(HOUR);
  assert.equal(home.news().length, 1);
  assert.deepEqual(home.sql.prepare('SELECT DISTINCT payload FROM codes').all().map(({ payload }) => payload), [null]);
});

test('removing a member deletes their number', async (t) => {
  const home = await startHome(t);
  await home.askCode(home.ali);
  await home.verify(home.ali);
  await home.change({ notifySms: true }, home.ali);
  home.clock.time += MINUTE;
  await home.askCode(home.ali, '09350000000');
  await home.add('شیر', home.maryam);
  assert.equal((await home.send('DELETE', '/api/members/2', {})).status, 200);
  assert.deepEqual(home.row(2), { phone: null, phone_verified_at: null, notify_sms: 0 });
  assert.equal(home.sql.prepare('SELECT count(*) AS n FROM codes WHERE payload IS NOT NULL').get()!.n, 0);
  await home.after(HOUR);
  assert.deepEqual(home.news(), []);
});

test('nobody else sees the number, and the log has only its ends', async (t) => {
  const home = await startHome(t);
  const { sms } = home.server();
  sms.failNext(1);
  await home.refused(502, 'sms_not_sent', 'POST', '/api/me/phone', { phone: PHONE }, home.ali);
  home.clock.time += MINUTE;
  // The admin looks for the number of a member.
  await home.askCode(home.ali);
  await home.verify(home.ali);
  await home.change({ notifySms: true }, home.ali);
  await home.add('شیر', home.maryam);
  sms.failNext(1);
  await home.after(5 * MINUTE);
  for (const path of ['/api/state', '/api/history', '/api/session', '/api/invites', '/api/me/notifications']) {
    const text = await (await home.send('GET', path, undefined)).text();
    assert.doesNotMatch(text, /912345|4567/, path);
  }
  const log = home.server().log();
  assert.equal(log.match(/0912\*\*\*4567/g)?.length, 2);
  assert.ok(!log.includes(PHONE) && !log.includes(PHONE.slice(1)));
  assert.ok(!log.includes(CODE));
});

test('the routes are closed without a session', async (t) => {
  const server = await startTestServer(t);
  assert.equal((await server.post('/api/me/phone', { phone: PHONE })).status, 401);
  assert.equal((await server.post('/api/me/phone/verify', { code: CODE })).status, 401);
  assert.equal((await server.request('/api/me/phone', { method: 'DELETE', body: {} })).status, 401);
});

test('codes have five digits', async (t) => {
  const server = await startTestServer(t);
  await server.post('/api/me/phone', { phone: PHONE }, { cookie: await setupHome(server) });
  assert.match((server.sms.attempts[0]!.delivery.payload as CodeSms).CODE, /^\d{5}$/);
});
