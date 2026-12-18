// שומר את קבצי האפליקציה כדי שתיפתח מהר; תמיד מנסה קודם את הגרסה החדשה מהרשת.
const CACHE = 'chords-v30';
const SHELL = ['./', 'index.html', 'chords.js', 'setup.html', 'tuner.html', 'metronome.html', 'about.html', 'fonts/fonts.css', 'fonts/assistant-hebrew-0.woff2', 'fonts/assistant-latin-1.woff2', 'fonts/rubik-hebrew-2.woff2', 'fonts/rubik-latin-3.woff2', 'manifest.webmanifest?v=14', 'icons/am-chord-192.png', 'icons/am-chord-512.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;   // AudD, השירות ב־Cloudflare וכד׳ עוברים ישר לרשת
  e.respondWith(
    fetch(req.mode === 'navigate' ? req.url : req, { cache: 'no-cache' }).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req).then(r => r || caches.match('index.html')))
  );
});
