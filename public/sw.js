/*
 * Ox WorkerHub service worker — lets the installed web app (PWA) open with no
 * signal. It only handles this site's own files; Supabase calls (another
 * origin) pass straight through, and the app's own data cache + outbox cover
 * offline data.
 *
 * - Pages: network first. If the network fails or takes longer than
 *   NAV_TIMEOUT_MS, the last copy of the page is served (or any cached page —
 *   every page's HTML boots the same app bundle and the router renders the
 *   URL, the same way Cloudflare's SPA fallback already serves index.html for
 *   unknown paths).
 * - Hashed build files (/_expo/…, /assets/…): cache first — a new deploy gets
 *   new file names, so a cached copy is never stale.
 * - Root icons / manifest: served from cache, refreshed in the background
 *   (and re-downloaded whenever a new version of this worker installs).
 * - Web push: shows the notification and routes a tap into the app (below).
 *
 * A fresh page is only stored once its bundle is cached too, and then bundles
 * and pages from older deploys are dropped — so the cache never holds a page
 * whose bundle is missing (that would open blank), and doesn't grow with
 * every deploy.
 *
 * Bump VERSION only when this file's caching rules change in a way old caches
 * can't satisfy; deploys of the app itself need no change here.
 */
const VERSION = 'v1';
const PAGE_CACHE = `wh-pages-${VERSION}`;
const ASSET_CACHE = `wh-assets-${VERSION}`;
const NAV_TIMEOUT_MS = 3500;
const MATCH = { ignoreVary: true };

const HASHED_PREFIXES = ['/_expo/', '/assets/'];
const BUNDLE_PREFIX = '/_expo/static/';
const ROOT_FILES = [
  '/manifest.webmanifest',
  '/favicon.ico',
  '/apple-touch-icon.png',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-512.png',
  '/badge-96.png',
];

function isHashedAsset(path) {
  return HASHED_PREFIXES.some((p) => path.startsWith(p));
}

function isCacheableAsset(path) {
  return isHashedAsset(path) || ROOT_FILES.includes(path);
}

/** Only real files: Cloudflare's SPA fallback answers a missing file with index.html (200). */
function isGoodAssetResponse(res) {
  if (!res || res.status !== 200 || res.type !== 'basic') return false;
  const type = res.headers.get('content-type') || '';
  return !type.includes('text/html');
}

function isGoodPageResponse(res) {
  if (!res || res.status !== 200 || res.type !== 'basic') return false;
  // Safari refuses a navigation answered by a cached redirect.
  if (res.redirected) return false;
  const type = res.headers.get('content-type') || '';
  return type.includes('text/html');
}

/** Same-origin file paths a page's HTML references (scripts, fonts, icons). */
function referencedAssets(html) {
  const out = new Set();
  const re = /(?:src|href)="(\/[^"?#]+)"/g;
  let m;
  while ((m = re.exec(html))) {
    if (isCacheableAsset(m[1])) out.add(m[1]);
  }
  return [...out];
}

/**
 * Make sure `path` is in the asset cache, downloading it at most once even
 * when the page and this worker ask for it at the same time. Resolves true
 * when it's cached.
 */
const inflight = new Map();
function ensureAsset(path) {
  const pending = inflight.get(path);
  if (pending) return pending;
  const job = (async () => {
    const cache = await caches.open(ASSET_CACHE);
    if (await cache.match(path, MATCH)) return true;
    const res = await fetch(path);
    if (!isGoodAssetResponse(res)) return false;
    await cache.put(path, res);
    return true;
  })()
    .catch(() => false)
    .finally(() => inflight.delete(path));
  inflight.set(path, job);
  return job;
}

/**
 * Store a fresh page once everything it boots from is cached, then drop
 * bundles and pages from older deploys. If the bundle can't be fetched (signal
 * dropped), nothing changes and the older, complete copy stays.
 */
