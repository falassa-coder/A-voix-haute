// Fonctionnement hors connexion + en-têtes qui autorisent le calcul sur plusieurs cœurs
const V = 'app-v8';
const FICHIERS = ['./', 'index.html', 'style.css', 'app.js', 'base.js', 'texte.js', 'prononciation.js', 'voix.js', 'ajout.js', 'explorer.js', 'tts-worker.js', 'manifest.webmanifest', 'icone-192.png', 'icone-512.png',
  ...['scan.esm.min.js', 'scan-worker.min.js', 'tesseract-core-simd-lstm.wasm.js', 'fra.traineddata.gz', 'literata.woff2', 'jszip.min.js', 'mammoth.browser.min.js', 'pdf.min.mjs', 'pdf.worker.min.mjs', 'lamejs.mjs', 'ort.wasm.min.mjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm', 'piper_phonemize.mjs', 'piper_phonemize.wasm', 'piper_phonemize.data']];
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(V).then((c) => c.addAll(FICHIERS.map((f) => new Request(f, { cache: 'reload' }))))); });
self.addEventListener('activate', (e) => e.waitUntil((async () => { for (const k of await caches.keys()) if (k.startsWith('app-') && k !== V) await caches.delete(k); await self.clients.claim(); })()));
const isoler = (r) => { if (!r || r.status === 0) return r; const h = new Headers(r.headers); h.set('Cross-Origin-Opener-Policy', 'same-origin'); h.set('Cross-Origin-Embedder-Policy', 'require-corp'); h.set('Cross-Origin-Resource-Policy', 'same-origin'); return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h }); };
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || !u.pathname.startsWith(new URL('./', location.href).pathname)) return;
  const gros = /\.(mjs|wasm|data|woff2|min\.js|wasm\.js|gz|zip)$/.test(u.pathname);
  e.respondWith((async () => {
    const c = await caches.open(V), dep = (await c.match(e.request)) || (await c.match(e.request, { ignoreSearch: true }));
    if (gros && dep) return isoler(dep);
    // le code : version en ligne d'abord, sinon la copie gardée
    try { const r = await fetch(e.request, gros ? {} : { cache: 'no-cache' }); if (r.ok) c.put(e.request, r.clone()).catch(() => {}); return isoler(r); }
    catch (x) { return isoler(dep || (e.request.mode === 'navigate' && (await c.match('index.html'))) || Response.error()); }
  })());
});
