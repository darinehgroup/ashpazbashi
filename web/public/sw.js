// Lets the app open without a network, and shows the notifications. It keeps the files of one build,
// and nothing else: whatever is under /api goes to the network untouched and is never kept.
// The build writes its id here (vite.config.ts), so every build is a new worker.
const BUILD = '__BUILD__';
const PREFIX = 'sabad-';
const CACHE = PREFIX + BUILD;
/** On a weak network the kept page is better than a long white screen. */
const PAGE_WAIT_MS = 4000;

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const manifest = await (await fetch('/asset-manifest.json', { cache: 'no-store' })).json();
      // The server may have been updated while this worker was on its way.
      if (manifest.build !== BUILD) throw new Error('another build');
      const cache = await caches.open(CACHE);
      await cache.addAll(manifest.files.map((file) => new Request(file, { cache: 'reload' })));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith(PREFIX) && name !== CACHE) await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    if (url.pathname === '/' || url.pathname === '/index.html') event.respondWith(page(request));
    return;
  }
  // The names of these change with their content, so a kept one is never old.
  if (url.pathname.startsWith('/assets/')) event.respondWith(kept(request).then((found) => found ?? fetch(request)));
  // The icons and the like: fresh when possible.
  else event.respondWith(fetch(request).catch(async () => (await kept(request)) ?? Response.error()));
});

async function kept(path) {
  const cache = await caches.open(CACHE);
  return cache.match(path, { ignoreVary: true });
}

/** The network first; the kept page when there is none, or no server behind the proxy. */
async function page(request) {
  try {
    const response = await fetch(request, { signal: AbortSignal.timeout(PAGE_WAIT_MS) });
    if (response.status < 500) return response;
    return (await kept('/index.html')) ?? response;
  } catch (error) {
    const found = await kept('/index.html');
    if (found) return found;
    throw error;
  }
}

// ---------- Notifications ----------

/** What the server sends: PushMessage in core/api.ts. It is only ever shown as text. */
function readMessage(data) {
  try {
    const message = data.json();
    const texts = [message.title, message.body, message.tag];
    if (texts.every((text) => typeof text === 'string' && text !== '')) return message;
  } catch {
    // No data, or not the JSON of a message.
  }
  return { title: 'آشپزباشی', body: 'فهرست خرید عوض شد', tag: 'sabad-news', url: '/#/shop' };
}

/** An address of our own origin; anything else becomes the start of the app. */
function ownUrl(url) {
  try {
    const found = new URL(typeof url === 'string' ? url : '/', self.location.origin);
    if (found.origin === self.location.origin) return found.href;
  } catch {
    // Not an address at all.
  }
  return new URL('/', self.location.origin).href;
}

async function notify(message) {
  // News that is still unread stays: the next one must not take its place.
  const unread = await self.registration.getNotifications({ tag: message.tag });
  await self.registration.showNotification(message.title, {
    body: message.body,
    tag: unread.length ? `${message.tag}-${Date.now()}` : message.tag,
    dir: 'rtl',
    lang: 'fa',
    icon: '/icons/icon-192.png',
    badge: '/icons/badge-96.png',
    data: { url: ownUrl(message.url) },
  });
}

self.addEventListener('push', (event) => {
  event.waitUntil(notify(readMessage(event.data)));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(openApp(ownUrl(event.notification.data?.url)));
});

/** The window that is open comes to the front, without loading again; else a new one. */
async function openApp(url) {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const open = windows.find((client) => new URL(client.url).origin === self.location.origin);
  if (!open) return self.clients.openWindow(url);
  open.postMessage({ type: 'sabad:open', hash: new URL(url).hash });
  try {
    await open.focus();
  } catch {
    await self.clients.openWindow(url);
  }
}

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(renew(event.oldSubscription, event.newSubscription));
});

const send = (method, body) =>
  fetch('/api/push/subscriptions', {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

/** The browser has replaced the subscription: the server gets the new one, if the member still wants news. */
async function renew(old, next) {
  const response = await fetch('/api/me/notifications');
  if (!response.ok) return;
  const { notifyPush, pushKey } = await response.json();
  if (!notifyPush) return;
  const subscription =
    next ??
    (await self.registration.pushManager.getSubscription()) ??
    (await self.registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: old?.options.applicationServerKey ?? bytes(pushKey),
    }));
  const { endpoint, keys } = subscription.toJSON();
  await send('POST', { endpoint, keys });
  if (old && old.endpoint !== endpoint) await send('DELETE', { endpoint: old.endpoint });
}

function bytes(base64url) {
  const text = atob(base64url.replaceAll('-', '+').replaceAll('_', '/'));
  return Uint8Array.from(text, (character) => character.charCodeAt(0));
}
