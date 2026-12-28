// The real sender against a small server on this machine, in place of sms.ir.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type IncomingHttpHeaders, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type TestContext, test } from 'node:test';
import type { CodeSms, NewsSms } from '../../core/smsText.ts';
import { loadConfig } from '../../server/config.ts';
import { createSmsIrSender } from '../../server/senders/smsir.ts';

const KEY = 'secret-key';
const PHONE = '09123456789';
const SENT = { status: 1, message: 'موفق', data: { messageId: 89545112, cost: 1.0 } };

async function startService(t: TestContext, answer: RequestListener) {
  const requests: { method: string; url: string; headers: IncomingHttpHeaders; body: unknown }[] = [];
  const service = createServer(async (request, response) => {
    const body = JSON.parse(Buffer.concat(await request.toArray()).toString());
    requests.push({ method: request.method!, url: request.url!, headers: request.headers, body });
    answer(request, response);
  });
  t.after(() => {
    service.close();
    service.closeAllConnections();
  });
  await once(service.listen(0, '127.0.0.1'), 'listening');
  // Through the variables, as the real server gets it.
  const { account } = loadConfig({
    SMSIR_API_KEY: KEY,
    SMSIR_TEMPLATE_CODE: '100',
    SMSIR_TEMPLATE_NEWS: '200',
    SMSIR_BASE_URL: `http://127.0.0.1:${(service.address() as AddressInfo).port}`,
  }).sms;
  return {
    requests,
    send: (payload: CodeSms | NewsSms = { CODE: '01234' }, timeoutMs = 5000) =>
      createSmsIrSender(account!, timeoutMs).send({ payload }, PHONE),
    unreachable: () => createSmsIrSender({ ...account!, baseUrl: 'http://127.0.0.1:1' }).send({ payload: { CODE: '1' } }, PHONE),
  };
}

const json = (status: number, body: unknown): RequestListener => (_request, response) =>
  void response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));

test('a code and the news go out with their own templates and the key', async (t) => {
  const service = await startService(t, json(200, SENT));
  assert.deepEqual(await service.send(), { ok: true });
  assert.deepEqual(await service.send({ ADDED: 'شیر، نان', BOUGHT: '-' }), { ok: true });
  const [code, news] = service.requests;
  assert.deepEqual([code!.method, code!.url], ['POST', '/v1/send/verify']);
  assert.equal(code!.headers['x-api-key'], KEY);
  assert.equal(code!.headers['content-type'], 'application/json');
  assert.equal(code!.headers.accept, 'application/json');
  assert.deepEqual(code!.body, { mobile: PHONE, templateId: 100, parameters: [{ name: 'CODE', value: '01234' }] });
  assert.deepEqual(news!.body, {
    mobile: PHONE,
    templateId: 200,
    parameters: [
      { name: 'ADDED', value: 'شیر، نان' },
      { name: 'BOUGHT', value: '-' },
    ],
  });
});

test('every other answer is a kind of failure', async (t) => {
  let answer: RequestListener = () => {};
  const service = await startService(t, (request, response) => answer(request, response));
  for (const [http, status, error] of [
    [200, 102, 'rejected'],
    [200, 0, 'unreachable'],
    [200, '1', 'unreachable'],
    [400, 113, 'rejected'],
    [400, 20, 'unreachable'],
    [401, 10, 'rejected'],
    [429, 20, 'unreachable'],
    [500, 0, 'unreachable'],
    [500, 1, 'unreachable'],
    [201, 1, 'rejected'],
  ] as const) {
    answer = json(http, { status, message: `text about ${PHONE}` });
    const detail = `HTTP ${http}, status ${typeof status === 'number' ? status : null}`;
    assert.deepEqual(await service.send(), { ok: false, error, detail });
  }
  for (const text of ['', '<html>', 'null']) {
    answer = (_request, response) => response.writeHead(200).end(text);
    assert.deepEqual(await service.send(), { ok: false, error: 'unreachable', detail: 'HTTP 200, status null' });
  }
});

test('a redirect does not get the key', async (t) => {
  const service = await startService(t, (_request, response) => response.writeHead(307, { location: '/other' }).end());
  assert.partialDeepStrictEqual(await service.send(), { ok: false, error: 'rejected' });
  assert.equal(service.requests.length, 1);
});

test('no answer in time, half an answer, or no service at all is unreachable', async (t) => {
  let answer: RequestListener = () => {};
  const service = await startService(t, (request, response) => answer(request, response));
  const timedOut = { ok: false, error: 'unreachable', detail: 'TimeoutError' };
  assert.deepEqual(await service.send(undefined, 100), timedOut);
  answer = (_request, response) => void response.writeHead(200).write('{"status":');
  assert.deepEqual(await service.send(undefined, 100), timedOut);
  assert.partialDeepStrictEqual(await service.unreachable(), { ok: false, error: 'unreachable' });
});
