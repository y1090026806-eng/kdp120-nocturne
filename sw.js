const CACHE_NAME = "nocturne-kdp120-app-v1";
const PRECACHE_ASSETS = ["./", "./index.html", "./manifest.webmanifest", "./scores/manifest.json"];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_ASSETS)).catch(() => {})
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Network-first with cache: 'no-cache' so updates appear immediately without ?v=N,
  // while falling back cleanly to offline cache if GitHub Pages TLS or Wi-Fi drops.
  event.respondWith(
    (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3800);
      try {
        const fresh = await fetch(req, { cache: "no-cache", signal: controller.signal });
        clearTimeout(timer);
        if (fresh && fresh.ok) {
          const copy = fresh.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          if (req.mode === "navigate") {
            const rootCopy = fresh.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put("./index.html", rootCopy)).catch(() => {});
          }
          return fresh;
        }
      } catch (_) {
        clearTimeout(timer);
      }
      const cached =
        (await caches.match(req, { ignoreSearch: true })) ||
        (req.mode === "navigate" ? await caches.match("./index.html") : null);
      if (cached) return cached;
      return fetch(req);
    })()
  );
});
