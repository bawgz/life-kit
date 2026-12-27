// Saves the app on the device so it opens without signal. The build fills in
// FILES (see vite.config.ts) with every file's hash and writes this to
// dist/sw.js, so any change to the app is a new version.
//
// A version is saved whole or not at all, then served from the device. Workout
// data isn't handled here: that's src/offline.ts, and /api always goes to the
// network.
const FILES = __FILES__; // path -> sha256
const CACHE = "lifekit-app-__VERSION__";
const SHELL = "/index.html";

async function fetchExact(path, expected) {
  // Ask for "/" since some servers redirect /index.html to it.
  const res = await fetch(path === SHELL ? "/" : path, { cache: "reload" });
  const body = await res.arrayBuffer();
  const hash = await crypto.subtle.digest("SHA-256", body);
  const hex = [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
  // Mid-deploy, or a Wi-Fi sign-in page. The browser tries again later.
  if (!res.ok || hex !== expected) throw new Error(`Unexpected contents for ${path}`);
  return new Response(body, {
    headers: { "Content-Type": res.headers.get("Content-Type") ?? "" },
  });
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const files = await Promise.all(
        Object.entries(FILES).map(async ([path, hash]) => [path, await fetchExact(path, hash)])
      );
      const cache = await caches.open(CACHE);
      await Promise.all(files.map(([path, res]) => cache.put(path, res)));
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith("lifekit-app-") && name !== CACHE) await caches.delete(name);
      }
      await self.clients.claim();
    })()
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (/^\/(api|mcp)(\/|$)/.test(url.pathname)) return;
  const path = request.mode === "navigate" ? SHELL : url.pathname;
  if (!(path in FILES)) return;
  event.respondWith(
    caches
      .open(CACHE)
      .then((cache) => cache.match(path))
      .then((saved) => saved ?? fetch(request))
  );
});
