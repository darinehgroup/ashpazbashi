// The real sender against a small server on this machine, in place of a push service.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type IncomingHttpHeaders, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type TestContext, test } from 'node:test';
import { generateVAPIDKeys } from 'web-push';
import { TEST_MESSAGE } from '../../core/pushText.ts';
import type { PushDelivery } from '../../server/db.ts';
import { createWebPushSender } from '../../server/senders/webpush.ts';
import { newSubscription } from '../helpers/server.ts';

const SUBJECT = 'mailto:admin@example.com';
const delivery: PushDelivery = { id: 1, memberId: 1, channel: 'push', kind: 'test', payload: TEST_MESSAGE, attempts: 0 };

async function startService(t: TestContext, answer: RequestListener) {
  const requests: { url: string; headers: IncomingHttpHeaders; body: Buffer }[] = [];
  const service = createServer(async (request, response) => {
    const body = Buffer.concat(await request.toArray());
    requests.push({ url: request.url!, headers: request.headers, body });
    answer(request, response);
  });
  t.after(() => {
    service.close();
    service.closeAllConnections();
  });
  await once(service.listen(0, '127.0.0.1'), 'listening');
  const url = `http://127.0.0.1:${(service.address() as AddressInfo).port}`;
  const { keys } = newSubscription();
  const vapidKeys = generateVAPIDKeys();
  return {
    url,
    requests,
    vapidKeys,
    send: ({ timeoutMs = 5000, endpoint = `${url}/device`, target = {} } = {}) =>
      createWebPushSender(SUBJECT, vapidKeys, timeoutMs).send(delivery, { endpoint, ...keys, ...target }),
  };
}

test('a message goes out encrypted, signed and with its time to live', async (t) => {
  const service = await startService(t, (_request, response) => response.writeHead(201).end());
  assert.deepEqual(await service.send(), { ok: true });
  const [{ headers, body, url }] = service.requests as [(typeof service.requests)[0]];
  assert.equal(url, '/device');
  assert.equal(headers.ttl, '43200');
  assert.equal(headers['content-encoding'], 'aes128gcm');
  assert.equal(headers['content-length'], String(body.length));
  // The salt and key in front, the text with its padding mark, and the tag.
  assert.equal(body.length, 86 + Buffer.byteLength(JSON.stringify(TEST_MESSAGE)) + 1 + 16);
  const [, jwt, key] = headers.authorization!.match(/^vapid t=(.+), k=(.+)$/)!;
  assert.equal(key, service.vapidKeys.publicKey);
  const claims = JSON.parse(Buffer.from(jwt!.split('.')[1]!, 'base64url').toString());
  assert.deepEqual([claims.aud, claims.sub], [service.url, SUBJECT]);
});

test('every other answer is a kind of failure', async (t) => {
  let status = 0;
  const service = await startService(t, (_request, response) => response.writeHead(status).end('secret text'));
  for (const [code, error] of [
    [404, 'gone'],
    [410, 'gone'],
    [400, 'rejected'],
    [403, 'rejected'],
    [413, 'rejected'],
    [429, 'unreachable'],
    [500, 'unreachable'],
    [503, 'unreachable'],
  ] as const) {
    status = code;
    const gone = error === 'gone' ? { gone: true } : {};
    assert.deepEqual(await service.send(), { ok: false, error, detail: `HTTP ${code}`, ...gone });
  }
});

test('a redirect is not followed', async (t) => {
  const service = await startService(t, (_request, response) => response.writeHead(307, { location: '/inside' }).end());
  assert.deepEqual(await service.send(), { ok: false, error: 'rejected', detail: 'HTTP 307' });
  assert.deepEqual(service.requests.map(({ url }) => url), ['/device']);
});

test('no answer in time, or no service at all, is unreachable', async (t) => {
  const service = await startService(t, () => {});
  const timedOut = await service.send({ timeoutMs: 100 });
  assert.deepEqual(timedOut, { ok: false, error: 'unreachable', detail: 'TimeoutError' });
  const refused = await service.send({ endpoint: 'http://127.0.0.1:1/device' });
  assert.partialDeepStrictEqual(refused, { ok: false, error: 'unreachable' });
});

test('keys that cannot encrypt are a refusal, not a crash', async (t) => {
  const service = await startService(t, (_request, response) => response.writeHead(201).end());
  // The right length, but not a point of the curve.
  const result = await service.send({ target: { p256dh: `B${'A'.repeat(86)}` } });
  assert.partialDeepStrictEqual(result, { ok: false, error: 'rejected' });
  assert.equal(service.requests.length, 0);
});