async function adoptPage(path, res) {
  const html = await res.clone().text();
  const refs = referencedAssets(html);
  const bundles = refs.filter((p) => p.startsWith(BUNDLE_PREFIX));
  if (bundles.length === 0) return;
  const cached = await Promise.all(refs.map(ensureAsset));
  const ok = new Set(refs.filter((_, i) => cached[i]));
  if (!bundles.every((b) => ok.has(b))) return;

  const pages = await caches.open(PAGE_CACHE);
  await pages.put(path, res);

  const assets = await caches.open(ASSET_CACHE);
  for (const req of await assets.keys()) {
    const p = new URL(req.url).pathname;
    if (p.startsWith(BUNDLE_PREFIX) && !refs.includes(p)) await assets.delete(req);
  }
  for (const req of await pages.keys()) {
    if (new URL(req.url).pathname === path) continue;
    const page = await pages.match(req, MATCH);
    const text = page ? await page.text() : '';
    if (!bundles.every((b) => text.includes(b))) await pages.delete(req);
  }
}

/**
 * Re-download the root icons and manifest. ensureAsset keeps a cached copy
 * forever, so without this a changed icon or app name (same file names) would
 * be served stale until the background refresh caught up.
 */
async function refreshRootFiles() {
  const cache = await caches.open(ASSET_CACHE);
  await Promise.all(
    ROOT_FILES.map(async (path) => {
      try {
        const res = await fetch(path, { cache: 'no-cache' });
        if (isGoodAssetResponse(res)) await cache.put(path, res);
      } catch {
        // Offline — keep the cached copy.
      }
    })
  );
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    (async () => {
      try {
        const res = await fetch('/', { cache: 'no-cache' });
        if (isGoodPageResponse(res)) await adoptPage('/', res);
      } catch {
        // Installed while offline — pages get cached as they're visited.
      }
      await refreshRootFiles();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keep = [PAGE_CACHE, ASSET_CACHE];
      for (const name of await caches.keys()) {
        if (name.startsWith('wh-') && !keep.includes(name)) await caches.delete(name);
      }
      await self.clients.claim();
    })()
  );
});

/** The page sends the files it loaded before this worker took control (fonts, icons). */
self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || data.type !== 'CACHE_URLS' || !Array.isArray(data.urls)) return;
  const paths = [];
  for (const u of data.urls) {
    try {
      const url = new URL(u, self.location.origin);
      if (url.origin !== self.location.origin || url.search) continue;
      if (isCacheableAsset(url.pathname)) paths.push(url.pathname);
    } catch {
      // Not a URL — ignore.
    }
  }
  event.waitUntil(Promise.all(paths.map(ensureAsset)));
});

const OFFLINE_PAGE =
  '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<title>Ox WorkerHub</title>' +
  '<body style="background:#1C1C1C;color:#fff;font-family:system-ui;padding:24px">' +
  '<h2>No connection</h2><p>Ox WorkerHub needs signal the first time it opens. ' +
  'Try again once you’re back online.</p></body>';

async function cachedPage(path) {
  const pages = await caches.open(PAGE_CACHE);
  const hit = (await pages.match(path, MATCH)) || (await pages.match('/', MATCH));
  if (hit) return hit;
  const keys = await pages.keys();
  return keys.length ? pages.match(keys[keys.length - 1], MATCH) : null;
}

