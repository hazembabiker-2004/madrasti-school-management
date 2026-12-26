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
const CACHE_VERSION = "v3"; // v3: offline page scrubs credential URLs (pentest5); v2 purged v1 entries cached without type/redirect checks
const STATIC_CACHE = `madrasti-static-${CACHE_VERSION}`;

const PRECACHE_URLS = [
  "/manifest.webmanifest",
  "/favicon.svg",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/apple-touch-icon.png",
];

// The offline page carries the same pre-bundle credential scrub as
// the app shell (src/lib/device-security.ts CREDENTIAL_SCRUB_BOOT_
// SCRIPT; keep the parameter list in sync): an offline navigation to
// a recovery/invite link must not leave token_hash/code/state in the
// address bar and history just because no app code could load. The
// set-password link is stashed in page memory only and dies with
// this page — after reconnecting, the user requests a fresh link
// rather than the credential resting in the URL meanwhile.
const OFFLINE_PAGE = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>مدرستي — لا اتصال</title>
<script>(function(){try{var P=["access_token", "refresh_token", "provider_token", "provider_refresh_token", "code", "token_hash", "token", "otp", "nonce", "state", "error", "error_code", "error_description"];var u=new URL(window.location.href);var f=new URLSearchParams(u.hash.replace(/^#/,""));var has=function(n){return u.searchParams.has(n)||f.has(n)};if(u.pathname==="/set-password"){if(P.some(has)){window.__madrastiCredentialLink=u.href;history.replaceState(null,"","/set-password")}return}if(u.pathname==="/captcha"){var st=u.searchParams.get("state");if(st)window.__madrastiCaptchaState=st}if(!P.some(has))return;P.forEach(function(n){u.searchParams.delete(n);f.delete(n)});u.searchParams.delete("type");f.delete("type");var q=u.searchParams.toString();var h=f.toString();history.replaceState(null,"",u.pathname+(q?"?"+q:"")+(h?"#"+h:""))}catch(e){}})();</script>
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
      .then((cache) =>
        Promise.allSettled(
          PRECACHE_URLS.map(async (url) => {
            const response = await fetch(url);
            if (isCacheableAsset(new URL(url, self.location.origin), response))
              await cache.put(url, response);
          }),
        ),
      )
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

// A 200 is not enough: an SPA/edge fallback or a redirect can answer an
// asset URL with HTML, and cache-first would then pin that HTML under a
// fingerprinted JS/CSS name forever. Only an unredirected, same-origin,
// exact-200 response whose Content-Type matches the asset kind may enter
// (or replace an entry in) the static cache.
const ASSET_CONTENT_TYPES = [
  [/\.m?js$/, ["text/javascript", "application/javascript"]],
  [/\.css$/, ["text/css"]],
  [/\.json$|\.webmanifest$/, ["application/json", "application/manifest+json"]],
  [/\.svg$/, ["image/svg+xml"]],
  [/\.png$/, ["image/png"]],
  [/\.(?:woff2?|ttf|otf)$/, ["font/", "application/font", "application/x-font"]],
  [/\.(?:webp|avif|jpe?g|gif|ico)$/, ["image/"]],
];
function isCacheableAsset(url, response) {
  if (!response || response.status !== 200 || response.redirected) return false;
  if (response.type !== "basic" && response.type !== "default") return false;
  try {
    const finalUrl = new URL(response.url);
    if (finalUrl.origin !== url.origin || finalUrl.pathname !== url.pathname) return false;
  } catch {
    return false;
  }
  const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
  if (!contentType || contentType.includes("text/html")) return false;
  const rule = ASSET_CONTENT_TYPES.find(([re]) => re.test(url.pathname));
  return rule ? rule[1].some((t) => contentType.startsWith(t)) : false;
}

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
        if (isCacheableAsset(url, response)) {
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
