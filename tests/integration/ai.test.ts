import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import type { AiStatus, PlanWish, RecipeDraft, ScanResult } from '../../core/api.ts';
import { type Ai, AiError } from '../../server/ai/ai.ts';
import { createChatAi } from '../../server/ai/chat.ts';
import { startKitchen } from '../helpers/kitchen.ts';
import { errorOf } from '../helpers/server.ts';

const JPEG = { type: 'image/jpeg' as const, data: `/9j/${'A'.repeat(200)}` };

/** An AI that answers with these, and remembers what it was asked. */
type Questions = Omit<Ai, 'host' | 'check'>;
function fakeAi(answers: { [Name in keyof Questions]?: Awaited<ReturnType<Questions[Name]>> | AiError }) {
  const asked: unknown[] = [];
  const answer = (name: keyof Questions) => async (input: unknown) => {
    asked.push(input);
    const result = answers[name];
    if (result instanceof AiError) throw result;
    return result;
  };
  return { asked, ai: { host: 'ai.example.com', readPantry: answer('readPantry'), readWish: answer('readWish'), writeRecipe: answer('writeRecipe') } as Ai };
}

const seen = { amount: null, unit: null, place: null, expiresOn: null, unsure: false };

test('without a service the AI is off, and says so', async (t) => {
  const kitchen = await startKitchen(t);
  assert.deepEqual(await kitchen.get<AiStatus>('/api/ai'), { configured: false, left: 0 });
  await assert.rejects(kitchen.post('/api/plans/ask', { text: 'فردا ناهار' }), /409 ai_not_configured/);
});

test('a photo becomes a proposal that is checked and stores nothing', async (t) => {
  const { ai, asked } = fakeAi({
    readPantry: [
      { ...seen, name: 'شير', amount: 2, unit: 'l', place: 'cabinet', expiresOn: '2027-01-20' },
      { ...seen, name: 'مرغ', amount: 1.23456, unit: 'kg', place: 'freezer', expiresOn: '1405-01-01', unsure: true },
      { ...seen, name: 'اسکاچ', amount: 3, unit: null },
      { ...seen, name: '   ' },
    ],
  });
  const kitchen = await startKitchen(t, { ai });
  await kitchen.op({ type: 'add', name: 'شیر' });
  const { entries } = await kitchen.post<ScanResult>('/api/pantry/scan', { images: [JPEG] });
  assert.deepEqual(entries, [
    { name: 'شیر', place: 'fridge', amount: 2, unit: 'l', expiresOn: '2027-01-20', unsure: false, guessed: false, listed: true },
    { name: 'مرغ', place: 'freezer', amount: 1.23, unit: 'kg', expiresOn: '2027-09-06', unsure: true, guessed: true, listed: false },
    { name: 'اسکاچ', place: 'cabinet', amount: null, unit: null, expiresOn: null, unsure: false, guessed: false, listed: false },
  ]);
  assert.deepEqual(asked, [{ images: [JPEG], known: ['شیر'], today: '2027-01-09' }]);
  assert.equal(await kitchen.item('مرغ'), undefined);
});

test('only pictures are taken, at most four', async (t) => {
  const kitchen = await startKitchen(t, { ai: fakeAi({ readPantry: [] }).ai });
  for (const images of [[], Array(5).fill(JPEG), [{ ...JPEG, type: 'image/png' }], [{ ...JPEG, data: 'x' }], [{ ...JPEG, type: 'text/html' }]]) {
    await assert.rejects(kitchen.post('/api/pantry/scan', { images }), /400 invalid_request/);
  }
  const big = { ...JPEG, data: `/9j/${'A'.repeat(3_000_000)}` };
  assert.deepEqual(await kitchen.post<ScanResult>('/api/pantry/scan', { images: [big, big] }), { entries: [] });
  // Not over the network: the server refuses before all of it has been sent, and the sender may then only see a reset.
  const refused = await kitchen.server.app.inject({
    method: 'POST',
    url: '/api/pantry/scan',
    headers: { host: 'localhost', origin: 'http://localhost', cookie: kitchen.maryam },
    payload: { images: [big, big, big] },
  });
  assert.deepEqual([refused.statusCode, refused.json().error], [413, 'body_too_large']);
});

test('trouble with the account of the owner is not told to the members', async (t) => {
  const refusal = new AiError('account', 'the key sk-1 is wrong');
  const kitchen = await startKitchen(t, { ai: fakeAi({ readPantry: refusal, readWish: refusal }).ai });
  const say = async (path: string, body: object) => (await errorOf(await kitchen.server.request(path, { method: 'POST', body, cookie: kitchen.maryam }))).message;
  assert.equal(await say('/api/pantry/scan', { images: [JPEG] }), 'هوش مصنوعی الان در دسترس نیست؛ کمی بعد دوباره امتحان کنید.');
  assert.doesNotMatch(await say('/api/plans/ask', { text: 'شام' }), /کلید|sk-1/);
  // The owner reads it in the log.
  assert.match(kitchen.server.log(), /the AI did not help/);
});

