// JobKit's service worker: lets the app open and work offline (and be added to a phone's home screen).
//   App files: network first, so an update shows at once; the saved copy is used when offline.
//   Pyodide (Python in the browser, from cdn.jsdelivr.net): saved the first time, then used from the cache.
//   Everything else (AI services, job boards, /api/ on your computer) is never cached.
const APP = "jobkit-app-v5-5";
const LIBS = "jobkit-libs-v1";

// Save (or refresh) every app file, so the offline copy is always one whole version, never a mix.
async function saveAll() {
  const cache = await caches.open(APP);
  const list = await (await fetch("data/files.json", { cache: "no-store" })).json();
  const files = [...new Set((Array.isArray(list) ? list : list.files || []).map((f) => f.path || f))].filter((f) => !f.endsWith("demo.json") && f !== "index.html");
  // "no-cache" asks the server; files that did not change answer quickly with "not modified"
  await Promise.all(files.map(async (f) => { try { const r = await fetch(f, { cache: "no-cache" }); if (r.ok) await cache.put(f, r); } catch { /* offline: keep the saved copy */ } }));
}
self.addEventListener("install", (event) => {
  event.waitUntil((async () => { try { await saveAll(); } catch { /* offline at install */ } self.skipWaiting(); })());
});
// The app asks for a refresh each time it starts with a connection.
self.addEventListener("message", (event) => { if (event.data?.type === "refresh") event.waitUntil(saveAll().catch(() => {})); });
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (![APP, LIBS].includes(key)) await caches.delete(key);
    await self.clients.claim();
  })());
});
self.addEventListener("fetch", (event) => {
  const req = event.request, url = new URL(req.url);
  if (req.method !== "GET") return;
  if (url.hostname === "cdn.jsdelivr.net" && url.pathname.includes("/pyodide/")) {
    event.respondWith((async () => {
      const cache = await caches.open(LIBS), hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) cache.put(req, res.clone());
      return res;
    })());
    return;
  }
  if (url.origin !== location.origin || url.pathname.startsWith("/api/") || url.pathname === "/pair") return;
  event.respondWith((async () => {
    const cache = await caches.open(APP);
    try {
      const res = await fetch(req);
      // the page itself is kept too, so the app opens offline (its key for the local server only works while that server runs)
      if (res.ok) cache.put(url.pathname.endsWith("/") || url.pathname.endsWith("index.html") ? "index.html" : req, res.clone());
      return res;
    } catch {
      // the saved page only for page loads: a script must never be answered with the page (a blank screen)
      return (await cache.match(req, { ignoreSearch: true })) || (req.mode === "navigate" ? await cache.match("index.html") : null) || Response.error();
    }
  })());
});
