import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { APP_ORIGIN, errorOf, fakeClock, setupHome, startTestServer, tempDir, type TestServer } from '../helpers/server.ts';

const wrongCode = { kind: 'invite', code: 'AAAA-AAAA-AAAA' };

function assertSecurityHeaders(response: Response) {
  assert.equal(
    response.headers.get('content-security-policy'),
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; " +
      "connect-src 'self'; worker-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  );
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
}

/** Sends one request exactly as written; fetch would normalise the address and add a Host. */
function rawRequest(server: TestServer, request: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const { hostname, port } = new URL(server.url);
    const socket = connect(Number(port), hostname, () => socket.write(request));
    let data = '';
    socket.on('data', (chunk) => (data += chunk));
    socket.on('end', () => resolve(data));
    socket.on('error', reject);
  });
}

function rawGet(server: TestServer, path: string) {
  return rawRequest(server, `GET ${path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n`);
}

test('every /api route is closed by default', async (t) => {
  const server = await startTestServer(t);
  assert.deepEqual(await (await server.request('/api/health')).json(), { ok: true });
  for (const path of ['/api', '/api/', '/api/unknown', '/api/signup', '/api/logout', '/api/health/x']) {
    const response = await server.request(path);
    assert.equal(response.status, 401, path);
    assert.equal((await errorOf(response)).error, 'unauthenticated');
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
  for (const path of ['/api/unknown', '/api/logout', '/api/health']) {
    assert.equal((await server.post(path)).status, 401, path);
  }
  for (const path of ['/%61pi/unknown', '/api%2Funknown', '/api/../api/unknown', '/api//health']) {
    assert.doesNotMatch(await rawGet(server, path), /^HTTP\/1.1 200/, path);
  }

  const cookie = await setupHome(server);
  const unknown = await server.request('/api/unknown', { cookie });
  assert.equal(unknown.status, 404);
  assert.equal((await errorOf(unknown)).error, 'not_found');
});

test('a change without our own Origin is refused', async (t) => {
  const server = await startTestServer(t);
  for (const origin of [undefined, 'null', 'http://evil.example', server.url.replace('http:', 'https:')]) {
    const response = await server.post('/api/codes/check', wrongCode, { headers: { origin } });
    assert.equal(response.status, 403, origin);
    assert.equal((await errorOf(response)).error, 'bad_origin');
  }
  assert.equal((await server.request('/api/health', { method: 'DELETE', headers: { origin: undefined } })).status, 403);
});

test('a change without a Host has no origin of ours to match', async (t) => {
  const server = await startTestServer(t);
  const body = JSON.stringify(wrongCode);
  for (const [host, origin] of [['', 'http://undefined'], ['', 'http://'], ['Host:\r\n', 'http://']]) {
    const answer = await rawRequest(
      server,
      `POST /api/codes/check HTTP/1.0\r\n${host}Origin: ${origin}\r\n` +
        `Content-Type: application/json\r\nContent-Length: ${body.length}\r\n\r\n${body}`,
    );
    assert.match(answer, /^HTTP\/1\.1 403 [^]*bad_origin/, `${host}${origin}`);
  }
});

test('with PUBLIC_URL only its origin is accepted', async (t) => {
  const server = await startTestServer(t, { publicUrl: 'https://sabad.example.com' });
  assert.ok(server.panelLink?.startsWith('https://sabad.example.com/panel/#'));
  assert.equal((await server.post('/api/codes/check', wrongCode)).status, 200);
  const other = await server.post('/api/codes/check', wrongCode, { headers: { origin: server.url } });
  assert.equal(other.status, 403);
  assert.equal(other.headers.get('strict-transport-security'), 'max-age=31536000');
});

test('a body must be JSON, valid and at most 16 KB', async (t) => {
  const server = await startTestServer(t);
  const send = (body: string, type?: string) =>
    server.post('/api/codes/check', body, { headers: { 'content-type': type } });
  const text = JSON.stringify(wrongCode);
  assert.equal((await send(text, 'text/plain')).status, 415);
  assert.equal((await send(text, 'application/x-www-form-urlencoded')).status, 415);
  assert.equal((await send(text, 'application/jsonx')).status, 415);
  assert.equal((await send(text, 'application/json; charset=utf-8')).status, 200);
  assert.equal((await send('{', 'application/json')).status, 400);
  assert.equal((await send('{"kind":"phone","code":"x"}', 'application/json')).status, 400);
  const large = await send(JSON.stringify({ kind: 'invite', code: 'x'.repeat(16 * 1024) }), 'application/json');
  assert.equal(large.status, 413);
  assert.equal((await errorOf(large)).error, 'body_too_large');
});

test('the 11th wrong attempt is refused until the window has passed', async (t) => {
  const clock = fakeClock();
  const server = await startTestServer(t, { clock });
  for (let i = 0; i < 5; i++) {
    assert.equal((await server.post('/api/codes/check', wrongCode)).status, 200);
    const device = await server.post('/api/auth/device', { code: 'AAAA-AAAA-AAAA' });
    assert.equal(device.status, 400);
  }
  for (const [path, body] of [
    ['/api/codes/check', wrongCode],
    ['/api/auth/device', { code: 'AAAA-AAAA-AAAA' }],
  ] as const) {
    const response = await server.post(path, body);
    assert.equal(response.status, 429);
    assert.equal(response.headers.get('retry-after'), '600');
    assert.equal((await errorOf(response)).error, 'too_many_attempts');
  }
  clock.time += 10 * 60 * 1000;
  await setupHome(server);
});

test('parallel wrong attempts cannot pass the limit', async (t) => {
  const server = await startTestServer(t, { limits: { attempts: { max: 3, windowMs: 1000 } } });
  const responses = await Promise.all(Array.from({ length: 12 }, () => server.post('/api/codes/check', wrongCode)));
  assert.equal(responses.filter((response) => response.status === 200).length, 3);
});

test('X-Forwarded-For counts only behind a trusted proxy, and only its last entry', async (t) => {
  const attempt = async (server: TestServer, forwarded: string) =>
    (await server.post('/api/codes/check', wrongCode, { headers: { 'x-forwarded-for': forwarded } })).status;
  const limits = { attempts: { max: 1, windowMs: 1000 } };

  const direct = await startTestServer(t, { limits });
  assert.equal(await attempt(direct, '203.0.113.1'), 200);
  assert.equal(await attempt(direct, '203.0.113.2'), 429);

  const proxied = await startTestServer(t, { limits, trustProxy: true });
  assert.equal(await attempt(proxied, '203.0.113.1'), 200);
  assert.equal(await attempt(proxied, '203.0.113.2'), 200);
  assert.equal(await attempt(proxied, '198.51.100.9, 203.0.113.1'), 429);
  // A client on the home network is not a proxy: what it claims to forward is ignored.
  assert.equal(await attempt(proxied, '198.51.100.7, 192.168.1.5'), 200);
  assert.equal(await attempt(proxied, '198.51.100.8, 192.168.1.5'), 429);
});

test('every response has the security headers', async (t) => {
  const server = await startTestServer(t, { webDir: tempDir(t) });
  for (const path of ['/', '/nothing', '/api/health', '/api/unknown', '/%zz', '/api/%zz']) {
    const response = await server.request(path);
    assertSecurityHeaders(response);
    assert.equal(response.headers.get('strict-transport-security'), null);
  }
  assert.equal((await server.request('/%zz')).status, 400);
});

test('without a build the first page says how to make one', async (t) => {
  const server = await startTestServer(t, { webDir: tempDir(t) });
  const response = await server.request('/');
  assert.equal(response.status, 503);
  assert.match(response.headers.get('content-type') ?? '', /^text\/plain/);
  assert.equal(await response.text(), 'ابتدا npm run build را اجرا کنید');
});

test('static files are served with their cache rules', async (t) => {
  const webDir = tempDir(t);
  mkdirSync(join(webDir, 'assets'));
  writeFileSync(join(webDir, 'index.html'), '<!doctype html>');
  writeFileSync(join(webDir, 'assets/app-1234.js'), '1');
  for (const name of ['sw.js', 'manifest.webmanifest', 'asset-manifest.json']) writeFileSync(join(webDir, name), '1');
  const server = await startTestServer(t, { webDir });
  const immutable = 'public, max-age=31536000, immutable';
  for (const [path, cache, type] of [
    ['/', 'no-cache', 'text/html'],
    ['/index.html', 'no-cache', 'text/html'],
    ['/sw.js', 'no-cache', 'application/javascript'],
    ['/manifest.webmanifest', 'no-cache', 'application/manifest+json'],
    ['/asset-manifest.json', 'no-cache', 'application/json'],
    ['/assets/app-1234.js', immutable, 'application/javascript'],
  ] as const) {
    const response = await server.request(path);
    assert.equal(response.status, 200, path);
    assert.equal(response.headers.get('cache-control'), cache, path);
    assert.equal(response.headers.get('content-type')?.split(';')[0], type, path);
    assertSecurityHeaders(response);
  }
  assert.equal((await server.request('/assets/missing.js')).status, 404);
  assert.equal((await server.request('/api/unknown')).status, 401);
  for (const path of ['/../package.json', '/%2e%2e/%2e%2e/etc/passwd', '/assets/..%2f..%2f..%2fetc/passwd']) {
    assert.doesNotMatch(await rawGet(server, path), /^HTTP\/1.1 200/, path);
  }
});

test('our app on a phone may ask from its own pages, without cookies, and nobody else may', async (t) => {
  const server = await startTestServer(t);
  const cookie = await setupHome(server);
  const app = { origin: APP_ORIGIN };
  const asked = await server.request('/api/state', { method: 'OPTIONS', headers: { ...app, 'content-type': undefined } });
  assert.equal(asked.status, 204);
  assert.equal(asked.headers.get('access-control-allow-origin'), APP_ORIGIN);
  assert.match(asked.headers.get('access-control-allow-headers')!, /authorization/);
  assert.equal(asked.headers.get('access-control-allow-credentials'), null);

  // The cookie of a browser is worth nothing there; a token is.
  assert.equal((await server.request('/api/state', { cookie, headers: app })).status, 401);
  const token = cookie.split('=')[1]!;
  const state = await server.request('/api/state', { headers: { ...app, authorization: `Bearer ${token}` } });
  assert.equal(state.status, 200);
  assert.equal(state.headers.get('access-control-allow-origin'), APP_ORIGIN);
  assert.equal(state.headers.getSetCookie().length, 0);

  for (const origin of ['https://evil.example', 'http://localhost', 'https://localhost.evil.example']) {
    const answer = await server.request('/api/health', { headers: { origin } });
    assert.equal(answer.headers.get('access-control-allow-origin'), null, origin);
  }
  // The panel is only for its own page.
  assert.equal((await server.post('/api/panel/login', { password: 'x' }, { headers: app })).status, 403);
});