async function handleNavigation(event) {
  const path = new URL(event.request.url).pathname;
  // One network attempt; the copy for the cache is split off before the
  // browser can start reading the original.
  const network = fetch(event.request)
    .then((res) => ({ res, copy: isGoodPageResponse(res) ? res.clone() : null }))
    .catch(() => null);
  event.waitUntil(
    network.then((r) => (r && r.copy ? adoptPage(path, r.copy) : null)).catch(() => {})
  );

  const timeout = new Promise((resolve) => setTimeout(() => resolve('timeout'), NAV_TIMEOUT_MS));
  const first = await Promise.race([network, timeout]);
  if (first && first !== 'timeout') return first.res;

  const cached = await cachedPage(path);
  if (cached) return cached;
  // Nothing cached yet: wait for the network after all.
  const late = await network;
  if (late) return late.res;
  return new Response(OFFLINE_PAGE, {
    status: 503,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

async function handleHashedAsset(request) {
  const path = new URL(request.url).pathname;
  const cache = await caches.open(ASSET_CACHE);
  const hit = await cache.match(path, MATCH);
  if (hit) return hit;
  if (await ensureAsset(path)) {
    const stored = await cache.match(path, MATCH);
    if (stored) return stored;
  }
  return fetch(request);
}

async function handleRootFile(event) {
  const path = new URL(event.request.url).pathname;
  const cache = await caches.open(ASSET_CACHE);
  const hit = await cache.match(path, MATCH);
  const update = fetch(event.request)
    .then(async (res) => {
      if (isGoodAssetResponse(res)) await cache.put(path, res.clone());
      return res;
    })
    .catch(() => null);
  event.waitUntil(update);
  return hit || (await update) || Response.error();
}

/*
 * Web push (Pass 63). The push-notification Edge Function sends
 * { title, body, tag, data } — data is the same object the in-app
 * notification carries (notificationId, type, jobId, workRequestId, …).
 * A notification is ALWAYS shown, even while the app is open: Safari revokes
 * the subscription of a site that receives pushes without showing them, and
 * Chrome shows its own generic notice instead.
 */
self.addEventListener('push', (event) => {
  let msg = {};
  try {
    msg = event.data ? event.data.json() : {};
  } catch {
    msg = { body: event.data ? event.data.text() : '' };
  }
  const data = msg.data && typeof msg.data === 'object' ? msg.data : {};
  event.waitUntil(
    self.registration.showNotification(msg.title || 'Ox WorkerHub', {
      body: msg.body || '',
      icon: '/icon-192.png',
      // Android status bar: the white ox silhouette (Chrome's generic icon otherwise).
      badge: '/badge-96.png',
      // Same notification id → replaces instead of stacking a duplicate.
      tag: msg.tag || undefined,
      data: { title: msg.title || '', body: msg.body || '', data },
    })
  );
});

/**
 * Tap → open the app on the notification's screen. An open window is focused
 * and told which notification was tapped (the app routes it exactly like a
 * tap in the bell); with no window, the app opens with the notification in
 * the URL (?wh_push=…) and routes it once the worker is signed in.
 */
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const payload = event.notification.data || {};
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const target =
        windows.find((c) => c.focused) ||
        windows.find((c) => c.visibilityState === 'visible') ||
        windows[0];
      if (target) {
        try {
          await target.focus();
        } catch {
          // Some browsers refuse focus; the message still routes it.
        }
        target.postMessage({ type: 'PUSH_CLICK', payload });
        return;
      }
      await self.clients.openWindow('/?wh_push=' + encodeURIComponent(JSON.stringify(payload)));
    })()
  );
});

/**
 * The push service replaced this browser's subscription (Chrome/Firefox).
 * Re-subscribe with the same key so pushes keep arriving; the app stores the
 * new endpoint for the worker the next time it opens.
 */
self.addEventListener('pushsubscriptionchange', (event) => {
  const key = event.oldSubscription && event.oldSubscription.options.applicationServerKey;
  if (!key) return;
  event.waitUntil(
    self.registration.pushManager
      .subscribe({ userVisibleOnly: true, applicationServerKey: key })
      .catch(() => {})
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  if (req.headers.has('range')) return; // media streaming — leave to the network
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/sw.js') return;

  if (req.mode === 'navigate') {
    event.respondWith(handleNavigation(event));
    return;
  }
  if (url.search) return;
  if (isHashedAsset(url.pathname)) {
    event.respondWith(handleHashedAsset(req));
  } else if (ROOT_FILES.includes(url.pathname)) {
    event.respondWith(handleRootFile(event));
  }
});