test('a sentence becomes dishes, a day and a time', async (t) => {
  const { ai, asked } = fakeAi({
    readWish: {
      dishes: [{ recipeId: 'gheymeh', servings: 6 }, { recipeId: 'chelo', servings: null }, { recipeId: 'gheymeh', servings: 2 }, { recipeId: 'made-up', servings: 4 }],
      day: '2027-01-10',
      time: '25:00',
      unknown: ['سوشی'],
      note: ' خوب است ',
    },
  });
  const kitchen = await startKitchen(t, { ai });
  assert.deepEqual(await kitchen.post<PlanWish>('/api/plans/ask', { text: 'فردا ناهار قیمه برای ۶ نفر' }), {
    dishes: [
      { recipeId: 'gheymeh', name: 'قیمه', servings: 6 },
      { recipeId: 'chelo', name: 'چلوی زعفرانی', servings: 4 },
    ],
    day: '2027-01-10',
    time: null,
    unknown: ['سوشی'],
    note: 'خوب است',
  });
  assert.equal((asked[0] as { now: string }).now, '2027-01-09 10:00 (Saturday)');
});

test('a written recipe must pass the checks for every recipe', async (t) => {
  const step = { id: 'a', kind: 'hands' as const, minutes: 10, text: 'بپزید.', after: [], part: '', uses: ['نان'], oven: false };
  const recipe = {
    name: 'نان و پنیر', about: '', cuisine: 'iranian' as const, style: 'traditional' as const, course: 'breakfast' as const, tastes: [], protein: 'none' as const,
    level: 'easy' as const, serves: 2, keeps: { fridge: 0, freezer: 0 }, waits: 0, needs: [{ name: 'نان', amount: 1, unit: 'piece' as const, optional: false }], steps: [step],
  };
  const good = await startKitchen(t, { ai: fakeAi({ writeRecipe: recipe }).ai });
  const draft = await good.post<RecipeDraft>('/api/recipes/write', { text: 'نان و پنیر' });
  assert.equal(draft.recipe.name, 'نان و پنیر');
  // As it is, it can be stored.
  await good.post('/api/recipes', draft.recipe);
  const bad = await startKitchen(t, { ai: fakeAi({ writeRecipe: { ...recipe, steps: [{ ...step, after: ['b'] }] } }).ai });
  await assert.rejects(bad.post('/api/recipes/write', { text: 'نان و پنیر' }), /502 ai_unreadable/);
});

test('the home has a share for each day; what goes wrong at the service does not use it up', async (t) => {
  const answers: { readWish: AiError } = { readWish: new AiError('refused', 'secret detail') };
  const kitchen = await startKitchen(t, { ai: fakeAi(answers).ai, aiCap: 2 });
  const ali = kitchen.addMember('علی');
  const ask = (cookie?: string) => kitchen.post('/api/plans/ask', { text: 'شام' }, cookie);
  assert.deepEqual(await kitchen.get<AiStatus>('/api/ai'), { configured: true, left: 2 });
  await assert.rejects(ask(), /422 ai_refused/);
  for (const reason of ['busy', 'unreachable', 'account'] as const) {
    answers.readWish = new AiError(reason, 'x');
    await assert.rejects(ask(), new RegExp(`ai_${reason}`));
  }
  assert.equal((await kitchen.get<AiStatus>('/api/ai')).left, 1);
  answers.readWish = new AiError('unreadable', 'x');
  await assert.rejects(ask(ali), /502 ai_unreadable/);
  await assert.rejects(ask(), /429 ai_cap/);
  // Midnight in Tehran.
  kitchen.clock.time += 14 * 60 * 60 * 1000;
  assert.equal((await kitchen.get<AiStatus>('/api/ai')).left, 2);
});

test('requests at the same time cannot pass the share', async (t) => {
  const ai = { readWish: async () => ({ dishes: [], day: null, time: null, unknown: [], note: '' }) } as unknown as Ai;
  const kitchen = await startKitchen(t, { ai, aiCap: 2 });
  const answers = await Promise.allSettled(Array.from({ length: 6 }, () => kitchen.post('/api/plans/ask', { text: 'شام' })));
  assert.equal(answers.filter(({ status }) => status === 'fulfilled').length, 2);
});

// ---------- The adapter ----------

type Answer = { status?: number; body: unknown };

