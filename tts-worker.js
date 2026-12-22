// Synthèse vocale dans un fil séparé : texte -> phonèmes -> voix neuronale -> MP3
import * as ort from './moteur/ort.wasm.min.mjs';
import creerPhonemes from './moteur/piper_phonemize.mjs';
import { Mp3Encoder } from './moteur/lamejs.mjs';
import { voixParId, CACHE_VOIX } from './voix.js';

ort.env.wasm.wasmPaths = new URL('./moteur/', self.location.href).href;
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1)) : 1;
ort.env.logLevel = 'error';

let phon = null, lignes = [];
let charge = { url: null, session: null, cfg: null };

async function lire(urls, progres) {
  const cache = await caches.open(CACHE_VOIX);
  const deja = await cache.match(urls[0]);
  if (deja) return deja.arrayBuffer();
  let derniere;
  for (const u of urls) {
    try {
      const r = await fetch(u);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const total = +r.headers.get('content-length') || 0;
      const lecteur = r.body.getReader();
      const bouts = []; let recu = 0;
      for (;;) {
        const { done, value } = await lecteur.read();
        if (done) break;
        bouts.push(value); recu += value.length;
        progres && progres(recu, total);
      }
      const blob = new Blob(bouts);
      try { await cache.put(urls[0], new Response(blob)); } catch (e) { /* stockage plein : on continue sans cache */ }
      return blob.arrayBuffer();
    } catch (e) { derniere = e; }
  }
  throw new Error('TELECHARGEMENT:' + (derniere && derniere.message));
}

async function chargerVoix(id) {
  const v = voixParId(id);
  if (!phon) {
    phon = await creerPhonemes({
      print: (l) => lignes.push(l), printErr: () => {},
      locateFile: (u) => new URL('./moteur/' + u.split('/').pop(), self.location.href).href,
    });
  }
  if (charge.url === v.urls[0]) return v;
  if (charge.session) { await charge.session.release(); charge = { url: null }; }
  const cfg = JSON.parse(new TextDecoder().decode(await lire(v.urls.map((u) => u + '.json'))));
  const modele = await lire(v.urls, (recu, total) => postMessage({ type: 'telechargement', voix: id, recu, total: total || v.mo * 1048576 }));
  postMessage({ type: 'telechargement', voix: id, fini: true });
  const session = await ort.InferenceSession.create(modele, { executionProviders: ['wasm'] });
  charge = { url: v.urls[0], session, cfg };
  return v;
}

function phonemes(textes) {
  lignes = [];
  phon.callMain(['-l', 'fr', '--input', JSON.stringify(textes.map((text) => ({ text }))), '--espeak_data', '/espeak-ng-data']);
  return lignes.map((l) => JSON.parse(l).phoneme_ids);
}

async function dire(ids, v) {
  const c = charge.cfg.inference;
  const flux = {
    input: new ort.Tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]),
    input_lengths: new ort.Tensor('int64', BigInt64Array.from([BigInt(ids.length)]), [1]),
    scales: new ort.Tensor('float32', Float32Array.from([c.noise_scale, c.length_scale, c.noise_w]), [3]),
  };
  if (v.locuteur !== null) flux.sid = new ort.Tensor('int64', BigInt64Array.from([BigInt(v.locuteur)]), [1]);
  const r = await charge.session.run(flux);
  return r[charge.session.outputNames[0]].data;
}

async function synthese({ voix, phrases }) {
  const v = await chargerVoix(voix);
  const hz = charge.cfg.audio.sample_rate;
  const enc = new Mp3Encoder(1, hz, 64);
  const sorties = [], reperes = []; let n = 0;
  // une phrase longue est coupée en morceaux : [{texte, phrase, pause}]
  const morceaux = [];
  phrases.forEach((p, i) => p.dits.forEach((texte, k) => morceaux.push({ texte, i, pause: k === p.dits.length - 1 ? p.pause : 0.08 })));
  const tous = morceaux.length ? phonemes(morceaux.map((m) => m.texte)) : [];
  let precedente = -1;
  const reste = [];
  const ecrire = (pcm) => { n += pcm.length; const b = enc.encodeBuffer(pcm); if (b.length) sorties.push(new Uint8Array(b)); };
  for (let k = 0; k < morceaux.length; k++) {
    const m = morceaux[k];
    if (m.i !== precedente) { while (precedente < m.i) { precedente++; reperes[precedente] = n / hz; } }
    const ids = tous[k];
    if (ids && ids.length > 4) {
      const f = await dire(ids, v);
      const pcm = new Int16Array(f.length + Math.round(m.pause * hz));
      let max = 0.01; for (let j = 0; j < f.length; j++) { const a = Math.abs(f[j]); if (a > max) max = a; }
      const g = 29000 / Math.max(max, 0.25);
      for (let j = 0; j < f.length; j++) pcm[j] = Math.max(-32768, Math.min(32767, f[j] * g));
      ecrire(pcm);
    }
  }
  for (let i = precedente + 1; i < phrases.length; i++) reperes[i] = n / hz;
  if (!n) ecrire(new Int16Array(Math.round(hz * 0.3)));
  const fin = enc.flush(); if (fin.length) sorties.push(new Uint8Array(fin));
  return { blob: new Blob(sorties, { type: 'audio/mpeg' }), duree: n / hz, reperes };
}

let file = Promise.resolve();
onmessage = ({ data }) => {
  file = file.then(async () => {
    const t0 = performance.now();
    try {
      if (data.type === 'charger') { await chargerVoix(data.voix); postMessage({ type: 'ok', id: data.id }); }
      else { const r = await synthese(data); postMessage({ type: 'ok', id: data.id, ...r, calcul: (performance.now() - t0) / 1000 }); }
    } catch (e) { postMessage({ type: 'erreur', id: data.id, message: String((e && e.message) || e) }); }
  });
};
