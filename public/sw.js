const CACHE_NAME = 'sonetto-pwa-v5';
const PRECACHE_URLS = ['/manifest.webmanifest', '/favicon.svg'];

const BYPASS_PREFIXES = [
  '/api/admin',
  '/api/turnstile',
  '/api/likes',
  '/api/music',
  '/api/model-asset',
  '/api/rss-feed',
  '/api/sponsors',
  '/api/afdian-webhook',
  '/api/random-wallpaper',
  '/api/reverse1999-wallpapers',
  '/api/image-cors',
  '/admin',
  '/verify',
];

const IMMUTABLE_PREFIXES = ['/_astro/', '/api/fonts/file'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          PRECACHE_URLS.map(async (url) => {
            try {
              const res = await fetch(url);
              if (isCacheableResponse(res)) {
                await cache.put(url, res);
              }
            } catch {}
          })
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('sonetto-pwa-') && k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

function isCacheableResponse(res) {
  if (!res || res.status !== 200) return false;
  if (res.type !== 'basic' && res.type !== 'cors') return false;
  // Never cache Turnstile verification gates as normal HTML routes
  if (res.headers.get('X-Sonetto-Gate') === 'turnstile') return false;
  const cc = (res.headers.get('Cache-Control') || '').toLowerCase();
  if (cc.includes('no-store') || cc.includes('private')) return false;
  return true;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (BYPASS_PREFIXES.some((prefix) => url.pathname === prefix || url.pathname.startsWith(`${prefix}/`) || url.pathname.startsWith(prefix))) {
    return;
  }

  // 1. Cache-First for truly immutable hashed assets & font woff2 files
  if (IMMUTABLE_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const net = await fetch(req);
        if (isCacheableResponse(net)) {
          cache.put(req, net.clone()).catch(() => {});
        }
        return net;
      })
    );
    return;
  }

  // 2. Network-First (with offline cache fallback) for HTML navigations so fresh deploys appear immediately
  const accept = req.headers.get('Accept') || '';
  const isHtmlNav = req.mode === 'navigate' || accept.includes('text/html');
  if (isHtmlNav) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        try {
          const net = await fetch(req);
          if (isCacheableResponse(net)) {
            cache.put(req, net.clone()).catch(() => {});
          }
          return net;
        } catch {
          const cached = await cache.match(req);
          return cached || Response.error();
        }
      })
    );
    return;
  }

  // 3. Stale-While-Revalidate for unhashed local images, manifest, font CSS, search index & Pagefind chunks
  const isSwrAsset =
    url.pathname.startsWith('/images/') ||
    url.pathname === '/favicon.svg' ||
    url.pathname === '/manifest.webmanifest' ||
    url.pathname.startsWith('/api/fonts/css') ||
    url.pathname.startsWith('/pagefind/') ||
    url.pathname === '/search-index.json';

  if (isSwrAsset) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(req);
        const networkPromise = fetch(req)
          .then((net) => {
            if (isCacheableResponse(net)) {
              return cache.put(req, net.clone()).then(() => net).catch(() => net);
            }
            return net;
          })
          .catch(() => cached || Response.error());

        if (cached) {
          event.waitUntil(networkPromise);
          return cached;
        }
        return networkPromise;
      })
    );
  }
});