/** Stands in for a service that speaks the format of OpenAI. */
async function startService(t: TestContext, answers: Answer[], { apiKey = 'sk-test' as string | null, timeoutMs = 2000 } = {}) {
  const requests: { url: string; headers: Record<string, unknown>; body: any }[] = [];
  const service = createServer(async (request, response) => {
    let text = '';
    for await (const chunk of request) text += chunk;
    requests.push({ url: request.url!, headers: request.headers, body: JSON.parse(text) });
    const answer = answers.shift();
    // Without one it keeps the program waiting.
    if (!answer) return;
    const { status = 200, body } = answer;
    response.writeHead(status, { 'content-type': 'application/json', location: '/elsewhere' }).end(typeof body === 'string' ? body : JSON.stringify(body));
  });
  await new Promise<void>((resolve) => service.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    service.closeAllConnections();
    service.close();
  });
  const host = `127.0.0.1:${(service.address() as AddressInfo).port}`;
  return { requests, host, ai: createChatAi({ baseUrl: `http://${host}/v1`, apiKey, model: 'words', visionModel: 'maker/eyes:free' }, timeoutMs) };
}

const written = (content: unknown, choice: object = {}, message: object = {}): Answer => ({
  body: { id: '1', object: 'chat.completion', choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: typeof content === 'object' && !Array.isArray(content) ? JSON.stringify(content) : content, ...message }, ...choice }] },
});
const refused = (status: number, error: unknown = { message: 'x' }): Answer => ({ status, body: { error } });
const milk = { ...seen, name: 'شیر' };
const scan = { images: [JPEG], known: ['شیر'], today: '2027-01-09' };

