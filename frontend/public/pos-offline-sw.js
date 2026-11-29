const cacheName = 'madarcore-pos-shell-v1';
const shell = '/index.html';
const assetPath = /^\/assets\/[a-zA-Z0-9._-]+\.(?:js|css)$/;

async function cacheShell(response) {
  if (!response.ok || !(response.headers.get('content-type') || '').includes('text/html')) {
    throw new Error('POS app shell is unavailable');
  }
  const html = await response.clone().text();
  const paths = [...new Set([...html.matchAll(/(?:src|href)=["']([^"']+)["']/g)]
    .map((match) => match[1])
    .filter((path) => assetPath.test(path)))];
  if (!paths.some((path) => path.endsWith('.js'))) throw new Error('POS app asset not found');
  const cache = await caches.open(cacheName);
  const missing = [];
  for (const path of paths) {
    if (!await cache.match(path)) missing.push(path);
  }
  if (missing.length) await cache.addAll(missing);
  await cache.put(shell, response);
}

self.addEventListener('install', (event) => {
  event.waitUntil(fetch(shell, { cache: 'no-store' }).then(cacheShell));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  if (request.mode === 'navigate' && (url.pathname === '/pos' || url.pathname === '/pos/')) {
    const online = fetch(request);
    event.waitUntil(online.then((response) => cacheShell(response.clone())).catch(() => {}));
    event.respondWith((async () => {
      try {
        const response = await online;
        if (response.ok || response.status < 500) return response;
        return (await caches.match(shell, { cacheName })) || response;
      } catch {
        return (await caches.match(shell, { cacheName })) || Response.error();
      }
    })());
  } else if (assetPath.test(url.pathname)) {
    event.respondWith((async () => (await caches.match(request, { cacheName })) || fetch(request))());
  }
});
