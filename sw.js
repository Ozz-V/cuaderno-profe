const API = 'https://kgwwcrkawqqazajiqtiu.supabase.co/functions/v1/api';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
// Pide siempre la última versión de la página, sin quedarse con la guardada.
self.addEventListener('fetch', e => { if (e.request.mode === 'navigate') e.respondWith(fetch(e.request.url, { cache: 'no-cache' })); });
const muestra = (t, o) => self.registration.showNotification(t, { icon: 'logo-192.png', badge: 'insignia.png', image: 'aviso.png', lang: 'es', ...o });
const ventanas = () => self.clients.matchAll({ type: 'window', includeUncontrolled: true });
self.addEventListener('push', e => {
  let d = {}; try { d = e.data.json(); } catch {}
  e.waitUntil((async () => {
    await muestra(d.titulo || 'RD Padel', { body: d.texto || 'Tenés un aviso nuevo.', data: { k: d.k }, actions: d.botones || [], ...(d.tag ? { tag: d.tag, renotify: true } : {}) });
    for (const c of await ventanas()) c.postMessage('nuevo');
  })());
});
self.addEventListener('notificationclick', e => {
  const n = e.notification, k = n.data && n.data.k;
  n.close();
  e.waitUntil((async () => {
    if (e.action && k) { // respondió desde el aviso, sin abrir la app
      let t = 'No se pudo enviar', b = 'Tocá acá para responder desde la app.';
      try {
        const r = await fetch(API, { method: 'POST', body: JSON.stringify({ a: 'accion', k, r: e.action }) }), j = await r.json();
        if (r.ok) { t = 'Respuesta enviada'; b = 'Le avisamos a ' + j.para + '.'; } else b = j.error;
      } catch {}
      await muestra(t, { body: b, tag: 'respuesta', silent: true });
      for (const c of await ventanas()) c.postMessage('nuevo');
      return;
    }
    const c = (await ventanas())[0];
    if (c) { c.postMessage('nuevo'); return c.focus(); }
    return self.clients.openWindow('./');
  })());
});
