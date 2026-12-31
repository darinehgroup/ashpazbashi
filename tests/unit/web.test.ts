import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import { HOME_NAME_MAX, MEMBER_NAME_MAX } from '../../core/text.ts';
import { call, onUnauthorized, send, TIMEOUT_MS } from '../../web/src/api.ts';
import { nameError } from '../../web/src/names.ts';
import { isUnreachable } from '../../web/src/net.ts';
import { cookRecipePath, newPlanPath, parseRoute, placeOf } from '../../web/src/route.ts';

test('routes come from the hash', () => {
  assert.deepEqual(parseRoute(''), { name: 'today' });
  assert.deepEqual(parseRoute('#/'), { name: 'today' });
  assert.deepEqual(parseRoute('#/shop'), { name: 'shop' });
  assert.deepEqual(parseRoute('#/home'), { name: 'home' });
  assert.deepEqual(parseRoute('#/more'), { name: 'more' });
  assert.deepEqual(parseRoute('#/more/history'), { name: 'history' });
  assert.deepEqual(parseRoute('#/setup/AB-CD'), { name: 'setup', code: 'AB-CD' });
  assert.deepEqual(parseRoute('#/setup/'), { name: 'setup', code: '' });
  assert.deepEqual(parseRoute('#/nothing'), { name: 'today' });
  assert.deepEqual(parseRoute('#/join/AB-CD'), { name: 'join', code: 'AB-CD' });
  assert.deepEqual(parseRoute('#/more/members'), { name: 'members' });
  assert.deepEqual(parseRoute('#/more/device'), { name: 'device' });
  assert.deepEqual(parseRoute('#/more/install'), { name: 'install' });
  assert.deepEqual(parseRoute('#/more/members/12'), { name: 'member-code', id: 12 });
  assert.deepEqual(parseRoute('#/more/members/x'), { name: 'today' });
  assert.deepEqual(parseRoute('#/more/keys'), { name: 'keys' });
});

test('the pages of the pantry and the kitchen have addresses too', () => {
  assert.deepEqual(parseRoute('#/cook'), { name: 'cook' });
  assert.deepEqual(parseRoute('#/home/add'), { name: 'put-away' });
  assert.deepEqual(parseRoute('#/home/item/3'), { name: 'item', id: 3 });
  assert.deepEqual(parseRoute('#/home/item/3/edit'), { name: 'today' });
  assert.deepEqual(parseRoute('#/cook/recipe/home-12'), { name: 'recipe', id: 'home-12' });
  assert.deepEqual(parseRoute('#/cook/recipe/<img>'), { name: 'today' });
  assert.deepEqual(parseRoute('#/cook/plan/7'), { name: 'plan', id: 7 });
  assert.deepEqual(parseRoute('#/cook/plan/7/edit'), { name: 'edit-plan', id: 7 });
  assert.deepEqual(parseRoute('#/cook/plan/7/start'), { name: 'cook-plan', id: 7 });
  assert.deepEqual(parseRoute('#/cook/recipe/chelo/start'), { name: 'cook-recipe', id: 'chelo', servings: null });
  assert.deepEqual(parseRoute(cookRecipePath('chelo', 6)), { name: 'cook-recipe', id: 'chelo', servings: 6 });
  assert.deepEqual(parseRoute('#/cook/recipe/chelo/start?for=x'), { name: 'today' });
  assert.deepEqual(parseRoute('#constructor'), { name: 'today' });
});

test('a new plan stays in its address, and only what makes sense is read from it', () => {
  const draft = { dishes: [{ recipeId: 'chelo', servings: 4 }, { recipeId: 'home-3', servings: 12 }], day: '2027-01-02', time: '20:00' };
  const path = newPlanPath(draft);
  assert.equal(path, '#/cook/new?dishes=chelo.4,home-3.12&day=2027-01-02&time=20:00');
  assert.deepEqual(parseRoute(path), { name: 'new-plan', draft });
  const empty = { name: 'new-plan', draft: { dishes: [], day: null, time: null } };
  assert.deepEqual(parseRoute(newPlanPath()), empty);
  assert.deepEqual(parseRoute('#/cook/new?dishes=chelo.0,<b>.2,x&day=2027-02-30&time=25:00'), empty);
});

test('every page knows its tab and its way back', () => {
  const place = (hash: string) => placeOf(parseRoute(hash) as Parameters<typeof placeOf>[0]);
  assert.deepEqual(place('#/cook'), { tab: 'cook', back: null });
  assert.equal(place('#/home/item/3').back?.href, '#/home');
  assert.equal(place('#/cook/plan/7').back?.href, '#/cook');
  assert.equal(place('#/cook/plan/7/edit').back?.href, '#/cook/plan/7');
  assert.equal(place('#/more/members/2').back?.href, '#/more/members');
  assert.deepEqual([place('#/more/keys').tab, place('#/more/keys').back?.href], [null, '#/more']);
  assert.deepEqual(place('#/more').back, { href: '#/', label: 'بازگشت به امروز' });
  assert.equal(place('#/cook/plan/7/start').back?.href, '#/cook/plan/7');
  assert.equal(place('#/cook/recipe/chelo/start').back?.href, '#/cook/recipe/chelo');
});

