// Synthèse vocale dans un fil séparé : texte -> phonèmes -> voix neuronale -> MP3
import * as ort from './ort.wasm.min.mjs';
import creerPhonemes from './piper_phonemize.mjs';
import { Mp3Encoder } from './lamejs.mjs';
import { voixParId, CACHE_VOIX } from './voix.js?v=7';

ort.env.wasm.wasmPaths = new URL('./', self.location.href).href;
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1)) : 1;
ort.env.logLevel = 'error';

let charge = { url: null, session: null, cfg: null };
let tour = 0; // augmente à chaque annulation : le travail en cours s'arrête entre deux phrases
const souffle = () => new Promise((r) => setTimeout(r, 0));

// ----- téléchargement des voix (une seule fois, sans bloquer la synthèse)
const enCours = new Map();
function lire(urls, progres) {
  if (!enCours.has(urls[0])) enCours.set(urls[0], telecharger(urls, progres).finally(() => enCours.delete(urls[0])));
  return enCours.get(urls[0]);
}
async function telecharger(urls, progres) {
  let cache = null; try { cache = await caches.open(CACHE_VOIX); } catch (e) { /* cache indisponible */ }
  const deja = cache && await cache.match(urls[0]);
  if (deja) return deja.blob();
  let derniere;
  for (const u of urls) {
    try {
      const r = await fetch(u);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const total = +r.headers.get('content-length') || 0, lecteur = r.body.getReader(), bouts = []; let recu = 0, note = 0;
      for (;;) {
        const { done, value } = await lecteur.read();
        if (done) break;
        bouts.push(value); recu += value.length;
        if (progres && recu - note > 500000) { note = recu; progres(recu, total); }
      }
      if (total && recu < total && !r.headers.get('content-encoding')) throw new Error('fichier incomplet');
      const blob = new Blob(bouts);
      try { cache && await cache.put(urls[0], new Response(blob)); } catch (e) { /* stockage plein : on continue sans garder */ }
      return blob;
    } catch (e) { derniere = e; }
  }
  throw new Error('TELECHARGEMENT:' + (derniere && derniere.message));
}
async function fichiersVoix(id) {
  const v = voixParId(id);
  const cfg = await lire(v.urls.map((u) => u + '.json'));
  const modele = await lire(v.urls, (recu, total) => postMessage({ type: 'telechargement', voix: id, recu, total: total || v.mo * 1e6 }));
  postMessage({ type: 'telechargement', voix: id, fini: true });
  return { v, cfg, modele };
}
async function chargerVoix(id) {
  const v = voixParId(id);
  if (charge.url === v.urls[0]) return v;
  const f = await fichiersVoix(id);
  if (charge.session) { try { await charge.session.release(); } catch (e) { /* déjà libérée */ } charge = { url: null }; }
  const cfg = JSON.parse(await f.cfg.text());
  const session = await ort.InferenceSession.create(await f.modele.arrayBuffer(), { executionProviders: ['wasm'] });
  charge = { url: v.urls[0], session, cfg };
  return v;
}

// ----- prononciation. Ce module a une mémoire fixe qu'il ne libère pas : on en prend un neuf à chaque partie.
let brut = null;
const adresse = (n) => new URL('./' + n, self.location.href).href;
const octets = async (n) => { const r = await fetch(adresse(n)); if (!r.ok) throw new Error('fichier manquant : ' + n); return r.arrayBuffer(); };
async function phonemes(textes) {
  brut ||= Promise.all([octets('piper_phonemize.wasm'), octets('piper_phonemize.data')]).catch((e) => { brut = null; throw e; });
  const [wasmBinary, donnees] = await brut;
  const out = [];
  for (let k = 0; k < textes.length; k += 8) {
    const lot = textes.slice(k, k + 8), lignes = [];
    const m = await creerPhonemes({ print: (l) => lignes.push(l), printErr: () => {}, wasmBinary, getPreloadedPackage: () => donnees.slice(0), locateFile: (u) => adresse(u.split('/').pop()) });
    m.callMain(['-l', 'fr', '--input', JSON.stringify(lot.map((text) => ({ text }))), '--espeak_data', '/espeak-ng-data']);
    if (lignes.length !== lot.length) throw new Error('prononciation incomplète');
    for (const l of lignes) out.push(JSON.parse(l).phoneme_ids);
  }
  return out;
}

// Siwis ajoute un « s » à « plus », « lu » ou « pu » en fin de phrase : un souffle muet après la voyelle l'évite
function sansS(ids, v) {
  if (v.id !== 'siwis') return ids;
  const M = charge.cfg.phoneme_id_map, n = (c) => (M[c] ? M[c][0] : -1), fins = '.,;:!?'.split('').map(n), out = [];
  const q = ids.map((x, i) => [x, i]).filter(([x]) => x !== 0), apres = new Set();
  q.forEach(([x], k) => { if (x !== n('y') || !q[k + 1] || !fins.includes(q[k + 1][0])) return; const p = q[k - 1] && q[k - 1][0] === n('ˈ') ? q[k - 2] : q[k - 1]; if (p && (p[0] === n('l') || p[0] === n('p'))) apres.add(q[k][1]); });
  ids.forEach((x, i) => { out.push(x); if (apres.has(i)) out.push(0, n('h')); });
  return out;
}
async function dire(ids, v) {
  ids = sansS(ids, v);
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

async function synthese({ voix, phrases }, monTour) {
  const v = await chargerVoix(voix);
  const hz = charge.cfg.audio.sample_rate;
  const enc = new Mp3Encoder(1, hz, 64);
  const sorties = [], reperes = []; let n = 0;
  // une phrase longue est coupée en morceaux : [{texte, phrase, pause}]
  const morceaux = [];
  phrases.forEach((p, i) => p.dits.forEach((texte, k) => morceaux.push({ texte, i, pause: k === p.dits.length - 1 ? p.pause : 0.08 })));
  const tous = morceaux.length ? await phonemes(morceaux.map((m) => m.texte)) : [];
  let precedente = -1;
  const ecrire = (pcm) => { n += pcm.length; const b = enc.encodeBuffer(pcm); if (b.length) sorties.push(new Uint8Array(b)); };
  for (let k = 0; k < morceaux.length; k++) {
    await souffle(); if (monTour !== tour) throw new Error('ANNULE');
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
  const lettres = morceaux.reduce((a, m) => a + m.texte.length, 0);
  if (lettres > 30 && n / hz < lettres / 60) throw new Error('la voix est restée muette');
  if (!n) ecrire(new Int16Array(Math.round(hz * 0.3)));
  const fin = enc.flush(); if (fin.length) sorties.push(new Uint8Array(fin));
  return { blob: new Blob(sorties, { type: 'audio/mpeg' }), duree: n / hz, reperes };
}

let file = Promise.resolve();
onmessage = ({ data }) => {
  if (data.type === 'annuler') { tour++; return; }
  const erreur = (e) => postMessage({ type: 'erreur', id: data.id, message: String((e && e.message) || e) });
  if (data.type === 'telecharger') { fichiersVoix(data.voix).then(() => postMessage({ type: 'ok', id: data.id }), erreur); return; }
  const monTour = tour;
  file = file.then(async () => {
    if (monTour !== tour) return erreur('ANNULE');
    const t0 = performance.now();
    try { const r = await synthese(data, monTour); postMessage({ type: 'ok', id: data.id, ...r, calcul: (performance.now() - t0) / 1000 }); } catch (e) { erreur(e); }
  });
};
