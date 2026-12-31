import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import type { AiStatus, PlanWish, RecipeDraft, ScanResult } from '../../core/api.ts';
import { type Ai, AiError } from '../../server/ai/ai.ts';
import { createClaude } from '../../server/ai/claude.ts';
import { startKitchen } from '../helpers/kitchen.ts';

const JPEG = { type: 'image/jpeg' as const, data: `/9j/${'A'.repeat(200)}` };

/** An AI that answers with these, and remembers what it was asked. */
function fakeAi(answers: { [Name in keyof Ai]?: Awaited<ReturnType<Ai[Name]>> | AiError }) {
  const asked: unknown[] = [];
  const answer = (name: keyof Ai) => async (input: unknown) => {
    asked.push(input);
    const result = answers[name];
    if (result instanceof AiError) throw result;
    return result;
  };
  return { asked, ai: { readPantry: answer('readPantry'), readWish: answer('readWish'), writeRecipe: answer('writeRecipe') } as Ai };
}

const seen = { amount: null, unit: null, place: null, expiresOn: null, unsure: false };

test('without a key the AI is off, and says so', async (t) => {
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

test('the home has a share for each day, which failures use up too', async (t) => {
  const kitchen = await startKitchen(t, { ai: fakeAi({ readWish: new AiError('busy', 'secret detail') }).ai, aiCap: 2 });
  const ali = kitchen.addMember('علی');
  assert.deepEqual(await kitchen.get<AiStatus>('/api/ai'), { configured: true, left: 2 });
  await assert.rejects(kitchen.post('/api/plans/ask', { text: 'شام' }), /503 ai_busy/);
  await assert.rejects(kitchen.post('/api/plans/ask', { text: 'شام' }, ali), /503 ai_busy/);
  await assert.rejects(kitchen.post('/api/plans/ask', { text: 'شام' }), /429 ai_cap/);
  // Midnight in Tehran.
  kitchen.clock.time += 14 * 60 * 60 * 1000;
  assert.equal((await kitchen.get<AiStatus>('/api/ai')).left, 2);
});

// ---------- The adapter ----------

type Answer = { status?: number; body: unknown };

/** Stands in for the API of Anthropic. */
async function startApi(t: TestContext, answers: Answer[]) {
  const requests: { headers: Record<string, unknown>; body: any }[] = [];
  const api = createServer(async (request, response) => {
    let text = '';
    for await (const chunk of request) text += chunk;
    requests.push({ headers: request.headers, body: JSON.parse(text) });
    const { status = 200, body } = answers.shift()!;
    response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => api.listen(0, '127.0.0.1', resolve));
  t.after(() => api.close());
  const baseURL = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
  return { requests, ai: createClaude({ apiKey: 'sk-test', model: 'claude-haiku-5-5' }, { baseURL, maxRetries: 0, timeoutMs: 2000 }) };
}

const message = (json: unknown, stop = 'end_turn'): Answer => ({
  body: {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'claude-haiku-5-5',
    content: [{ type: 'thinking', thinking: '', signature: 'x' }, { type: 'text', text: typeof json === 'string' ? json : JSON.stringify(json) }],
    stop_reason: stop,
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1 },
  },
});

test('the adapter sends the photos and the names, and reads the answer after the thinking', async (t) => {
  const item = { ...seen, name: 'شیر' };
  const { ai, requests } = await startApi(t, [message({ items: [item] })]);
  assert.deepEqual(await ai.readPantry({ images: [JPEG], known: ['شیر'], today: '2027-01-09' }), [item]);
  const { headers, body } = requests[0]!;
  assert.equal(headers.authorization, 'Bearer sk-test');
  assert.equal(body.model, 'claude-haiku-5-5');
  assert.deepEqual([body.output_config.effort, body.output_config.format.type], ['medium', 'json_schema']);
  // Haiku 5.5 refuses these.
  for (const name of ['temperature', 'top_p', 'thinking']) assert.ok(!(name in body), name);
  const [image, text] = body.messages[0].content;
  assert.deepEqual(image, { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: JPEG.data } });
  assert.match(text.text, /2027-01-09[\s\S]*شیر/);
});

test('the adapter tells apart why there is no answer', async (t) => {
  const error = (status: number, type: string, text = 'x'): Answer => ({ status, body: { type: 'error', error: { type, message: text } } });
  const cases: [Answer, string][] = [
    [error(401, 'authentication_error'), 'account'],
    [error(400, 'invalid_request_error', 'Your credit balance is too low'), 'account'],
    [error(400, 'invalid_request_error', 'Could not process image'), 'unreadable'],
    [error(404, 'not_found_error'), 'account'],
    [error(429, 'rate_limit_error'), 'busy'],
    [error(529, 'overloaded_error'), 'busy'],
    [error(500, 'api_error'), 'unreachable'],
    [message('', 'refusal'), 'refused'],
    [message('{"items": [', 'max_tokens'), 'unreadable'],
    [message({ items: [] }, 'schema_enforcement_failed'), 'unreadable'],
    [message('not json'), 'unreadable'],
    [message({ dishes: 1 }), 'unreadable'],
  ];
  const { ai } = await startApi(t, cases.map(([answer]) => answer));
  for (const [answer, reason] of cases) {
    await assert.rejects(ai.writeRecipe({ text: 'x' }), (problem) => problem instanceof AiError && problem.reason === reason, JSON.stringify(answer.body));
  }
  const nobody = createClaude({ apiKey: 'sk-test', model: 'claude-haiku-5-5' }, { baseURL: 'http://127.0.0.1:1', maxRetries: 0 });
  await assert.rejects(nobody.writeRecipe({ text: 'x' }), (problem) => problem instanceof AiError && problem.reason === 'unreachable');
});
