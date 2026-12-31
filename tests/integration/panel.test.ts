import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { type TestContext, test } from 'node:test';
import type { Account, AiStatus, DeviceCode } from '../../core/api.ts';
import type { PanelAccounts, PanelCheck, PanelHomes, PanelLog, PanelSession, PanelSettings, Report } from '../../core/panel.ts';
import { makePanelLink } from '../../server/app.ts';
import { PACKAGE, SECRET, startBazaar } from '../helpers/bazaar.ts';
import { DAY, errorOf, fakeClock, MARYAM, newPhone, PASSWORD, readFiles, setupHome, startTestServer } from '../helpers/server.ts';

const OWNER = 'the password of the owner';

async function start(t: TestContext, options: Parameters<typeof startTestServer>[1] = {}) {
  const clock = fakeClock();
  const server = await startTestServer(t, { clock, ...options });
  const code = server.panelLink!.split('#')[1]!;
  const response = await server.post('/api/panel/setup', { code, password: OWNER });
  assert.equal(response.status, 200, await response.clone().text());
  const cookie = response.headers.getSetCookie()[0]!.split(';')[0]!;
  async function ok<T>(response: Response): Promise<T> {
    assert.equal(response.status, 200, await response.clone().text());
    return (await response.json()) as T;
  }
  return {
    clock,
    server,
    cookie,
    code,
    response,
    get: async <T>(path: string) => ok<T>(await server.request(`/api/panel${path}`, { cookie })),
    post: async <T>(path: string, body: unknown = {}) => ok<T>(await server.post(`/api/panel${path}`, body, { cookie })),
    patch: async (body: unknown) => ok<PanelSettings>(await server.request('/api/panel/settings', { method: 'PATCH', body, cookie })),
  };
}

async function refused(response: Response | Promise<Response>, status: number, error: string) {
  const answer = await response;
  assert.deepEqual([answer.status, (await errorOf(answer)).error], [status, error]);
}

test('the link of the first start sets the password, once; then only the password gets in', async (t) => {
  const { server, code, response, cookie, clock } = await start(t);
  const [, ...attributes] = response.headers.getSetCookie()[0]!.split('; ');
  assert.deepEqual(attributes, ['Path=/api/panel', 'HttpOnly', 'SameSite=Strict', 'Max-Age=43200']);
  await refused(server.post('/api/panel/setup', { code, password: OWNER }), 400, 'invalid_code');
  await refused(server.post('/api/panel/login', { password: 'wrong password' }), 400, 'wrong_password');
  assert.equal((await server.post('/api/panel/login', { password: OWNER })).status, 200);
  const session = async (which?: string) => (await (await server.request('/api/panel/session', which ? { cookie: which } : {})).json()) as PanelSession;
  assert.deepEqual(await session(), { ready: true, signedIn: false });
  assert.deepEqual(await session(cookie), { ready: true, signedIn: true });
  clock.time += 12 * 60 * 60 * 1000;
  assert.deepEqual(await session(cookie), { ready: true, signedIn: false });

  // A forgotten password: a new link from the server, which also ends every session.
  const again = (await server.post('/api/panel/login', { password: OWNER })).headers.getSetCookie()[0]!.split(';')[0]!;
  const link = makePanelLink(server.central, 'x', clock.now()).split('#')[1]!;
  assert.equal((await server.post('/api/panel/setup', { code: link, password: 'another password' })).status, 200);
  assert.equal((await session(again)).signedIn, false);
  await refused(server.post('/api/panel/login', { password: OWNER }), 400, 'wrong_password');
  assert.ok(![code, link, OWNER].some((secret) => server.log().includes(secret)));
});

