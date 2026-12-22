const CACHE = 'workspace-pwa-v1';
const OFFLINE = '/offline.html';
const ICON = '/icons/workspace-192.png';

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const assets = await Promise.all([OFFLINE, ICON].map(async path => {
      const response = await fetch(path, {cache:'reload',redirect:'error'});
      if (!response.ok || response.headers.get('X-Workspace-Public-Asset') !== '1') throw Error('Missing public PWA asset');
      return [path,response];
    }));
    const cache = await caches.open(CACHE);
    await Promise.all(assets.map(([path,response]) => cache.put(path,response)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith('workspace-pwa-') && key !== CACHE).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  // The offline page is public. App HTML, API results and attachments always use the network.
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate' && ['/', '/window=notes-viewonly'].includes(url.pathname)) {
    event.respondWith(fetch(request).catch(async () => (await (await caches.open(CACHE)).match(OFFLINE)) || Response.error()));
  } else if (url.pathname === ICON && !url.search) {
    event.respondWith((async () => (await (await caches.open(CACHE)).match(ICON)) || fetch(request))());
  }
});

function targetPath(value) {
  return ['/?view=focus','/?view=settings','/?view=calendar'].includes(value) ? value : '/';
}

self.addEventListener('push', event => {
  let payload;
  try { payload = event.data?.json(); } catch { return; }
  if (typeof payload?.body !== 'string' || !/^[a-f0-9]{32}$/.test(payload.tag)) return;
  event.waitUntil(self.registration.showNotification('Personal Workspace', {
    body: payload.body,
    icon: ICON,
    tag: payload.tag,
    data: {target:targetPath(payload.target)},
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const path = targetPath(event.notification.data?.target);
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({type:'window',includeUncontrolled:true});
    for (const window of windows) {
      const url = new URL(window.url);
      if (url.origin === self.location.origin && url.pathname === '/'
        && !['notes','notes-viewonly','focus'].includes(url.searchParams.get('window'))) {
        try {
          const focused = await window.focus();
          focused.postMessage({type:'workspace-notification',path});
          return;
        } catch { continue; }
      }
    }
    await self.clients.openWindow(path);
  })());
});
