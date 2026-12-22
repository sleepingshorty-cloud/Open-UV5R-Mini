// The pages without a network: always the newest from the server, and the last seen ones when there is none. Only the
// pages themselves: what builds firmware (versions, market, toolchain, sdk) is never answered from here.
const KEEP = 'pages-1';
const SHELL = ['remote.html', 'style.css', 'app.webmanifest', 'cps.js', 'lib/cps.js', 'img/app-192.png'];

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(KEEP).then(c => c.addAll(SHELL)).catch(() => {}));
});
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('pages-') && k !== KEEP) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url), path = u.pathname.slice(new URL(self.registration.scope).pathname.length);
  if (e.request.method !== 'GET' || u.origin !== location.origin || e.request.headers.has('range')) return;
  if (!/^([\w-]+\.(html|js|css|webmanifest))?$|^(lib|img)\/[\w./-]+\.(js|png)$/.test(path)) return;
  e.respondWith((async () => {
    const c = await caches.open(KEEP);
    try {
      const r = await fetch(e.request.mode === 'navigate' ? e.request : new Request(e.request, { cache: 'no-cache' }));
      if (r.ok && r.type === 'basic') e.waitUntil(c.put(u.origin + u.pathname, r.clone()));
      return r;
    } catch (err) {
      const r = await c.match(u.origin + u.pathname);
      if (r) return r;
      throw err;
    }
  })());
});
