// Private pages and API responses are deliberately never put in an offline cache.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
// Opening the app with no connection: the app's own look, a Try again button, and a quiet
// check every 10 seconds that reloads as soon as Hoora Releases can be reached again.
const OFFLINE_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Hoora Releases · Offline</title><style>
:root{color-scheme:dark light;--bg:#151515;--ink:#f2f2f2;--muted:#a3a3a3;--line:#2c2c2c}
@media (prefers-color-scheme:light){:root{--bg:#fff;--ink:#151515;--muted:#5f5f5f;--line:#e5e5e5}}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.55 system-ui,-apple-system,Segoe UI,sans-serif}
main{max-width:460px;margin:18vh auto 0;padding:0 20px;text-align:center}
h1{margin:0 0 8px;font-size:26px}p{margin:0;color:var(--muted)}
button{margin-top:22px;padding:10px 18px;border:0;border-radius:8px;background:var(--ink);color:var(--bg);font:600 14px system-ui,sans-serif;cursor:pointer}
</style></head><body><main><h1>You’re offline</h1><p>Hoora Releases can’t be reached right now. Check your internet connection; this page reloads by itself when you are back online.</p><button type="button" onclick="location.reload()">Try again</button></main><script>
addEventListener('online',()=>location.reload());
setInterval(()=>fetch('/manifest.webmanifest?online='+Date.now(),{cache:'no-store'}).then(r=>{if(r.ok)location.reload()}).catch(()=>{}),10000);
</script></body></html>`;
self.addEventListener('fetch', (event) => {
  if (event.request.mode === 'navigate')
    event.respondWith(
      fetch(event.request).catch(
        () =>
          new Response(OFFLINE_PAGE, { headers: { 'Content-Type': 'text/html;charset=utf-8' } }),
      ),
    );
});
self.addEventListener('push', (event) => {
  let data;
  try {
    data = event.data.json();
  } catch {
    data = {};
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'Hoora Releases', {
      body: data.body || 'Open Hoora Releases for the latest updates.',
      icon: '/releases-icon-192.png',
      badge: '/releases-icon-192.png',
      tag: data.tag || 'hoora-update',
      data: {
        url:
          typeof data.url === 'string' &&
          (/^\/docs\/[a-z0-9-]+$/.test(data.url) ||
            /^\/release-notes\/[a-z0-9][a-z0-9.-]*\/[a-z0-9][a-z0-9.-]*$/.test(data.url))
            ? data.url
            : '/notifications',
      },
    }),
  );
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || '/notifications', self.location.origin);
  if (url.origin === self.location.origin) event.waitUntil(self.clients.openWindow(url.href));
});
