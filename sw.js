self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('push', e => {
  let d = {}; try { d = e.data.json(); } catch {}
  e.waitUntil((async () => {
    await self.registration.showNotification(d.titulo || 'Cuaderno del profe', { body: d.texto || 'Tenés un aviso nuevo.', icon: 'icono-192.png', badge: 'insignia.png', lang: 'es' });
    for (const c of await self.clients.matchAll({ type: 'window' })) c.postMessage('nuevo');
  })());
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil((async () => {
    const c = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))[0];
    if (c) { c.postMessage('nuevo'); return c.focus(); }
    return self.clients.openWindow('./');
  })());
});
