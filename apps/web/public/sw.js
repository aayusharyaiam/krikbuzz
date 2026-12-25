/* Krikbuzz Live service worker: app-shell cache + offline scorecard.
 * Never caches /api or /ws — live data is cached in localStorage by the app. */
const VERSION = "krikbuzz-v2";
// The server varies on Origin, which module scripts send and precaching does not.
const MATCH = { ignoreVary: true };
const SHELL = ["/", "/index.html", "/manifest.webmanifest", "/icon.svg"];

/* The page loads its bundle before this worker exists, so caching only what
 * passes through later would leave a first-time visitor with a blank page
 * offline. Read the bundle's hashed names from the page and store them now. */
async function precache() {
  const cache = await caches.open(VERSION);
  await cache.addAll(SHELL);
  const html = await (await cache.match("/index.html")).text();
  await cache.addAll([...new Set(html.match(/\/assets\/[^"'\s]+\.(?:js|css)/g) ?? [])]);
}

self.addEventListener("install", (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

/* Wickets, delivered even when no Krikbuzz tab is open. */
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data?.json() ?? {};
  } catch {
    // Show the generic alert below.
  }
  event.waitUntil(
    self.registration.showNotification(data.title ?? "Wicket!", {
      body: data.body ?? "Open Krikbuzz for the live score.",
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      tag: data.tag ?? "wicket",
      renotify: true,
      data: { url: data.url ?? "/match/demo" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url ?? "/match/demo", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      const open = windows.find((client) => client.url === url);
      return open ? open.focus() : self.clients.openWindow(url);
    }),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== VERSION).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api") || url.pathname.startsWith("/ws")) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(VERSION).then((cache) => cache.put("/index.html", copy)).catch(() => undefined);
          return response;
        })
        .catch(() => caches.match("/index.html", MATCH).then((cached) => cached ?? Response.error())),
    );
    return;
  }

  event.respondWith(
    caches.match(request, MATCH).then((cached) => {
      if (cached) return cached;
      return fetch(request)
        .then((response) => {
          if (response.ok && (url.pathname.startsWith("/assets/") || SHELL.includes(url.pathname))) {
            const copy = response.clone();
            caches.open(VERSION).then((cache) => cache.put(request, copy)).catch(() => undefined);
          }
          return response;
        })
        .catch(() => cached ?? Response.error());
    }),
  );
});
