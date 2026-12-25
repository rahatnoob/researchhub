// =============================================================
// SERVICE WORKER — runs in the background in the browser.
// It does only two things:
//  1. Shows push notifications, and opens the right page when one is clicked.
//  2. Keeps the app's icons in a cache (static files only: pages and data
//     are NEVER cached, so nobody sees another person's or old data).
// =============================================================

const CACHE = "researchhub-static-v1";
const STATIC = ["/icons/icon-192.png", "/icons/icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(STATIC)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  // Only our own icons; everything else goes to the network as normal
  if (event.request.method === "GET" && url.origin === self.location.origin && STATIC.includes(url.pathname)) {
    event.respondWith(caches.match(event.request).then((hit) => hit || fetch(event.request)));
  }
});

// A path inside this app, or "/notifications". Checked after the browser
// reads the link, because "/\evil.example" starts with "/" but a browser
// reads it as another site (Security review 3).
function sameSiteUrl(value) {
  if (typeof value !== "string" || !value.startsWith("/")) return "/notifications";
  try {
    const parsed = new URL(value, self.location.origin);
    return parsed.origin === self.location.origin ? parsed.pathname + parsed.search + parsed.hash : "/notifications";
  } catch {
    return "/notifications";
  }
}

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const body = typeof data.body === "string" ? data.body : "You have a new notification";
  // Only links inside this app are opened (never another site)
  const url = sameSiteUrl(data.url);
  event.waitUntil(
    self.registration.showNotification("ResearchHub", { body, icon: "/icons/icon-192.png", badge: "/icons/icon-192.png", data: { url } }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(sameSiteUrl(event.notification.data?.url), self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      const open = windows.find((w) => w.url.startsWith(self.location.origin));
      if (open) return open.navigate(url).then((w) => (w || open).focus());
      return self.clients.openWindow(url);
    }),
  );
});