test('the adapter asks the chosen model at the chosen address, with the photos and the shape of the answer', async (t) => {
  const { ai, requests, host } = await startService(t, [written({ items: [milk] })]);
  assert.equal(ai.host, host);
  assert.deepEqual(await ai.readPantry(scan), [milk]);
  const [{ url, headers, body }] = requests as [(typeof requests)[number]];
  assert.equal(url, '/v1/chat/completions');
  assert.equal(headers.authorization, 'Bearer sk-test');
  assert.equal(body.model, 'maker/eyes:free');
  const [system, user] = body.messages;
  assert.deepEqual([system.role, user.role], ['system', 'user']);
  assert.match(system.content, /JSON Schema/);
  assert.deepEqual(user.content[0], { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${JPEG.data}` } });
  assert.match(user.content[1].text, /2027-01-09[^]*شیر/);
  // Some models refuse these.
  for (const name of ['temperature', 'top_p', 'max_tokens', 'n']) assert.ok(!(name in body), name);
});

test('the shapes that are asked for keep to what strict services accept', async (t) => {
  const { ai, requests } = await startService(t, [written('x'), written('x'), written('x')]);
  await assert.rejects(ai.readPantry(scan));
  await assert.rejects(ai.readWish({ text: 'x', recipes: [], now: 'x' }));
  await assert.rejects(ai.writeRecipe({ text: 'x' }));
  const known = new Set(['type', 'properties', 'required', 'additionalProperties', 'items', 'anyOf', 'enum']);
  function check(schema: any) {
    for (const keyword of Object.keys(schema)) assert.ok(known.has(keyword), keyword);
    if (schema.type === 'object') {
      assert.equal(schema.additionalProperties, false);
      assert.deepEqual(schema.required, Object.keys(schema.properties));
      Object.values(schema.properties).forEach(check);
    }
    if (schema.items) check(schema.items);
    schema.anyOf?.forEach(check);
  }
  for (const { body } of requests) {
    assert.equal(body.response_format.type, 'json_schema');
    assert.equal(body.response_format.json_schema.strict, true);
    check(body.response_format.json_schema.schema);
  }
  assert.deepEqual(requests.map(({ body }) => body.model), ['maker/eyes:free', 'words', 'words']);
});

test('a model that does not know the extra fields is asked again without them, and from then on only so', async (t) => {
  const plain = ['model', 'messages'];
  const exact = [...plain, 'max_completion_tokens', 'response_format'];
  for (const status of [400, 404, 422]) {
    const { ai, requests } = await startService(t, [refused(status), written({ items: [milk] }), written({ items: [] }), written({ dishes: [] })]);
    assert.deepEqual(await ai.readPantry(scan), [milk]);
    assert.deepEqual(await ai.readPantry(scan), []);
    await ai.readWish({ text: 'x', recipes: [], now: 'x' });
    // The last one goes to the other model.
    assert.deepEqual(requests.map(({ body }) => Object.keys(body)), [exact, plain, plain, exact]);
  }
});

test('a model at home needs no key', async (t) => {
  const { ai, requests } = await startService(t, [written({ items: [] })], { apiKey: null });
  await ai.readPantry(scan);
  assert.ok(!('authorization' in requests[0]!.headers));
});

test('the answer is found among other words, and small things may be missing or wrong', async (t) => {
  const json = JSON.stringify({ items: [{ name: 'شیر' }, { name: 'تخم‌مرغ', amount: '۶', unit: 'box', place: 'fridge' }] });
  const items = [milk, { ...seen, name: 'تخم‌مرغ', place: 'fridge' }];
  const answers = [
    json,
    `\`\`\`json\n${json}\n\`\`\``,
    `<think>Maybe {"items": []}?</think>\nHere it is:\n${json}\nAnything else?`,
    [{ type: 'thinking', thinking: 'x' }, { type: 'text', text: json }],
  ];
  const { ai } = await startService(t, answers.map((answer) => written(answer)));
  for (const answer of answers) assert.deepEqual(await ai.readPantry(scan), items, JSON.stringify(answer));
});

test('a recipe without what decides the timing is not repaired', async (t) => {
  const step = { id: 'a', kind: 'hands', minutes: 5, text: 'x', after: [] };
  const recipe = { name: 'x', cuisine: 'iranian', style: 'modern', course: 'main', protein: 'none', level: 'easy', serves: 2, keeps: { fridge: 0, freezer: 0 }, needs: [{ name: 'نان' }], steps: [step] };
  const { after: _, ...loose } = step;
  const { ai } = await startService(t, [written(recipe), written({ ...recipe, steps: [loose] })]);
  const { waits, tastes, needs, steps } = await ai.writeRecipe({ text: 'x' });
  assert.deepEqual([waits, tastes, needs, steps], [0, [], [{ name: 'نان', amount: null, unit: null, optional: false }], [{ ...step, part: '', uses: [], oven: false }]]);
  await assert.rejects(ai.writeRecipe({ text: 'x' }), (problem) => problem instanceof AiError && problem.reason === 'unreadable');
});

test('the adapter tells apart why there is no answer', async (t) => {
  const cases: [string, Answer[], string][] = [
    ['a wrong key', [refused(401, { message: 'Incorrect API key', type: 'invalid_request_error', code: 'invalid_api_key' })], 'account'],
    ['no credit', [refused(402, { code: 402, message: 'Insufficient credits' })], 'account'],
    ['no credit, as OpenAI says it', [refused(429, { message: 'x', type: 'insufficient_quota', code: 'insufficient_quota' })], 'account'],
    ['an unknown model', [refused(404), refused(404)], 'account'],
    ['a model that sees no photos', [refused(400), refused(400)], 'account'],
    ['an address that sends on', [{ status: 301, body: '' }], 'account'],
    ['a page instead of an answer', [{ body: '<html></html>' }], 'account'],
    ['too many requests', [refused(429)], 'busy'],
    ['an overloaded service', [refused(503)], 'busy'],
    ['a broken service', [{ status: 502, body: 'Bad gateway' }], 'unreachable'],
    ['trouble inside a good answer', [{ body: { error: { code: 502, message: 'x' } } }], 'unreachable'],
    ['the same with too many requests', [{ body: { error: { code: 429, message: 'x' } } }], 'busy'],
    ['a refusal in words', [written(null, {}, { refusal: 'No.' })], 'refused'],
    ['a refusal of a filter', [written('', { finish_reason: 'content_filter' })], 'refused'],
    ['an answer that is cut off', [written('{"items": [', { finish_reason: 'length' })], 'unreadable'],
    ['no JSON', [written('not json')], 'unreadable'],
    ['nothing', [written(null)], 'unreadable'],
    ['another shape', [written({ dishes: 1 })], 'unreadable'],
  ];
  for (const [what, answers, reason] of cases) {
    const { ai, requests } = await startService(t, [...answers]);
    await assert.rejects(ai.readPantry(scan), (problem) => problem instanceof AiError && problem.reason === reason, what);
    assert.equal(requests.length, answers.length, what);
  }
  const silent = await startService(t, [], { timeoutMs: 200 });
  await assert.rejects(silent.ai.readPantry(scan), (problem) => problem instanceof AiError && problem.reason === 'unreachable');
  const nobody = createChatAi({ baseUrl: 'http://127.0.0.1:1', apiKey: null, model: 'x', visionModel: 'x' });
  await assert.rejects(nobody.readPantry(scan), (problem) => problem instanceof AiError && problem.reason === 'unreachable');
});

test('the log says what the service said, without the key', async (t) => {
  const { ai } = await startService(t, [refused(401, { message: 'Wrong key sk-test for this project', code: 'bad_key' }), { status: 403, body: '{"detail":"sk-test is blocked"}' }]);
  await assert.rejects(ai.readPantry(scan), { message: 'HTTP 401, bad_key: Wrong key … for this project' });
  await assert.rejects(ai.readPantry(scan), { message: 'HTTP 403, unknown: {"detail":"… is blocked"}' });
});
