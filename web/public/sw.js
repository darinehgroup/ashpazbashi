// Lets the app open without a network. It keeps the files of one build, and nothing else: whatever is
// under /api goes to the network untouched and is never kept.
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