test('nobody else gets into the panel, not even the admin of a home', async (t) => {
  const { server } = await start(t);
  const maryam = await setupHome(server);
  const routes = [...new Set(server.routes)].filter((route) => / \/api\/panel\//.test(route) && !/^(HEAD|OPTIONS)/.test(route));
  assert.ok(routes.length >= 15, routes.join());
  for (const route of routes) {
    const [method, path] = route.split(' ') as [string, string];
    if (/\/(session|login|setup)$/.test(path)) continue;
    for (const cookie of [undefined, maryam, 'ashpaz_panel=x', maryam.replace('sabad_sid', 'ashpaz_panel')]) {
      const response = await server.request(path.replace(':id', '1'), { method, cookie, body: method === 'GET' ? undefined : {} });
      await refused(response, 401, 'unauthenticated');
    }
  }
});

test('too many wrong passwords lock the panel for a while', async (t) => {
  const { server, clock } = await start(t);
  const tries = await Promise.all(Array.from({ length: 14 }, () => server.post('/api/panel/login', { password: 'wrong password' })));
  assert.equal(tries.filter(({ status }) => status === 400).length, 10);
  await refused(server.post('/api/panel/login', { password: OWNER }), 429, 'too_many_attempts');
  clock.time += 10 * 60 * 1000;
  assert.equal((await server.post('/api/panel/login', { password: OWNER })).status, 200);
});

test('the report counts installs, devices, use and the AI', async (t) => {
  const ai = {
    readWish: async (_: unknown, usage: { tokensIn: number; tokensOut: number }) => {
      usage.tokensIn += 1000;
      usage.tokensOut += 200;
      return { dishes: [], day: null, time: null, unknown: [], note: '' };
    },
  };
  const { server, clock, get, patch } = await start(t, { ai: ai as never });
  const maryam = await setupHome(server);
  await setupHome(server, newPhone(), 'علی');
  const phone = randomUUID();
  const report = (id: string, kind: string, cookie?: string) => server.post('/api/device', { id, kind, version: '1.0.0' }, cookie ? { cookie } : {});
  assert.equal((await report(phone, 'android', maryam)).status, 200);
  await report(phone, 'android');
  await report(randomUUID(), 'web');
  await report(randomUUID(), 'pwa', maryam);
  await refused(report('x', 'android'), 400, 'invalid_request');
  await server.post('/api/ops', { opId: randomUUID(), type: 'add', name: 'شیر' }, { cookie: maryam });
  await server.post('/api/ops', {}, { cookie: maryam });
  for (let i = 0; i < 2; i++) await server.post('/api/plans/ask', { text: 'شام' }, { cookie: maryam });
  await patch({ ai: { priceIn: 1, priceOut: 10 } });

  const today = await get<Report>('/report');
  assert.partialDeepStrictEqual(today, {
    accounts: 2,
    homes: 2,
    members: 2,
    installs: { android: 1, pwa: 1 },
    devices: { all: 3, web: 1 },
    active: { day: 3, week: 3, month: 3 },
    activeHomes: { day: 1, week: 1, month: 1 },
    paying: 0,
    plans: [{ plan: 'free', n: 2 }],
  });
  assert.partialDeepStrictEqual(today.ai, { today: 2, month: 2, failed: 0, tokensIn: 2000, tokensOut: 400, kinds: [{ kind: 'wish', n: 2, failed: 0, tokensIn: 2000, tokensOut: 400 }] });
  assert.equal(today.ai.cost.toFixed(4), '0.0060');
  assert.equal(today.days.names.length, 30);
  assert.deepEqual([today.days.signups, today.days.devices, today.days.installs, today.days.ai].map((counts) => counts.at(-1)), [2, 3, 2, 2]);
  // Only what was really changed counts as use, and the two questions.
  assert.equal(today.days.changes.at(-1), 3);

  clock.time += 8 * DAY;
  await report(phone, 'android', maryam);
  const later = await get<Report>('/report?days=7').catch(() => null);
  assert.equal(later, null, 'the session of the panel is over by now');
});

test('the owner finds accounts and homes, and can help or stop them', async (t) => {
  const { server, get, post } = await start(t);
  const maryam = await setupHome(server);
  await setupHome(server, newPhone(), 'علی', 'خانه‌ی علی');
  const { accounts, hasMore } = await get<PanelAccounts>('/accounts');
  assert.deepEqual([accounts.map(({ name }) => name), hasMore], [['علی', 'مریم'], false]);
  assert.deepEqual((await get<PanelAccounts>(`/accounts?q=${encodeURIComponent('۰۹۱۲۱۱')}`)).accounts.map(({ phone }) => phone), [MARYAM]);
  assert.deepEqual((await get<PanelHomes>(`/homes?q=${MARYAM}`)).homes.map(({ id, members, phones }) => ({ id, members, phones })), [{ id: 1, members: 1, phones: [MARYAM] }]);
  const { id } = accounts[1]!;

  // Somebody has forgotten the password.
  const { code } = await post<DeviceCode>(`/accounts/${id}/code`);
  assert.equal((await server.post('/api/auth/device', { code })).status, 200);

  await post(`/accounts/${id}/block`, { blocked: true });
  assert.equal((await server.request('/api/state', { cookie: maryam })).status, 401);
  await refused(server.post('/api/login', { phone: MARYAM, password: PASSWORD }), 403, 'account_blocked');
  await post(`/accounts/${id}/block`, { blocked: false });
  assert.equal((await server.post('/api/login', { phone: MARYAM, password: PASSWORD })).status, 200);

  await post('/homes/2/plan', { plan: 'pro', days: 30 });
  assert.equal((await get<PanelHomes>('/homes')).homes.find((home) => home.id === 2)!.plan, 'pro');
  const { log } = await get<PanelLog>('/log');
  assert.match(log[0]!.text, /پلن خانه‌ی 2 شد «آشپزباشی» برای 30 روز/);
  assert.ok(log.length >= 5);
});

test('the key and the model of the AI are set in the panel, work at once, and the key never comes back', async (t) => {
  const asked: { key: unknown; model: string }[] = [];
  const service = createServer(async (request, response) => {
    let text = '';
    for await (const chunk of request) text += chunk;
    asked.push({ key: request.headers.authorization, model: JSON.parse(text).model });
    const isRight = request.headers.authorization === 'Bearer aa-right-key-9876';
    response.writeHead(isRight ? 200 : 401, { 'content-type': 'application/json' });
    const content = JSON.stringify({ ok: true, dishes: [], day: null, time: null, unknown: [], note: '' });
    response.end(JSON.stringify(isRight ? { choices: [{ finish_reason: 'stop', message: { content } }], usage: { prompt_tokens: 12, completion_tokens: 3 } } : { error: { message: 'bad key' } }));
  });
  await new Promise<void>((resolve) => service.listen(0, '127.0.0.1', resolve));
  t.after(() => service.close());
  const baseUrl = `http://127.0.0.1:${(service.address() as AddressInfo).port}/v1`;

  const { server, get, patch, post } = await start(t);
  const maryam = await setupHome(server);
  const status = async () => (await (await server.request('/api/ai', { cookie: maryam })).json()) as AiStatus;
  const usual = await get<PanelSettings>('/settings');
  assert.deepEqual([usual.ai.baseUrl, usual.ai.model, usual.ai.keyEnd], ['https://api.avalai.ir/v1', 'gpt-6-luna', null]);
  assert.equal((await status()).configured, false);
  assert.deepEqual(await post<PanelCheck>('/check', { what: 'ai' }), { ok: false, message: 'کلید ثبت نشده است.' });

  await patch({ ai: { baseUrl, apiKey: 'aa-wrong-key-1234', model: 'gpt-6-luna', visionModel: 'gpt-6-luna' } });
  assert.equal((await status()).configured, true);
  const wrong = await post<PanelCheck>('/check', { what: 'ai' });
  assert.ok(!wrong.ok && /HTTP 401/.test(wrong.message));

  const saved = await patch({ ai: { apiKey: 'aa-right-key-9876', model: 'another-model', visionModel: 'another-model' } });
  assert.equal(saved.ai.keyEnd, '9876');
  assert.ok(!JSON.stringify(saved).includes('aa-right'));
  assert.deepEqual(await post<PanelCheck>('/check', { what: 'ai' }), { ok: true });
  assert.equal((await server.post('/api/plans/ask', { text: 'شام' }, { cookie: maryam })).status, 200);
  assert.deepEqual(asked.at(-1), { key: 'Bearer aa-right-key-9876', model: 'another-model' });
  assert.equal((await get<Report>('/report')).ai.tokensIn, 12);
  // The members never see where it goes, and the key does not follow to another service.
  for (const path of ['/api/ai', '/api/account', '/api/state']) {
    const text = await (await server.request(path, { cookie: maryam })).text();
    assert.ok(!/127\.0\.0\.1|aa-|another-model/.test(text), path);
  }
  assert.ok(!server.log().includes('aa-right'));
  assert.equal((await patch({ ai: { baseUrl: 'https://other.example/v1' } })).ai.keyEnd, null);
  assert.ok(readFiles(server.dataDir).length > 0);
});

test('what all homes together may ask in a day has an end too', async (t) => {
  const ai = { readWish: async () => ({ dishes: [], day: null, time: null, unknown: [], note: '' }) };
  const { server, patch } = await start(t, { ai: ai as never });
  const maryam = await setupHome(server);
  const ali = await setupHome(server, newPhone(), 'علی');
  await patch({ ai: { dailyCap: 2 } });
  const ask = (cookie: string) => server.post('/api/plans/ask', { text: 'شام' }, { cookie });
  assert.equal((await ask(maryam)).status, 200);
  assert.equal((await ask(ali)).status, 200);
  await refused(ask(maryam), 503, 'ai_busy');
});

test('the plans and the account at Bazaar are set in the panel', async (t) => {
  const bazaar = await startBazaar();
  t.after(() => bazaar.close());
  const { server, get, patch, post } = await start(t, { bazaarUrl: bazaar.url });
  const maryam = await setupHome(server);
  const offer = { title: 'پایه', aiDaily: 30, productId: 'my.base', price: '۵۹ هزار تومان' };
  await patch({ offers: [{ id: 'free', title: 'رایگان', aiDaily: 3, productId: 'x', price: '' }, { id: 'base', ...offer }] });
  const { plan, offers } = (await (await server.request('/api/account', { cookie: maryam })).json()) as Account;
  assert.deepEqual([plan.aiDaily, plan.productId], [3, null]);
  assert.deepEqual(offers[1], { id: 'base', ...offer });
  assert.equal(offers[2]!.aiDaily, 100);
  const same = await server.request('/api/panel/settings', { method: 'PATCH', body: { offers: [{ id: 'base', ...offer }, { id: 'pro', ...offer }] }, cookie: '' });
  assert.equal(same.status, 401);

  const check = async () => (await post<PanelCheck>('/check', { what: 'bazaar' })).ok;
  assert.equal(await check(), false);
  await patch({ bazaar: { packageName: PACKAGE, apiSecret: 'wrong' } });
  assert.equal(await check(), false);
  assert.equal((await patch({ bazaar: { apiSecret: SECRET } })).bazaar.secretEnd, '1234');
  assert.equal(await check(), true);
  assert.deepEqual((await get<PanelSettings>('/settings')).bazaar, { packageName: PACKAGE, secretEnd: '1234' });
});
