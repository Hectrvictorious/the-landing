/* The Landing — service worker.
   The app shell is cached so the page opens with no signal. Every published build changes BUILD, so the phone
   notices a new version the next time the app is opened (or comes back to the screen), caches it fresh, takes over,
   and tells open pages. A page reloads only if its own build is different. Nothing ever needs reinstalling.
   data/sync.json (the sealed copy of the latest edition) is network-first with a cached fallback. The newest edition
   itself comes straight from GitHub (see app.js) and isn't handled here: the device keeps it once it has arrived.
   The app has two pages: the main one and Health (health.html). Opening either works with no signal. */
const BUILD = '20261210T032402';
const VERSION = 'landing-' + BUILD;
const SHELL = ['./', './index.html', './app.js', './page.js', './health.html', './health.js', './ring.js', './manifest.json', './icon-192.png', './icon-512.png', './apple-touch-icon.png'];
const PAGES = { 'health.html': './health.html' };   // every other address in the app opens the main page
let isUpdate = false;
const acked = new Set();

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const had = await caches.has(VERSION);
    isUpdate = !!self.registration.active && !had;
    const c = await caches.open(VERSION);
    const complete = had && (await Promise.all(SHELL.map(u => c.match(u)))).every(Boolean);
    if (!complete) {
      // ?v= makes the CDN hand over this build's files, never a copy it cached before the deploy
      await Promise.all(SHELL.map(u => fetch(new Request(u + '?v=' + BUILD, { cache: 'reload' })).then(res => {
        if (!res.ok) throw new Error(u + ' ' + res.status);
        return c.put(u, res);
      })));
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    // Only The Landing's own older builds. Other apps at this address (the Plant Book) keep their caches here too.
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== VERSION && k.startsWith('landing-')).map(k => caches.delete(k)));
    await self.clients.claim();
  })().then(() => { if (isUpdate) setTimeout(nudge, 50); }));
});

async function nudge() {
  isUpdate = false;
  const wins = await self.clients.matchAll({ type: 'window' });
  wins.forEach(c => { try { c.postMessage({ type: 'landing-updated', version: VERSION }); } catch (err) {} });
  setTimeout(() => { wins.forEach(c => { if (!acked.has(c.id) && 'navigate' in c) c.navigate(c.url).catch(() => {}); }); }, 2500);
}

self.addEventListener('message', e => {
  const d = e.data || {};
  if (d.type === 'landing-ack' && e.source) acked.add(e.source.id);
  if (d.type === 'landing-hello' && e.source) { try { e.source.postMessage({ type: 'landing-version', version: VERSION }); } catch (err) {} }
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const same = url.origin === self.location.origin;
  const isData = same && /\/data\/sync\.json$/.test(url.pathname);
  const isShell = same && (req.mode === 'navigate' || SHELL.some(p => p !== './' && url.pathname.endsWith(p.slice(1))));
  if (isData) {
    e.respondWith(fetch(req).then(res => { if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); } return res; }).catch(() => caches.match(req)));
  } else if (isShell) {
    const page = req.mode === 'navigate' ? (PAGES[url.pathname.split('/').pop()] || './') : null;
    const key = page || req;
    e.respondWith(caches.match(key, { ignoreSearch: true }).then(hit => hit || fetch(req).then(res => { if (res.ok && req.mode !== 'navigate') { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); } return res; })).catch(() => caches.match(page || './')));
  } else if (/fonts\.(googleapis|gstatic)\.com/.test(url.hostname)) {
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); return res; })));
  }
});
