/*
  Keeps the driver's page openable with no signal. Nothing else: no API answer is ever stored
  here, and nothing outside /driver is controlled by it.

  The page itself is always fetched fresh when there is a connection, so a deploy reaches drivers
  on their next visit. Files under /_next/static carry a hash of their contents in their names, so
  a stored one can never be out of date.
*/
const CACHE = "delicate-driver-v1";
const PAGE = "/driver";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.add(new Request(PAGE, { cache: "reload" })))
      .catch(() => undefined)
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
            .filter((key) => key.startsWith("delicate-driver-") && key !== CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "keep") event.waitUntil(keep(event.data.assets));
});

/** Store what this version of the page is made of, and drop what older versions were. */
async function keep(assets) {
  const cache = await caches.open(CACHE);
  const wanted = new Set(assets);
  for (const request of await cache.keys()) {
    if (request.url.includes("/_next/static/") && !wanted.has(request.url)) {
      await cache.delete(request);
    }
  }
  await Promise.all(
    assets.map(async (url) => {
      if (!(await cache.match(url))) await cache.add(url).catch(() => undefined);
    }),
  );
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === "navigate" && url.pathname === PAGE) event.respondWith(page(request));
  else if (url.pathname.startsWith("/_next/static/")) event.respondWith(asset(request));
});

/** One bar of signal can hold a request for a minute. Past this, the stored page is better. */
const PATIENCE_MS = 5000;

async function page(request) {
  const cache = await caches.open(CACHE);
  const stored = await cache.match(PAGE);
  // Abandoned rather than left to finish: a newer page stored after the older one was shown
  // would be kept without the scripts it needs.
  const abandon = new AbortController();
  const timer = stored && setTimeout(() => abandon.abort(), PATIENCE_MS);
  try {
    // Asked of the server, not the browser's own cache: the page is sent with permission to be
    // reused stale for a year, which would show a driver the old version after a deploy.
    const response = await fetch(request, { signal: abandon.signal, cache: "no-cache" });
    // Stored without its query string: every screen is the same page.
    if (response.ok && !response.redirected) await cache.put(PAGE, response.clone());
    return response.status < 500 ? response : (stored ?? response);
  } catch (err) {
    if (stored) return stored;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function asset(request) {
  const stored = await caches.match(request);
  return stored ?? fetch(request);
}