test('names are checked with the limits of the server', () => {
  assert.equal(nameError('homeName', 'ا'.repeat(HOME_NAME_MAX)), '');
  assert.equal(nameError('memberName', `  ${'ا'.repeat(MEMBER_NAME_MAX)}  `), '');
  assert.equal(nameError('homeName', '  '), 'نام خانه را بنویسید.');
  assert.equal(nameError('memberName', '\u200c'), 'نام خود را بنویسید.');
  assert.equal(nameError('memberName', '\u0640'), 'نام خود را بنویسید.');
  assert.equal(nameError('homeName', 'ا'.repeat(HOME_NAME_MAX + 1)), 'نام خانه باید ۴۰ نویسه یا کمتر باشد.');
  assert.equal(nameError('memberName', 'ا'.repeat(MEMBER_NAME_MAX + 1)), 'نام شما باید ۳۰ نویسه یا کمتر باشد.');
});

/** Replaces fetch with one that gives this answer, and returns what was asked. */
function answer(t: TestContext, response: () => Response) {
  return t.mock.method(globalThis, 'fetch', async (_path: string, _init: RequestInit) => response());
}

test('the API layer sends JSON to our own origin with a time limit', async (t) => {
  const timeout = t.mock.method(AbortSignal, 'timeout');
  const fetched = answer(t, () => Response.json({ ok: true }));
  assert.deepEqual(await call('/api/logout', {}), { ok: true, data: { ok: true } });
  const [path, init] = fetched.mock.calls[0]!.arguments as unknown as [string, RequestInit];
  assert.equal(path, '/api/logout');
  assert.equal(init.method, 'POST');
  assert.equal(init.credentials, 'same-origin');
  assert.equal(init.body, '{}');
  assert.deepEqual(init.headers, { 'content-type': 'application/json' });
  assert.ok(init.signal);
  assert.equal(TIMEOUT_MS, 8000);
  assert.deepEqual(timeout.mock.calls[0]!.arguments, [8000]);
});

test('a deletion is sent as DELETE, with the JSON body the server asks for', async (t) => {
  const fetched = answer(t, () => Response.json({ ok: true }));
  await call('/api/invites/1', {}, 'DELETE');
  const [, init] = fetched.mock.calls[0]!.arguments as unknown as [string, RequestInit];
  assert.equal(init.method, 'DELETE');
  assert.equal(init.body, '{}');
});

test('errors become {error, message}, and every 401 is reported', async (t) => {
  let reported = 0;
  onUnauthorized(() => reported++);
  t.after(() => onUnauthorized(() => {}));

  answer(t, () => Response.json({ error: 'unauthenticated', message: 'وارد نشده‌اید.', setupNeeded: false }, { status: 401 }));
  const expected = { ok: false, failure: { status: 401, error: 'unauthenticated', message: 'وارد نشده‌اید.', setupNeeded: false } };
  assert.deepEqual(await send('/api/session'), expected);
  assert.equal(reported, 0);
  assert.deepEqual(await call('/api/anything'), expected);
  assert.equal(reported, 1);

  answer(t, () => Response.json({ error: 'too_many_attempts', message: 'زیاد' }, { status: 429, headers: { 'retry-after': '90' } }));
  const limited = await call('/api/setup', {});
  assert.ok(!limited.ok && limited.failure.retryAfter === 90);

  // A proxy's own error page.
  answer(t, () => new Response('<html>Bad gateway</html>', { status: 502 }));
  const broken = await call('/api/session');
  assert.ok(!broken.ok && broken.failure.status === 502 && broken.failure.error === 'server_error');

  answer(t, () => {
    throw new TypeError('fetch failed');
  });
  assert.deepEqual(await call('/api/session'), {
    ok: false,
    failure: { status: 0, error: 'network', message: 'اتصال برقرار نشد' },
  });
});

test('a 502 of our own server, after an SMS that was not sent, is not a lost connection', async (t) => {
  answer(t, () => Response.json({ error: 'sms_not_sent', message: 'پیامک فرستاده نشد' }, { status: 502 }));
  const result = await call('/api/me/phone', { phone: '09123456789' });
  assert.ok(!result.ok && result.failure.error === 'sms_not_sent');
  assert.equal(isUnreachable(), false);
});

test('with the etag of the state, "nothing changed" is an answer and not an error', async (t) => {
  const fetched = answer(t, () => new Response(null, { status: 304 }));
  assert.deepEqual(await call('/api/state', undefined, undefined, '"3"'), { ok: true, data: null });
  const [, init] = fetched.mock.calls[0]!.arguments as unknown as [string, RequestInit];
  assert.deepEqual(init.headers, { 'if-none-match': '"3"' });
});
