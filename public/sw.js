const CACHE_PREFIX = 'swm-pwa-v8';
const BUILD_HASH = '';
const CACHE_VERSION = BUILD_HASH ? `${CACHE_PREFIX}-${BUILD_HASH}` : CACHE_PREFIX;
const PRECACHE_ASSETS = [];
const SHELL_URLS = [
  '/',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/artwork/default-cover.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
];

function extractAssetUrlsFromHtml(html) {
  const urls = [];
  const regex = /(?:src|href)=(["'])(\/assets\/[^"'#]+)(?:#[^"']*)?\1/g;
  let match;
  while ((match = regex.exec(html)) !== null) {
    urls.push(match[2]);
  }
  return urls;
}

async function precacheShellAndAssets() {
  const cache = await caches.open(CACHE_VERSION);
  const urlsToCache = new Set(SHELL_URLS);
  for (const assetUrl of PRECACHE_ASSETS) {
    urlsToCache.add(assetUrl);
  }

  let htmlText = '';
  try {
    const rootRes = await fetch('/', { cache: 'reload' });
    if (rootRes && rootRes.ok && rootRes.type === 'basic') {
      const copy = rootRes.clone();
      await cache.put('/', copy);
      urlsToCache.delete('/');
      if (PRECACHE_ASSETS.length === 0) {
        htmlText = await rootRes.text();
      }
    }
  } catch {
    // Continue best-effort for remaining precache URLs
  }

  if (PRECACHE_ASSETS.length === 0 && htmlText) {
    for (const assetUrl of extractAssetUrlsFromHtml(htmlText)) {
      urlsToCache.add(assetUrl);
    }
  }

  await Promise.allSettled(
    Array.from(urlsToCache).map(async (url) => {
      const res = await fetch(url);
      if (res && res.ok && res.type === 'basic') {
        await cache.put(url, res);
      }
    })
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    precacheShellAndAssets()
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key !== CACHE_VERSION).map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  // Never intercept range requests (e.g. audio playback seeking)
  if (request.headers.has('range')) return;

  const url = new URL(request.url);

  // Never intercept cross-origin audio/RSS feeds, same-origin /api/*, or raw RSS/manifest feed endpoints
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  if (
    url.pathname.startsWith('/feeds/') &&
    (url.pathname.endsWith('.xml') ||
      url.pathname.endsWith('.json') ||
      url.pathname.startsWith('/feeds/plus/'))
  ) {
    return;
  }

  // Navigation requests: network-first so new deploys appear immediately, falling back to cached shell offline
  if (request.mode === 'navigate') {
    let cacheWritePromise = Promise.resolve();
    const navPromise = fetch(request)
      .then((response) => {
        const contentType = (response?.headers?.get('content-type') || '').toLowerCase();
        if (
          response &&
          response.ok &&
          response.type === 'basic' &&
          contentType.includes('text/html')
        ) {
          const copy = response.clone();
          cacheWritePromise = caches
            .open(CACHE_VERSION)
            .then((cache) => cache.put('/', copy))
            .catch(() => {});
        }
        return response;
      })
      .catch(async () => {
        const cache = await caches.open(CACHE_VERSION);
        const cached = await cache.match('/');
        return cached || Response.error();
      });

    event.respondWith(navPromise);
    event.waitUntil(navPromise.then(() => cacheWritePromise));
    return;
  }

  // Content-hashed Vite build bundles are immutable: pure cache-first avoids redundant network fetches
  if (url.pathname.startsWith('/assets/')) {
    let cacheWritePromise = Promise.resolve();
    const assetPromise = caches
      .open(CACHE_VERSION)
      .then((cache) => cache.match(request))
      .then((cached) => {
        if (cached) return cached;
        return fetch(request)
          .then((response) => {
            if (response && response.ok && response.type === 'basic') {
              const copy = response.clone();
              cacheWritePromise = caches
                .open(CACHE_VERSION)
                .then((cache) => cache.put(request, copy))
                .catch(() => {});
            }
            return response;
          })
          .catch(() => Response.error());
      });

    event.respondWith(assetPromise);
    event.waitUntil(assetPromise.then(() => cacheWritePromise));
    return;
  }

  // Artwork, icons, and manifest: stale-while-revalidate
  const isRevalidatingAsset =
    url.pathname.startsWith('/artwork/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname === '/favicon.svg' ||
    url.pathname === '/manifest.webmanifest';

  if (!isRevalidatingAsset) return;

  const cacheOpen = caches.open(CACHE_VERSION);
  const cachedPromise = cacheOpen.then((cache) => cache.match(request));
  let cacheWritePromise = Promise.resolve();
  const networkPromise = fetch(request)
    .then((response) => {
      if (response && response.ok && response.type === 'basic') {
        const copy = response.clone();
        cacheWritePromise = cacheOpen
          .then((cache) => cache.put(request, copy))
          .catch(() => {});
      }
      return response;
    })
    .catch(() => null);

  event.waitUntil(networkPromise.then(() => cacheWritePromise));
  event.respondWith(
    cachedPromise.then(async (cached) => {
      if (cached) return cached;
      const fresh = await networkPromise;
      return fresh || Response.error();
    })
  );
});
