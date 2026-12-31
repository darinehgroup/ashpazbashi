// web/public/sw.js, run with stand-ins for what a service worker has around it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';

const SOURCE = readFileSync(join(import.meta.dirname, '../../web/public/sw.js'), 'utf8');
const ORIGIN = 'https://sabad.example';

type Shown = { title: string; tag: string; body: string; data: { url: string } } & Record<string, unknown>;
type Request = { path: string; method: string; body: unknown };

type Around = {
  /** Addresses of the open windows. */
  windows?: string[];
  notifyPush?: boolean;
};

function startWorker({ windows = [], notifyPush = true }: Around = {}) {
  const handlers = new Map<string, (event: object) => void>();
  const shown: Shown[] = [];
  const requests: Request[] = [];
  const done: string[] = [];
  const clients = windows.map((url) => ({
    url,
    postMessage: (message: { type: string; hash: string }) => void done.push(`message ${message.type} ${message.hash} to ${url}`),
    focus: async () => void done.push(`focus ${url}`),
  }));
  const subscription = (endpoint: string) => ({
    endpoint,
    options: { applicationServerKey: new Uint8Array([4]) },
    toJSON: () => ({ endpoint, expirationTime: null, keys: { p256dh: 'p', auth: 'a' } }),
  });
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, handler: (event: object) => void) => void handlers.set(type, handler),
    registration: {
      showNotification: async (title: string, options: object) => void shown.push({ title, ...options } as Shown),
      getNotifications: async ({ tag }: { tag: string }) => shown.filter((one) => one.tag === tag),
      pushManager: {
        getSubscription: async () => null,
        subscribe: async () => subscription('https://push.example/new'),
      },
    },
    clients: { matchAll: async () => clients, openWindow: async (url: string) => void done.push(`open ${url}`) },
  };
  const fetch = async (path: string, init: { method?: string; body?: string } = {}) => {
    requests.push({ path, method: init.method ?? 'GET', body: init.body && JSON.parse(init.body) });
    return { ok: true, json: async () => ({ notifyPush, pushKey: 'BA' }) };
  };
  runInContext(SOURCE, createContext({ self, fetch, URL, Date, Uint8Array, atob, AbortSignal }));

  async function dispatch(type: string, event: object) {
    let waited: Promise<unknown> | undefined;
    handlers.get(type)!({ ...event, waitUntil: (work: Promise<unknown>) => void (waited = work) });
    await waited;
  }
  return {
    shown,
    requests,
    done,
    push: (text: string | null) =>
      dispatch('push', { data: text === null ? null : { json: () => JSON.parse(text) as unknown } }),
    async click(url: unknown) {
      let closed = false;
      await dispatch('notificationclick', { notification: { data: { url }, close: () => (closed = true) } });
      return closed;
    },
    replaced: (oldSubscription: string, newSubscription: string | null) =>
      dispatch('pushsubscriptionchange', {
        oldSubscription: subscription(oldSubscription),
        newSubscription: newSubscription && subscription(newSubscription),
      }),
  };
}

const MESSAGE = { title: 'سبد خانه · علی', body: 'لازم: شیر، نان', tag: 'sabad-news', url: '/' };

test('a push shows the message, in Persian and from right to left', async () => {
  const worker = startWorker();
  await worker.push(JSON.stringify(MESSAGE));
  assert.deepEqual(JSON.parse(JSON.stringify(worker.shown)), [
    {
      title: 'سبد خانه · علی',
      body: 'لازم: شیر، نان',
      tag: 'sabad-news',
      dir: 'rtl',
      lang: 'fa',
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-96.png',
      data: { url: `${ORIGIN}/` },
    },
  ]);
});

test('news that is still unread is not replaced by the next one', async () => {
  const worker = startWorker();
  await worker.push(JSON.stringify(MESSAGE));
  await worker.push(JSON.stringify({ ...MESSAGE, body: 'خریده شد: شیر' }));
  assert.equal(worker.shown[0]!.tag, 'sabad-news');
  assert.match(worker.shown[1]!.tag, /^sabad-news-\d+$/);
});

test('a push that cannot be read still says that the list has changed', async () => {
  for (const data of [null, 'not json', 'null', '{"title":"x"}', '{"title":1,"body":"b","tag":"t"}']) {
    const worker = startWorker();
    await worker.push(data);
    assert.equal(worker.shown.length, 1, String(data));
    assert.equal(worker.shown[0]!.title, 'سبد خانه');
    assert.equal(worker.shown[0]!.body, 'فهرست خرید عوض شد');
  }
});

test('a tap brings the open window to the front and to the shopping tab', async () => {
  const worker = startWorker({ windows: [`${ORIGIN}/#/more`] });
  assert.equal(await worker.click(`${ORIGIN}/`), true, 'the notification closes');
  assert.deepEqual(worker.done, [`message sabad:open  to ${ORIGIN}/#/more`, `focus ${ORIGIN}/#/more`]);
});

test('a tap on the reminder of a plan leads to that plan', async () => {
  const worker = startWorker({ windows: [`${ORIGIN}/#/more`] });
  await worker.click(`${ORIGIN}/#/cook/plan/7`);
  assert.equal(worker.done[0], `message sabad:open #/cook/plan/7 to ${ORIGIN}/#/more`);
});

test('without a window a tap opens one, and only ever on our own origin', async () => {
  for (const url of ['/', 'https://evil.example/', '//evil.example/x', 'javascript:alert(1)', undefined]) {
    const worker = startWorker();
    await worker.click(url);
    assert.deepEqual(worker.done, [`open ${ORIGIN}/`], String(url));
  }
});

test('a replaced subscription goes to the server, and the old one goes', async () => {
  const worker = startWorker();
  await worker.replaced('https://push.example/old', 'https://push.example/next');
  assert.deepEqual(worker.requests.slice(1), [
    {
      path: '/api/push/subscriptions',
      method: 'POST',
      body: { endpoint: 'https://push.example/next', keys: { p256dh: 'p', auth: 'a' } },
    },
    { path: '/api/push/subscriptions', method: 'DELETE', body: { endpoint: 'https://push.example/old' } },
  ]);
});

test('when the browser gives no new subscription, the worker makes one', async () => {
  const worker = startWorker();
  await worker.replaced('https://push.example/old', null);
  assert.equal((worker.requests[1]!.body as { endpoint: string }).endpoint, 'https://push.example/new');
});

test('a member who has turned the news off is not subscribed again', async () => {
  const worker = startWorker({ notifyPush: false });
  await worker.replaced('https://push.example/old', 'https://push.example/next');
  assert.deepEqual(worker.requests.map((request) => request.method), ['GET']);
});
