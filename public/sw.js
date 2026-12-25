/*
 * Madrasti service worker — static assets only.
 *
 * Cache-first for fingerprinted build assets (/assets/); stale-while-
 * revalidate for the un-fingerprinted manifest, PWA icons and favicon,
 * so a changed icon or manifest reaches installed clients without a
 * worker update. Navigations are network-first and are
 * never stored; when the network is gone they get a small offline page
 * instead of a stale copy of the app. Pages, data, /api traffic and
 * Supabase requests are never cached — anything that is not a static
 * asset passes straight through to the network untouched.
 *
 * Bump CACHE_VERSION whenever this file's caching rules change; old
 * caches are deleted on activation.
 */
const CACHE_VERSION = "v1";
const STATIC_CACHE = `madrasti-static-${CACHE_VERSION}`;

const PRECACHE_URLS = [
  "/manifest.webmanifest",
  "/favicon.svg",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/apple-touch-icon.png",
];

const OFFLINE_PAGE = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>مدرستي — لا اتصال</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center;
         background: #f6f1e7; color: #1e2b26;
         font-family: system-ui, sans-serif; text-align: center; padding: 1rem; }
  main { max-width: 24rem; background: #fffdf8; border: 1px solid #d8cdb4;
         border-inline-start: 3px solid #a83a28; border-radius: 0.625rem;
         padding: 1.5rem; }
  h1 { font-size: 1.25rem; margin: 0 0 0.5rem; }
  p { margin: 0; line-height: 1.8; color: #4c5a52; }
</style>
</head>
<body>
<main>
  <h1>لا يوجد اتصال بالشبكة</h1>
  <p>تعذّر الوصول إلى مدرستي الآن. تحقق من اتصالك ثم أعد تحميل الصفحة.</p>
  <p lang="en" dir="ltr">No network connection. Check your connection, then reload.</p>
</main>
</body>
</html>`;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      // Precache best-effort, one by one: a missing icon must not stop
      // the worker (and the offline page) from installing.
      .then((cache) => Promise.allSettled(PRECACHE_URLS.map((url) => cache.add(url))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("madrasti-static-") && key !== STATIC_CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

function isStaticAsset(url) {
  return (
    url.pathname.startsWith("/assets/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname === "/manifest.webmanifest" ||
    url.pathname === "/favicon.svg"
  );
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  // Cross-origin traffic (Supabase, fonts, anything else) is never
  // intercepted, and neither is our own API surface.
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    // Network-first, never cached: a signed-in page must never be
    // replayed from disk. Offline gets the plain fallback page.
    event.respondWith(
      fetch(request).catch(
        () =>
          new Response(OFFLINE_PAGE, {
            status: 200,
            headers: { "Content-Type": "text/html; charset=utf-8" },
          }),
      ),
    );
    return;
  }

  if (!isStaticAsset(url)) return;

  const fingerprinted = url.pathname.startsWith("/assets/");
  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request).then((response) => {
        // 206 partial responses must never enter the cache.
        if (response.ok && response.status !== 206) {
          const copy = response.clone();
          void caches.open(STATIC_CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      });
      if (cached && fingerprinted) return cached;
      if (cached) {
        // Stale-while-revalidate: serve the copy, refresh behind it.
        void network.catch(() => undefined);
        return cached;
      }
      return network;
    }),
  );
});
