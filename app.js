import * as B from './base.js?v=8';
import { importer, structurer, aDire, texteBrut } from './texte.js?v=8';
import { CLASSIQUES, RAYONS, lireClassique } from './explorer.js?v=8';
import { chargerPerso } from './prononciation.js?v=8';
import * as A from './ajout.js?v=8';
import { VOIX, voixParId, CACHE_VOIX } from './voix.js?v=8';

const $ = (s) => document.querySelector(s);
const el = (n, a = {}, ...e) => { const x = document.createElement(n); for (const k in a) k === 'clic' ? x.addEventListener('click', a[k]) : k === 'cl' ? (x.className = a[k]) : x.setAttribute(k, a[k]); x.append(...e.filter((y) => y != null && y !== false)); return x; };
const son = $('#son');
const CPS = 14.5; // caractères par seconde, pour estimer les durées
const pref = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* facultatif */ } } };
const duree = (s) => { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };
const dureeMots = (s) => { const m = Math.max(1, Math.round(s / 60)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };
const octets = (o) => (o > 1e9 ? (o / 1e9).toFixed(1).replace('.', ',') + ' Go' : Math.max(1, Math.round(o / 1e6)) + ' Mo');
let bulleT; const bulle = (t) => { const b = $('#bulle'); b.textContent = t; b.hidden = false; clearTimeout(bulleT); bulleT = setTimeout(() => (b.hidden = true), 3500); };

let L = null;          // livre ouvert
let chaps = [], str = [], info = new Map();
let vitesse = pref.get('vitesse', 1);
let bascule = null;    // voix en cours de téléchargement, qui remplacera l'actuelle
let lecture = false, attente = false, jeton = 0;
let ici = { c: 0, p: 0, s: 0 };
let calage = null;     // position à rétablir dès que la partie est chargée
let charge = null;     // clé de la partie dans le lecteur
let suivante = null;   // partie suivante préchargée { k, url }
let prep = null;       // préparation en cours : { de, a }
let minut = null;      // { fin } ou { chapitre: true }
const cle = (c, p) => `${L.id}|${L.genre === 'audio' ? 'src' : L.voix}|${c}|${p}`;
const sys = () => L && L.genre !== 'audio' && (L.voix || '').startsWith('sys:');
const S = (c) => (str[c] ||= L.genre === 'audio' ? { phrases: [], parties: [{ de: 0, a: 0, car: 0 }] } : structurer(chaps[c], L.decoupe || 1));

// silence en boucle : garde la lecture « vivante » (écran verrouillé) pendant qu'une partie se prépare
const SILENCE = (() => { const n = 8000, b = new DataView(new ArrayBuffer(44 + n)); const w = (o, s) => [...s].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0))); w(0, 'RIFF'); b.setUint32(4, 36 + n, true); w(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true); b.setUint32(24, 8000, true); b.setUint32(28, 8000, true); b.setUint16(32, 1, true); b.setUint16(34, 8, true); w(36, 'data'); b.setUint32(40, n, true); for (let i = 0; i < n; i++) b.setUint8(44 + i, 128); return URL.createObjectURL(new Blob([b.buffer], { type: 'audio/wav' })); })();

// ================= Fabrication de l'audio =================
let ouvrier, nJob = 0; const attend = new Map(); let occupe = null, vitesseCalcul = pref.get('calcul', null);
function envoyer(m) {
  if (!ouvrier) {
    ouvrier = new Worker('./tts-worker.js?v=8', { type: 'module' });
    ouvrier.onmessage = ({ data }) => {
      if (data.type === 'telechargement') return surTelechargement(data);
      const a = attend.get(data.id); if (!a) return; attend.delete(data.id);
      data.type === 'ok' ? a.ok(data) : a.ko(new Error(data.message));
    };
    ouvrier.onerror = (e) => { const m2 = e.message || 'moteur vocal indisponible'; ouvrier.terminate(); ouvrier = null; for (const a of attend.values()) a.ko(new Error(m2)); attend.clear(); };
  }
  return new Promise((ok, ko) => { const id = ++nJob; attend.set(id, { ok, ko }); ouvrier.postMessage({ ...m, id }); });
}
let dl = null;
function surTelechargement(d) { dl = d.fini ? null : d; majAlerte(); const x = $(`[data-dl="${d.voix}"]`); if (x) x.textContent = d.fini ? 'Téléchargée' : `Téléchargement : ${pct(d)} %`; }
const pct = (d) => Math.min(99, Math.round((d.recu / d.total) * 100));
const annuler = () => { if (ouvrier) ouvrier.postMessage({ type: 'annuler' }); };

function aFaire() {
  if (!L || L.genre === 'audio' || !L.voix || sys()) return null;
  if (attente && !info.has(cle(ici.c, ici.p))) return [ici.c, ici.p];
  if (lecture) { // garder 20 minutes d'avance
    let t = 0, c = ici.c, p = ici.p;
    while (c < chaps.length && t < 1200) { const n = S(c).parties.length; for (; p < n && t < 1200; p++) { const i = info.get(cle(c, p)); if (!i) return [c, p]; t += i.duree; } c++; p = 0; }
  }
  if (prep) { for (let c = prep.de; c < prep.a; c++) for (let p = 0; p < S(c).parties.length; p++) if (!info.has(cle(c, p))) return [c, p]; prep = null; veille(); bulle('Audio prêt : tu peux écouter hors connexion.'); }
  return null;
}
// Repère les passages préparés avec une ancienne prononciation
const texteDit = (st, pt, mode) => st.phrases.slice(pt.de, pt.a).map((x) => aDire(x.t, mode).join(' ')).join('\n');
const empreinte = (st, pt) => { let h = 7; for (const c of texteDit(st, pt)) h = (h * 31 + c.charCodeAt(0)) | 0; return h; };
const st0 = (st, pt) => st.phrases.slice(pt.de, pt.a).some((x) => /(^|\s)M\. [dl]/.test(x.t));
let anciens = [];
function chercherAnciens() {
  anciens = []; if (!L || L.genre === 'audio' || !L.voix || sys()) return;
  const finS = /\b(plus|lu|pu|put|plut|lut|voulu|absolu|salut|tribu|dessus)\s*[.,;:!?]/i;
  S(0); for (let c = 0; c < chaps.length; c++) S(c).parties.forEach((pt, p) => {
    const k = cle(c, p), i = info.get(k); if (!i) return; const dit = texteDit(S(c), pt);
    if (i.p === undefined ? dit !== texteDit(S(c), pt, 'brut') || st0(S(c), pt) || (L.voix === 'siwis' && finS.test(dit)) : i.p !== empreinte(S(c), pt)) anciens.push(k);
  });
  $('#f-anciens').hidden = !anciens.length; $('#f-anciens-t').textContent = `${anciens.length} passage${anciens.length > 1 ? 's' : ''} déjà prêt${anciens.length > 1 ? 's ont' : ' a'} encore l’ancienne prononciation.`;
}
async function refaire(cles) { // efface ces passages, sauf celui en cours d'écoute ; ils seront préparés à nouveau
  const o = cles.filter((k) => !(lecture && k === charge)); if (!o.length) return;
  if (suivante && o.includes(suivante.k)) { URL.revokeObjectURL(suivante.url); suivante = null; }
  if (o.includes(charge)) charge = null;
  await B.oter(o); for (const k of o) info.delete(k); chercherAnciens(); majChapitres(); majTemps(); pomper();
}
async function pomper() {
  if (occupe || !L) return;
  const j = aFaire(); if (!j) { majAlerte(); return; }
  const [c, p] = j, k = cle(c, p), st = S(c), pt = st.parties[p];
  occupe = k; majAlerte(); const marque = empreinte(st, pt);
  try {
    const r = await envoyer({ type: 'synth', voix: k.split('|')[1], phrases: st.phrases.slice(pt.de, pt.a).map((x) => ({ dits: aDire(x.t), pause: x.pause })) });
    const i = { duree: r.duree, reperes: r.reperes, taille: r.blob.size, p: marque };
    vitesseCalcul = vitesseCalcul ? vitesseCalcul * 0.8 + (r.calcul / r.duree) * 0.2 : r.calcul / r.duree; pref.set('calcul', vitesseCalcul);
    if (await B.get('livres', k.split('|')[0])) await B.putAudio(k, r.blob, i);
    if (L && k.startsWith(L.id + '|')) { info.set(k, i); if (attente && k === cle(ici.c, ici.p)) demarrer(ici.p, null, true); else precharger(); majChapitres(); majTemps(); }
  } catch (e) {
    if (e.message === 'ANNULE') { occupe = null; pomper(); return; }
    prep = null; veille();
    const m = /TELECHARGEMENT/.test(e.message) ? 'La voix n’a pas pu être téléchargée. Vérifie ta connexion, puis relance la lecture.' : /quota/i.test(e.name + e.message) ? 'Il n’y a plus assez d’espace sur l’appareil. Supprime l’audio d’un livre terminé.' : 'La voix n’a pas pu être fabriquée (' + e.message + ').';
    if (attente) pause(); erreur = m;
    occupe = null; majAlerte(); return;
  }
  occupe = null; pomper();
}
let erreur = null, verrou = null;
async function veille() { // garder l'écran allumé pendant une préparation
  try { if (prep && !verrou && document.visibilityState === 'visible') { verrou = await navigator.wakeLock.request('screen'); verrou.onrelease = () => (verrou = null); } else if (!prep && verrou) verrou.release(); } catch (e) { verrou = null; }
}

// ================= Lecture =================
function brancher(url) { son.loop = url === SILENCE; son.src = url; son.defaultPlaybackRate = son.playbackRate = url === SILENCE ? 1 : vitesse; son.preservesPitch = true; }
const partir = () => { const r = son.play(); if (r) r.catch((e) => { if (e.name === 'NotAllowedError') pause(); }); };
let urlActuelle = null;
function poser(k, url) { if (urlActuelle && urlActuelle !== url) URL.revokeObjectURL(urlActuelle); urlActuelle = url; charge = k; calage = null; brancher(url); }

async function demarrer(p, t = null, jouer = lecture) {
  const j = ++jeton; ici.p = p; const k = cle(ici.c, p), i = info.get(k);
  lecture = jouer; attente = false;
  if (!i) {
    charge = null; ici.s = Math.max(ici.s, S(ici.c).parties[p].de);
    if (jouer) { attente = true; erreur = null; brancher(SILENCE); partir(); }
    majBouton(); majTemps(); pomper(); return;
  }
  if (t === null) { const de = S(ici.c).parties[p].de; t = i.reperes[Math.max(0, ici.s - de)] || 0; }
  if (charge === k) { son.currentTime = t; if (jouer) partir(); }
  else {
    let url = suivante && suivante.k === k ? suivante.url : null;
    if (url) suivante = null;
    else {
      if (jouer && !son.src) { brancher(SILENCE); partir(); } // débloque le son sur iPhone dès l'appui
      const b = await B.get('audio', k); if (j !== jeton) return;
      if (!b) { info.delete(k); return demarrer(p, null, jouer); }
      url = URL.createObjectURL(b);
    }
    poser(k, url);
    if (t > 0.05) { calage = t; const caler = () => { if (charge === k && son.currentSrc !== url) return; son.removeEventListener('loadedmetadata', caler); if (charge === k) { son.currentTime = t; calage = null; } }; son.addEventListener('loadedmetadata', caler); }
    if (jouer) partir();
  }
  majBouton(); majMedia(); precharger(); pomper();
}
function prochaine() { if (ici.p + 1 < S(ici.c).parties.length) return [ici.c, ici.p + 1]; if (ici.c + 1 < chaps.length) return [ici.c + 1, 0]; return null; }
async function precharger() {
  const n = prochaine(); if (!n || !charge) return; const k = cle(...n);
  if (!info.has(k) || (suivante && suivante.k === k)) return;
  const b = await B.get('audio', k); if (!b || !L) return;
  if (suivante) URL.revokeObjectURL(suivante.url); suivante = { k, url: URL.createObjectURL(b) };
}
son.addEventListener('ended', () => {
  if (!lecture || attente) return;
  const n = prochaine();
  if (!n) { ici = { c: ici.c, p: 0, s: 0 }; L.pos.t = 0; charge = null; pause(); L.fini = true; noter(); return bulle('Fin du livre.'); }
  if (n[0] !== ici.c && minut && minut.chapitre) { minut = null; changerChapitre(n[0], false); majMinut(); return; }
  if (n[0] !== ici.c) changerChapitre(n[0], true); else { ici.s = S(ici.c).parties[n[1]].de; demarrer(n[1], 0, true); }
});
let derniereNote = 0;
son.addEventListener('timeupdate', () => {
  if (!L || !charge || attente || son.loop || calage !== null || !son.readyState) return;
  const i = info.get(charge); if (!i) return;
  if (L.genre === 'audio') L.pos.t = son.currentTime;
  const t = son.currentTime + 0.03; let s = 0; while (s + 1 < i.reperes.length && i.reperes[s + 1] <= t) s++;
  marquerPhrase(S(ici.c).parties[ici.p].de + s);
  majTemps(); verifierMinut();
  if (Date.now() - derniereNote > 5000) noter();
});
son.addEventListener('pause', () => { if (lecture && !attente && !son.ended && !son.seeking && son.readyState > 2 && document.visibilityState !== 'hidden') setTimeout(() => { if (son.paused && lecture && !attente && !sys() && !son.ended) pause(); }, 250); });

// voix de l'appareil
let paroles = null; const chargerParoles = () => { paroles = 'speechSynthesis' in window ? speechSynthesis.getVoices() : []; };
chargerParoles(); if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = () => { chargerParoles(); if ($('#d').open && $('#d').dataset.q === 'voix') feuilleVoix(); };
let muets = 0;
function parler() {
  const j = ++jeton; const ph = S(ici.c).phrases; speechSynthesis.cancel(); lecture = true; majBouton(); majMedia();
  const suite = (s) => {
    if (j !== jeton) return;
    if (s >= ph.length) { if (ici.c + 1 >= chaps.length) { ici = { c: ici.c, p: 0, s: 0 }; L.fini = true; pause(); return bulle('Fin du livre.'); } const stop = minut && minut.chapitre; if (stop) { minut = null; majMinut(); } return changerChapitre(ici.c + 1, !stop); }
    marquerPhrase(s); ici.p = ph[s].partie; majTemps(); verifierMinut(); if (j !== jeton) return; if (Date.now() - derniereNote > 5000) noter();
    const dits = aDire(ph[s].t, 'sys'); if (!dits.length) return suite(s + 1);
    const u = new SpeechSynthesisUtterance(dits.join(' ')); const v = paroles.find((x) => 'sys:' + x.voiceURI === L.voix);
    if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'fr-FR'; u.rate = vitesse;
    const debut = performance.now(), lettres = dits.join(' ').length;
    u.onend = () => { if (j !== jeton) return; const muet = lettres > 20 && performance.now() - debut < (lettres / CPS / vitesse) * 180; muets = muet ? muets + 1 : 0; if (muets >= 2) { muets = 0; ici.s = Math.max(0, s - 1); marquerPhrase(ici.s); pause(); erreur = 'Cette voix de l’appareil ne produit pas de son. Choisis une autre voix.'; return majAlerte(); } suite(s + 1); }; u.onerror = (e) => { if (j === jeton && !/interrupted|canceled/.test(e.error)) { pause(); erreur = 'Cette voix de l’appareil n’a pas répondu. Choisis-en une autre.'; majAlerte(); } };
    window._u = u; speechSynthesis.speak(u);
  };
  setTimeout(() => suite(ici.s), 60);
}

function lire() {
  if (L.genre !== 'audio' && !L.voix) return feuilleVoix(true);
  L.fini = false; erreur = null;
  if (sys()) return parler();
  if (!charge) { brancher(SILENCE); partir(); }
  demarrer(charge === cle(ici.c, ici.p) ? ici.p : partieDe(ici.s), charge === cle(ici.c, ici.p) ? son.currentTime : L.genre === 'audio' ? L.pos.t || 0 : null, true);
}
function pause() { lecture = false; attente = false; jeton++; if (son.loop) { son.loop = false; son.removeAttribute('src'); son.load(); charge = null; } else son.pause(); if (sys()) speechSynthesis.cancel(); majBouton(); majAlerte(); noter(); if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused'; }
const partieDe = (s) => { const x = S(ici.c).phrases[s]; return x ? x.partie : 0; };
function allerPhrase(s, jouer = lecture) { ici.s = s; marquerPhrase(s, true); if (!L.voix && L.genre !== 'audio') { noter(); if (jouer) lire(); return; } if (sys()) { ici.p = partieDe(s); jouer ? parler() : majTemps(); return; } demarrer(partieDe(s), null, jouer); noter(); }
function changerChapitre(c, jouer = lecture, s = 0, t = null) {
  if (c < 0 || c >= chaps.length) return;
  L.fini = false;
  if (L.genre === 'audio') L.pos.t = t || 0; ici = { c, p: 0, s }; ici.p = partieDe(s); afficherTexte(); majChapitres();
  if (L.genre === 'audio' || (L.voix && !sys())) demarrer(ici.p, L.genre === 'audio' ? t || 0 : t, jouer); else if (sys() && jouer) parler(); else { lecture = false; majBouton(); }
  marquerPhrase(s, true); majTemps(); noter();
}

// ligne de temps du chapitre
function temps() {
  const st = S(ici.c); let total = 0, pos = 0;
  st.parties.forEach((pt, p) => {
    const i = !sys() && info.get(cle(ici.c, p)); const d = i ? i.duree : pt.car / CPS;
    if (p < ici.p) pos += d; else if (p === ici.p) { if (i && charge === cle(ici.c, p)) pos += calage ?? son.currentTime; else if (i) pos += L.genre === 'audio' ? L.pos.t || 0 : i.reperes[ici.s - pt.de] || 0; else for (let s = pt.de; s < ici.s; s++) pos += st.phrases[s].t.length / CPS; }
    total += d;
  });
  return { total, pos };
}
function allerA(x) {
  const st = S(ici.c); let t = Math.max(0, x);
  for (let p = 0; p < st.parties.length; p++) {
    const pt = st.parties[p], i = !sys() && info.get(cle(ici.c, p)), d = i ? i.duree : pt.car / CPS;
    if (t < d || p === st.parties.length - 1) {
      if (i) { t = Math.min(t, d - 0.2); let s = 0; while (s + 1 < i.reperes.length && i.reperes[s + 1] <= t) s++; ici.s = pt.de + s; marquerPhrase(ici.s, true); if (L.genre === 'audio') L.pos.t = t; return demarrer(p, t, lecture); }
      let s = pt.de; while (s + 1 < pt.a && t > st.phrases[s].t.length / CPS) { t -= st.phrases[s].t.length / CPS; s++; }
      return allerPhrase(s);
    }
    t -= d;
  }
}
const sauter = (d) => { const { pos, total } = temps(); if (pos + d >= total && ici.c + 1 < chaps.length) return changerChapitre(ici.c + 1); if (pos + d < 0 && pos < 3 && ici.c > 0) return changerChapitre(ici.c - 1); allerA(pos + d); };

function verifierMinut() { if (minut && minut.fin && Date.now() >= minut.fin) { minut = null; pause(); } majMinut(); }
function majMinut() { $('#b-minuterie').textContent = !minut ? 'Minuterie' : minut.chapitre ? 'Fin du chapitre' : `Arrêt dans ${Math.max(1, Math.ceil((minut.fin - Date.now()) / 60000))} min`; }

async function noter() {
  if (!L) return; derniereNote = Date.now();
  L.pos = { c: ici.c, s: ici.s, t: L.genre === 'audio' ? L.pos.t || 0 : 0 }; L.vu = Date.now();
  pref.set('pos:' + L.id, { ...L.pos, vu: L.vu }); // copie immédiate, au cas où la page se ferme
  const l = L; await B.put('livres', l.id, l).catch(() => {});
}

// ================= Écran de lecture =================
let spans = [], actif = null, defilManuel = 0;
function afficherTexte() {
  const a = $('#texte'), st = S(ici.c); a.replaceChildren(); spans = []; actif = null; $('.page').scrollTop = 0; a.className = '';
  $('#l-sous').textContent = L.chapitres[ici.c].titre;
  if (L.genre === 'audio') { a.className = 'audio-seul'; a.append(el('h2', {}, L.chapitres[ici.c].titre), el('p', {}, L.auteur || L.titre)); return; }
  if (!chaps[ici.c].blocs[0].h) a.append(el('h2', {}, L.chapitres[ici.c].titre));
  let b = -1, p;
  st.phrases.forEach((x, i) => { if (x.b !== b) { b = x.b; p = el(x.h ? 'h2' : 'p'); a.append(p); } const s = el('span', { cl: 's', 'data-s': i }, x.t.replace(/« /g, '«\u00a0').replace(/ ([»?!;:])/g, '\u00a0$1')); spans.push(s); p.append(s, ' '); });
}
function marquerPhrase(s, force) {
  ici.s = s; if (document.visibilityState === 'hidden' && !force) return;
  const x = spans[s]; if (!x || (x === actif && !force)) return;
  if (actif) actif.classList.remove('ici'); actif = x; x.classList.add('ici');
  if (force || Date.now() - defilManuel > 6000) { const pg = $('.page'), r = x.getBoundingClientRect(), q = pg.getBoundingClientRect(); if (force || r.top < q.top + 70 || r.bottom > q.bottom - 70) pg.scrollTo({ top: pg.scrollTop + r.top - q.top - q.height * 0.3, behavior: force || matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }); }
}
for (const e of ['wheel', 'touchmove']) $('.page').addEventListener(e, () => (defilManuel = Date.now()), { passive: true });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { if (L) { marquerPhrase(ici.s, true); majTemps(); majChapitres(); } veille(); } else noter(); });
$('#texte').addEventListener('click', (e) => { const s = e.target.closest('.s'); if (s && !String(getSelection())) allerPhrase(+s.dataset.s, true); });

function majBouton() { const b = $('#b-lire'); b.querySelector('use').setAttribute('href', lecture ? '#i-pause' : '#i-play'); b.setAttribute('aria-label', lecture ? 'Pause' : 'Lire'); b.classList.toggle('attend', attente); majAlerte(); }
let glisse = false;
function majTemps() { if (!L || document.visibilityState === 'hidden') return; const { total, pos } = temps(); if (!glisse) $('#curseur').value = total ? (pos / total) * 1000 : 0; $('#t-pos').textContent = duree(pos / vitesse); $('#t-reste').textContent = '−' + duree((total - pos) / vitesse); positionMedia(total, pos); }
function avancement(de = 0, a = chaps.length) { let f = 0, t = 0; for (let c = de; c < a; c++) S(c).parties.forEach((pt, p) => { t += pt.car; if (info.has(cle(c, p))) f += pt.car; }); return { f, t }; }
function majAlerte() {
  const a = $('#alerte'); let t = null, b = null;
  const nomV = L && L.voix && !sys() && L.genre !== 'audio' ? voixParId(L.voix).nom : '';
  if (bascule) { t = `${voixParId(bascule).nom} se télécharge${dl && dl.voix === bascule ? ` : ${pct(dl)} %` : ''}${lecture && !attente ? `. ${nomV || 'La lecture'} continue en attendant.` : ''}`; b = el('button', { cl: 'lien', clic: () => { bascule = null; if (son.loop && !attente) { son.loop = false; son.pause(); } majAlerte(); } }, 'Annuler'); }
  else if (dl) t = `Téléchargement de la voix : ${pct(dl)} % (une seule fois)`;
  else if (erreur) { t = erreur; b = el('button', { cl: 'lien', clic: () => { erreur = null; majAlerte(); } }, 'OK'); }
  else if (prep) { const { f, t: tt } = avancement(prep.de, prep.a); const r = ((tt - f) / CPS) * (vitesseCalcul || 0.4); t = `Préparation de l’audio : ${Math.floor((f / tt) * 100)} %, encore ${dureeMots(r)}. Garde cette page ouverte.`; b = el('button', { cl: 'lien', clic: () => { prep = null; veille(); majAlerte(); } }, 'Arrêter'); }
  else if (attente) t = `${nomV} prépare la suite…`;
  a.hidden = !t; if (!t) { a.dataset.q = ''; return; }
  const q = (bascule ? 'b' : dl ? 'd' : erreur ? 'e' : prep ? 'p' : 'a'); // on garde le même bouton tant que le message est du même type
  if (a.dataset.q === q) a.firstChild.textContent = t; else { a.dataset.q = q; a.replaceChildren(el('span', {}, t), b || ''); }
}
const joliDuree = (s) => dureeMots(s / vitesse);
function dureeLivre(c0 = 0) { // durée réelle des parties prêtes, estimation calée sur elles pour le reste
  if (L.genre === 'audio') return L.chapitres.slice(c0).reduce((a, c) => a + c.duree, 0);
  let d = 0, k = 0, reste = 0; const ia = L.voix && !sys();
  for (let c = 0; c < chaps.length; c++) S(c).parties.forEach((pt, p) => { const i = ia && info.get(cle(c, p)); if (i) { k += pt.car; d += i.duree; } });
  const v = k > 1500 ? d / k : 1 / CPS; let t = 0;
  for (let c = c0; c < chaps.length; c++) S(c).parties.forEach((pt, p) => { const i = ia && info.get(cle(c, p)); if (i) t += i.duree; else reste += pt.car; });
  return t + reste * v;
}
let lignesChap = [];
function construireCote() {
  $('#f-couv').replaceChildren(couverture(L));
  lignesChap = L.chapitres.map((x, c) => { const d = el('small'); const b = el('button', { clic: () => { changerChapitre(c); vue('texte'); } }, el('span', { cl: 'n' }, x.titre), d); return { b, d }; });
  $('#f-chap').replaceChildren(...lignesChap.map((x) => x.b)); majMarques();
}
function majMarques() {
  const m = L.marques || [], z = $('#f-marques'); if (!m.length) return z.replaceChildren();
  z.replaceChildren(el('h2', {}, 'Marque-pages'), ...m.map((x, i) => el('div', { cl: 'marque' }, el('button', { clic: () => { changerChapitre(x.c, lecture, x.s, L.genre === 'audio' ? x.t : null); vue('texte'); } }, el('span', {}, L.chapitres[x.c].titre), el('small', {}, x.x)), el('button', { cl: 'lien', clic: () => { m.splice(i, 1); noter(); majMarques(); } }, 'Retirer'))));
}
function majChapitres() {
  if (!L || document.visibilityState === 'hidden') return; const ia = L.genre !== 'audio' && L.voix && !sys();
  lignesChap.forEach(({ b, d }, c) => {
    b.classList.toggle('ici', c === ici.c); c === ici.c ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current');
    if (L.genre === 'audio') { d.textContent = duree(L.chapitres[c].duree / vitesse); return; }
    const n = S(c).parties.length; let f = 0; if (ia) for (let p = 0; p < n; p++) if (info.has(cle(c, p))) f++;
    d.textContent = joliDuree(L.chapitres[c].car / CPS) + (f && f < n ? ` · ${Math.max(1, Math.floor((f / n) * 100))} %` : ''); d.className = f === n ? 'pret' : '';
  });
  const tot = dureeLivre(), avant = tot - dureeLivre(ici.c), lu = L.fini ? tot : Math.min(tot, avant + temps().pos); L.duree = tot; L.lu = tot ? lu / tot : 0;
  $('#f-duree').textContent = joliDuree(tot); $('#f-duree2').textContent = `d’écoute au total${vitesse !== 1 ? ` à ${String(vitesse).replace('.', ',')}×` : ''} · ${L.chapitres.length} chapitre${L.chapitres.length > 1 ? 's' : ''}`;
  $('#f-lu').style.width = L.lu * 100 + '%'; $('#f-lu-t').textContent = L.lu < 0.002 ? 'Pas encore commencé' : L.fini ? 'Terminé' : `${Math.floor(L.lu * 100)} % écouté, il reste ${joliDuree(tot - lu)}`;
  $('#f-audio').hidden = !ia; if (ia) { const { f, t } = avancement(); $('#f-pret').style.width = (f / t) * 100 + '%'; $('#f-pret-t').textContent = f >= t ? 'Tout l’audio est prêt, même sans connexion.' : `Audio prêt : ${Math.floor((f / t) * 100)} %. Prépare le reste pour écouter écran verrouillé ou sans connexion.`; $('#b-preparer').hidden = f >= t; $('#b-preparer').textContent = prep ? 'Arrêter la préparation' : 'Préparer tout le livre'; }
}
function vue(v) { $('#lecteur').dataset.vue = v; document.querySelectorAll('.onglets button').forEach((b) => (b.dataset.vers === v ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'))); if (v === 'texte') marquerPhrase(ici.s, true); else majChapitres(); }
document.querySelectorAll('.onglets button').forEach((b) => (b.onclick = () => vue(b.dataset.vers)));
$('#b-preparer').onclick = () => { if (prep) { prep = null; annuler(); } else { prep = { de: 0, a: chaps.length }; erreur = null; } veille(); majAlerte(); majChapitres(); pomper(); };

function majMedia() {
  if (!('mediaSession' in navigator) || !L) return; const m = navigator.mediaSession;
  m.metadata = new MediaMetadata({ title: L.chapitres[ici.c].titre, artist: L.auteur || 'À voix haute', album: L.titre, artwork: [{ src: 'icone-512.png', sizes: '512x512', type: 'image/png' }] });
  m.playbackState = lecture ? 'playing' : 'paused';
}
function positionMedia(total, pos) { try { navigator.mediaSession.setPositionState({ duration: Math.max(total, pos), position: Math.max(0, pos), playbackRate: vitesse }); } catch (e) { /* facultatif */ } }
if ('mediaSession' in navigator) for (const [a, f] of Object.entries({ play: () => lire(), pause: () => pause(), seekbackward: (d) => sauter(-(d.seekOffset || 15)), seekforward: (d) => sauter(d.seekOffset || 30), previoustrack: () => sauter(-15), nexttrack: () => sauter(30), seekto: (d) => allerA(d.seekTime) })) try { navigator.mediaSession.setActionHandler(a, (d) => L && f(d || {})); } catch (e) { /* non géré */ }

async function ouvrirLivre(id, jouer = false) {
  if (jouer) { brancher(SILENCE); partir(); } // l’appui autorise le son sur iPhone avant l’ouverture du livre
  const l = await B.get('livres', id); if (!l) return biblio();
  chaps = await B.chapitres(id, l.chapitres.length); info = await B.infos(id + '|'); str = []; charge = null; erreur = null; prep = null; minut = null;
  const q = pref.get('pos:' + id, null); if (q && q.vu >= (l.vu || 0) && q.c < l.chapitres.length) l.pos = { c: q.c, s: q.s, t: q.t };
  if (l.genre !== 'audio') {
    // audios vides laissés par la version 2 : à refaire
    const vides = []; for (const [k, i] of info) { const [, , c, p] = k.split('|').map(Number); const pt = chaps[c] && structurer(chaps[c], l.decoupe || 1).parties[p]; if (!pt || (pt.car > 40 && i.duree < pt.car / 60)) vides.push(k); }
    if (vides.length) { await B.oter(vides); for (const k of vides) info.delete(k); }
    if (!info.size) l.decoupe = 2;
  }
  L = l; ici = { c: l.pos.c, p: 0, s: l.pos.s }; ici.p = partieDe(ici.s); lecture = attente = false;
  $('#biblio').hidden = true; $('#lecteur').hidden = false; $('#l-titre').textContent = l.titre; document.title = l.titre;
  if (location.hash !== '#' + id) history.pushState(null, '', '#' + id);
  bascule = null; construireCote(); afficherTexte(); majChapitres(); majReglages(); majBouton(); majMinut(); majTemps(); $('#f-anciens').hidden = true; setTimeout(chercherAnciens, 600); vue(l.vu && (l.pos.c || l.pos.s || l.pos.t) ? 'texte' : 'livre'); if (jouer) { if (!L.voix || sys()) { son.loop = false; son.pause(); } lire(); }
}
function fermerLivre() { if (!L) return; pause(); annuler(); bascule = null; prep = null; veille(); if (suivante) { URL.revokeObjectURL(suivante.url); suivante = null; } son.removeAttribute('src'); charge = null; L = null; }
function majReglages() { const v = L.genre === 'audio' ? null : L.voix; $('#b-voix').hidden = L.genre === 'audio'; $('#b-voix').textContent = !v ? 'Choisir une voix' : 'Voix : ' + (sys() ? ((paroles.find((x) => 'sys:' + x.voiceURI === v) || {}).name || 'appareil').replace(/^Microsoft |\s*Online.*$/g, '') : voixParId(v).nom); $('#b-vitesse').textContent = String(vitesse).replace('.', ',') + '×'; }

// ================= Feuilles =================
function feuille(titre, q, ...e) { $('#d-titre').textContent = titre; $('#d-corps').replaceChildren(...e.filter(Boolean)); const d = $('#d'); d.dataset.q = q; if (!d.open) d.showModal(); }
const fermerF = () => $('#d').close();
$('#d-fermer').onclick = fermerF; $('#d').addEventListener('click', (e) => { if (e.target === $('#d')) fermerF(); });
$('#d').addEventListener('close', () => { essaiSon.pause(); if ('speechSynthesis' in window && !lecture) speechSynthesis.cancel(); });

const persos = () => pref.get('prononciation', {}); chargerPerso(persos());
$('#b-anciens').onclick = () => { const n = anciens.length; refaire([...anciens]).then(() => bulle(`${n} passage${n > 1 ? 's' : ''} à refaire. Lance la lecture ou la préparation.`)); };
function feuillePrononciation(mot = '', dit = '') {
  const m = el('input', { cl: 'champ', id: 'p-m', value: mot, placeholder: 'Exemple : Koulikoro', autocapitalize: 'off' }), d = el('input', { cl: 'champ', id: 'p-d', value: dit, placeholder: 'Exemple : coulicoro', autocapitalize: 'off' }), o = persos();
  const voixEssai = !L.voix || sys() ? null : L.voix;
  const ecouter = el('button', { cl: 'bouton', clic: async () => {
    const t = (d.value || m.value).trim(); if (!t) return bulle('Écris d’abord un mot.');
    if (lecture) pause(); if (!voixEssai) { if ('speechSynthesis' in window) { const u = new SpeechSynthesisUtterance(t); const v = paroles.find((x) => 'sys:' + x.voiceURI === L.voix); if (v) u.voice = v; u.lang = v ? v.lang : 'fr-FR'; speechSynthesis.speak(u); } return; }
    annuler(); ecouter.disabled = true; essaiSon.src = SILENCE; essaiSon.play().catch(() => {});
    try { const r = await envoyer({ type: 'synth', voix: voixEssai, phrases: [{ dits: d.value.trim() ? [t + '.'] : aDire(t), pause: 0.2 }] }); if ($('#d').open) { essaiSon.src = URL.createObjectURL(r.blob); essaiSon.play().catch(() => {}); } } catch (e) { bulle('Essai impossible.'); }
    ecouter.disabled = false; pomper();
  } }, 'Écouter');
  const garder = async (x) => {
    const avant = new Set(anciens); pref.set('prononciation', x); chargerPerso(x); chercherAnciens();
    const o2 = anciens.filter((k) => !avant.has(k)); feuillePrononciation(); await refaire(o2); return o2.length;
  };
  const ok = el('button', { cl: 'bouton fort', clic: async () => {
    const a = m.value.trim().toLowerCase(), b = d.value.trim(); if (!/^\p{L}+(-\p{L}+)*$/u.test(a) || !/\p{L}/u.test(b)) return bulle('Écris un seul mot, puis comment il se dit.');
    const n = await garder({ ...persos(), [a]: b }); bulle(n ? `Enregistré. ${n} passage${n > 1 ? 's' : ''} de ce livre sera refait.`.replace('passages de ce livre sera refait', 'passages de ce livre seront refaits') : 'Enregistré.');
  } }, 'Enregistrer');
  feuille('Prononciation', 'prononciation', el('p', {}, 'Écris le mot, puis comme il se dit, avec des lettres simples. La correction vaut pour tous tes livres.'), el('label', { for: 'p-m' }, 'Mot mal lu'), m, el('label', { for: 'p-d' }, 'Il se dit'), d, el('div', { cl: 'actions' }, ok, ecouter),
    Object.keys(o).length ? el('h3', {}, 'Tes corrections') : null, ...Object.entries(o).map(([a, b]) => el('div', { cl: 'marque' }, el('button', { clic: () => feuillePrononciation(a, b) }, el('span', {}, a), el('small', {}, b)), el('button', { cl: 'lien', clic: () => { const x = persos(); delete x[a]; garder(x); } }, 'Retirer'))));
}
const essaiSon = new Audio(); const PHRASE = 'Bonjour ! Je vais te lire ce livre, installe-toi confortablement.';
async function ecouterVoix(id, b) {
  if (lecture) pause(); annuler(); b.disabled = true; const t = b.textContent; b.textContent = 'Un instant…';
  essaiSon.src = SILENCE; essaiSon.play().catch(() => {});
  try { const r = await envoyer({ type: 'synth', voix: id, phrases: [{ dits: [PHRASE], pause: 0.2 }] }); if ($('#d').open) { essaiSon.src = URL.createObjectURL(r.blob); essaiSon.play().catch(() => {}); } }
  catch (e) { if (e.message !== 'ANNULE') bulle(/TELECH/.test(e.message) ? 'Téléchargement impossible : vérifie ta connexion.' : 'Essai impossible : ' + e.message); }
  b.disabled = false; b.textContent = t; pomper();
}
let puisLire = false;
async function voixGardee(id) { try { return !!(await (await caches.open(CACHE_VOIX)).match(voixParId(id).urls[0])); } catch (e) { return false; } }
async function choisirVoix(v) {
  const jouait = lecture || puisLire, livre = L; puisLire = false; fermerF(); bascule = null; erreur = null;
  if (v === L.voix) return jouait && !lecture ? lire() : undefined;
  if (!v.startsWith('sys:') && !(await voixGardee(v))) {
    // la voix actuelle continue de lire pendant le téléchargement
    if (!L.voix && !lecture) { brancher(SILENCE); partir(); } // garde l'autorisation de jouer du son
    bascule = v; majAlerte();
    try { await envoyer({ type: 'telecharger', voix: v }); } catch (e) { if (bascule === v) { bascule = null; dl = null; erreur = 'La voix n’a pas pu être téléchargée. Vérifie ta connexion et réessaie.'; if (son.loop) pause(); majAlerte(); } return; }
    if (bascule !== v || L !== livre) return; bascule = null;
  }
  const joue = jouait || lecture; if (lecture) pause();
  annuler(); prep = null; veille(); L.voix = v; charge = null; if (suivante) { URL.revokeObjectURL(suivante.url); suivante = null; } ici.p = partieDe(ici.s); pref.set('voix', v); setTimeout(chercherAnciens, 300);
  majReglages(); majChapitres(); majTemps(); majAlerte(); noter(); if (joue) lire(); else { if (son.loop) { son.loop = false; son.pause(); } bulle('Voix choisie.'); }
}
async function feuilleVoix(apres = false) {
  puisLire = apres; let gardees = new Set();
  try { gardees = new Set((await (await caches.open(CACHE_VOIX)).keys()).map((r) => r.url)); } catch (e) { /* cache absent */ }
  const ligne = (nom, sous, v, essai, dlId) => { const b = el('button', { cl: 'bouton', 'aria-label': 'Écouter ' + nom, clic: () => essai(b) }, 'Écouter'); return el('div', { cl: 'voix' }, el('div', {}, el('b', {}, nom), el('small', dlId ? { 'data-dl': dlId } : {}, sous)), b, el('button', { cl: 'bouton' + (L.voix === v ? ' fort' : ''), 'aria-label': 'Choisir ' + nom, clic: () => choisirVoix(v) }, L.voix === v ? 'Choisie' : 'Choisir')); };
  const parles = (v) => { if (lecture) pause(); speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(PHRASE); u.voice = v; u.lang = v.lang; u.rate = vitesse; speechSynthesis.speak(u); };
  const propre = (n) => n.replace(/^Microsoft /, '').replace(/ Online \(Natural\).*$/, ' (naturelle)').replace(/ - (French|français).*$/i, '');
  const fr = paroles.filter((v) => /^fr/i.test(v.lang)), autres = paroles.filter((v) => !/^fr/i.test(v.lang));
  let sel; if (autres.length) { sel = el('select', { cl: 'champ', 'aria-label': 'Voix dans une autre langue' }, el('option', { value: '' }, 'Livre dans une autre langue…'), ...autres.map((v) => { const o = el('option', { value: 'sys:' + v.voiceURI }, `${v.lang} : ${propre(v.name)}`); if (L.voix === 'sys:' + v.voiceURI) o.selected = true; return o; })); sel.onchange = () => sel.value && choisirVoix(sel.value); }
  feuille('Voix', 'voix',
    el('h3', {}, 'Pour écouter partout, écran verrouillé compris'), el('p', {}, 'Voix gratuites, fabriquées sur ton appareil. Le premier usage télécharge la voix.'),
    ...VOIX.map((v) => ligne(v.nom, `${v.genre} · ${v.note} · ${gardees.has(v.urls[0]) ? 'Téléchargée' : v.mo + ' Mo'}`, v.id, (b) => ecouterVoix(v.id, b), v.id)),
    el('button', { cl: 'bouton large espace', clic: () => feuillePrononciation() }, 'Corriger une prononciation'),
    el('h3', {}, 'Voix de cet appareil, écran allumé'), el('p', {}, fr.length ? 'Démarrage immédiat, mais la lecture s’arrête en général quand l’écran se verrouille.' : 'Aucune voix française trouvée ici. Sur PC, le navigateur Edge en propose de très naturelles.'),
    ...fr.map((v) => ligne(propre(v.name), v.lang + (v.localService ? '' : ' · connexion nécessaire'), 'sys:' + v.voiceURI, () => parles(v))), sel);
}
$('#b-voix').onclick = () => feuilleVoix();
$('#b-vitesse').onclick = () => feuille('Vitesse', 'vitesse', el('div', { cl: 'grille' }, ...[0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2].map((v) => el('button', { cl: 'bouton' + (v === vitesse ? ' fort' : ''), clic: () => { vitesse = v; pref.set('vitesse', v); if (!son.loop) son.playbackRate = v; son.defaultPlaybackRate = v; if (sys() && lecture) parler(); majReglages(); majTemps(); majChapitres(); fermerF(); } }, String(v).replace('.', ',') + '×'))));
$('#b-minuterie').onclick = () => { const m = (x) => () => { minut = x && (x === 'c' ? { chapitre: true } : { fin: Date.now() + x * 60000 }); majMinut(); fermerF(); }; feuille('Arrêter la lecture dans', 'minuterie', el('div', { cl: 'grille' }, ...[10, 20, 30, 60].map((x) => el('button', { cl: 'bouton', clic: m(x) }, x + ' min'))), el('div', { cl: 'pile' }, el('button', { cl: 'bouton', clic: m('c') }, 'À la fin du chapitre'), minut && el('button', { cl: 'bouton', clic: m(null) }, 'Annuler la minuterie'))); };
$('#b-signet').onclick = () => { (L.marques ||= []).push({ c: ici.c, s: ici.s, t: son.currentTime || 0, x: L.genre === 'audio' ? duree(son.currentTime || 0) : S(ici.c).phrases[ici.s].t.slice(0, 90) }); noter(); majMarques(); bulle('Marque-page ajouté.'); };
function telecharger(blob, nom) { const a = el('a', { href: URL.createObjectURL(blob), download: nom.replace(/[\\/:*?"<>|]+/g, ' ').slice(0, 90) }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
async function exporterMp3() {
  const n = S(ici.c).parties.length, k = Array.from({ length: n }, (_, p) => cle(ici.c, p));
  if (k.some((x) => !info.has(x))) return bulle('Prépare d’abord l’audio de ce chapitre.');
  telecharger(new Blob(await Promise.all(k.map((x) => B.get('audio', x))), { type: 'audio/mpeg' }), `${L.titre} - ${String(ici.c + 1).padStart(2, '0')} ${L.chapitres[ici.c].titre}.mp3`);
}
async function exporterTout() {
  await noter(); const v = L.genre === 'audio' ? 'src' : L.voix, audio = [], blobs = [];
  for (const [k, i] of info) { const q = k.split('|'); if (q[1] !== v) continue; const b = await B.get('audio', k); if (!b) continue; audio.push({ k: q.slice(1).join('|'), i, n: b.size, type: b.type }); blobs.push(b); }
  const tete = new TextEncoder().encode(JSON.stringify({ livre: L, chaps, audio })); const n = new Uint8Array(4); new DataView(n.buffer).setUint32(0, tete.length, true);
  telecharger(new Blob(['AVHAUTE1', n, tete, ...blobs], { type: 'application/octet-stream' }), L.titre + '.avh');
}
async function importerAvh(f) {
  if ((await f.slice(0, 8).text()) !== 'AVHAUTE1') throw new Error('Ce fichier .avh n’est pas valide.');
  const n = new DataView(await f.slice(8, 12).arrayBuffer()).getUint32(0, true); const d = JSON.parse(await f.slice(12, 12 + n).text());
  const id = d.livre.id; let o = 12 + n;
  for (let c = 0; c < d.chaps.length; c++) await B.put('chapitres', `${id}:${c}`, d.chaps[c]);
  await B.put('livres', id, d.livre);
  for (let i = 0; i < d.audio.length; i++) { const a = d.audio[i]; await B.putAudio(`${id}|${a.k}`, new Blob([await f.slice(o, o + a.n).arrayBuffer()], { type: a.type }), a.i); o += a.n; if (i % 10 === 0) etat(`Import de « ${d.livre.titre} » : ${Math.round((i / d.audio.length) * 100)} %`); }
}
async function feuilleOptions() {
  const txt = L.genre !== 'audio', ia = txt && L.voix && !sys(); let poids = 0; for (const i of info.values()) poids += i.taille || 0;
  const lancer = (de, a) => { prep = { de, a }; erreur = null; veille(); fermerF(); majAlerte(); majChapitres(); pomper(); };
  const conf = (b, txt2, fn) => { b.textContent = txt2; b.onclick = fn; };
  const sup = el('button', { cl: 'bouton danger' }, 'Supprimer ce livre'); sup.onclick = () => conf(sup, 'Appuie encore pour supprimer définitivement', async () => { const id = L.id; fermerF(); fermerLivre(); await B.effacer(id); try { localStorage.removeItem('pos:' + id); } catch (e) { /* facultatif */ } location.hash = ''; biblio(); });
  const vid = el('button', { cl: 'bouton' }, `Libérer ${octets(poids)} d’audio`); vid.onclick = () => conf(vid, 'Appuie encore : il faudra préparer à nouveau', async () => { pause(); prep = null; charge = null; suivante = null; await B.effacer(L.id, true); info = new Map(); L.decoupe = 2; str = []; ici.p = partieDe(ici.s); noter(); majChapitres(); majTemps(); fermerF(); bulle('Audio supprimé, le livre est toujours là.'); });
  const ti = el('input', { cl: 'champ', value: L.titre, 'aria-label': 'Titre' }), au = el('input', { cl: 'champ', value: L.auteur || '', 'aria-label': 'Auteur', placeholder: 'Auteur' });
  const ren = () => { L.titre = ti.value.trim() || L.titre; L.auteur = au.value.trim(); $('#l-titre').textContent = L.titre; noter(); }; ti.onchange = au.onchange = ren;
  const orig = await B.get('fichiers', L.id);
  feuille('Gérer ce livre', 'options',
    ia && el('h3', {}, 'Préparer seulement une partie'), ia && el('div', { cl: 'actions' }, el('button', { cl: 'bouton', clic: () => lancer(ici.c, ici.c + 1) }, 'Préparer ce chapitre')),
    el('h3', {}, 'Emporter ailleurs'), el('p', {}, 'Le fichier .avh contient le livre, l’audio déjà prêt et ta position. Ouvre-le dans l’application sur ton autre appareil.'),
    el('div', { cl: 'actions' }, el('button', { cl: 'bouton', clic: () => exporterTout() }, 'Envoyer vers un autre appareil'), ia && el('button', { cl: 'bouton', clic: exporterMp3 }, 'MP3 du chapitre'), orig && el('button', { cl: 'bouton', clic: () => telecharger(orig.blob, orig.nom) }, 'Fichier d’origine')),
    el('h3', {}, 'Titre et auteur'), ti, au, el('div', { cl: 'pile' }, txt && poids > 0 && vid, sup));
}
$('#b-options').onclick = feuilleOptions;
$('#b-lire').onclick = () => (lecture ? pause() : lire());
$('#b-moins').onclick = () => sauter(-15); $('#b-plus').onclick = () => sauter(30);
$('#b-prec').onclick = () => (temps().pos > 4 || ici.c === 0 ? changerChapitre(ici.c) : changerChapitre(ici.c - 1)); $('#b-suiv').onclick = () => changerChapitre(ici.c + 1);
$('#curseur').oninput = () => { glisse = true; $('#t-pos').textContent = duree((temps().total * $('#curseur').value) / 1000 / vitesse); };
$('#curseur').onchange = () => { glisse = false; allerA((temps().total * $('#curseur').value) / 1000); };
$('#fermer').onclick = async () => { majChapitres(); await noter(); fermerLivre(); history.pushState(null, '', location.pathname + location.search); biblio(); };
addEventListener('popstate', () => { const h = location.hash.slice(1); if (h) { if (!L || L.id !== h) { fermerLivre(); ouvrirLivre(h); } } else { fermerLivre(); biblio(); } });
addEventListener('keydown', (e) => { if (!L || $('#d').open || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || e.ctrlKey || e.metaKey) return; if (e.code === 'Space' && e.target.tagName !== 'BUTTON') { e.preventDefault(); lecture ? pause() : lire(); } if (e.key === 'ArrowLeft') sauter(-15); if (e.key === 'ArrowRight') sauter(30); });

// ================= Bibliothèque =================
const TEINTES = ['#2f5fd0', '#0f7f86', '#7a3fc0', '#a82f6b', '#1f7a4d', '#4a54b8', '#8a2f8f', '#23708f'];
const teinte = (l) => TEINTES[[...l.id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % TEINTES.length];
const couverture = (l) => { const cv = el('div', { cl: 'couv', 'aria-hidden': 'true' }, el('b', {}, l.titre)); cv.style.background = teinte(l); return cv; };
const totalDe = (l) => l.duree || l.chapitres.reduce((a, c) => a + (c.duree || c.car / CPS), 0);
const reste = (l) => { const m = Math.max(1, Math.round((totalDe(l) * (1 - (l.lu || 0))) / 60)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };
const TYPES = { epub: 'EPUB', pdf: 'PDF', docx: 'Document Word', txt: 'Texte', md: 'Texte', html: 'Page web', htm: 'Page web', srt: 'Sous-titres', vtt: 'Sous-titres' };
const typeDe = (nom) => TYPES[(nom.split('.').pop() || '').toLowerCase()] || 'Texte';
async function biblio() {
  document.title = 'À voix haute'; $('#lecteur').hidden = true; $('#biblio').hidden = false;
  const ls = (await B.tous('livres')).sort((a, b) => (b.vu || b.ajout) - (a.vu || a.ajout));
  for (const l of ls) if (!l.type) { const f = l.genre === 'audio' ? null : await B.get('fichiers', l.id); l.type = l.genre === 'audio' ? 'Livre audio' : f ? typeDe(f.nom) : 'Texte'; await B.put('livres', l.id, l); }
  livres = ls; onglet(place);
  let garde = false, poids = ''; try { garde = await navigator.storage.persisted(); if (!garde && ls.length) garde = await navigator.storage.persist(); poids = ` Espace utilisé : ${octets((await navigator.storage.estimate()).usage)}.`; } catch (e) { /* facultatif */ }
  $('#pied').textContent = (ls.length ? (garde ? 'Tes livres sont conservés sur cet appareil jusqu’à ce que tu les supprimes.' : 'Tes livres sont conservés sur cet appareil. Pour que le navigateur ne les efface jamais de lui-même, ajoute l’application à l’écran d’accueil.') + poids : '') + ' Version 8';
}
let livres = [], tri = 'tous', place = 'biblio', ajoutEnCours = null;
function onglet(p) { // Bibliothèque ou Explorer
  if (p !== place) { place = p; $('#cherche').value = ''; $('#cherche').hidden = true; $('#b-cherche').setAttribute('aria-expanded', 'false'); scrollTo(0, 0); }
  const ex = p === 'explorer', plein = livres.length > 0;
  $('#titre-page').textContent = ex ? 'Explorer' : 'Bibliothèque'; $('#explorer').hidden = !ex; $('#vide').hidden = ex || plein; $('#mes-livres').hidden = ex || !plein; $('#pied').hidden = ex; $('#b-cherche').hidden = !ex && !plein;
  document.querySelectorAll('[data-place]').forEach((b) => (b.dataset.place === p ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  ex ? explorer() : rayon();
}
document.querySelectorAll('[data-place]').forEach((b) => (b.onclick = () => { etat(''); onglet(b.dataset.place); }));
function explorer() {
  const q = simple($('#cherche').value), vus = CLASSIQUES.filter((c) => !q || simple(c.titre + ' ' + c.auteur).includes(q));
  const ligne = (c) => {
    const l = livres.find((x) => x.classique === c.id), b = el('button', { cl: 'bouton' + (l ? '' : ' fort'), 'aria-label': (l ? 'Ouvrir ' : 'Ajouter ') + c.titre, clic: () => (l ? ouvrirLivre(l.id) : prendre(c, b)) }, l ? 'Ouvrir' : 'Ajouter');
    if (ajoutEnCours) b.disabled = true;
    const m = el('span', { cl: 'dos', 'aria-hidden': 'true' }, (c.auteur.startsWith('Rec') ? 'Contes' : c.auteur).split(' ').pop()); m.style.background = teinte({ id: c.auteur });
    return el('div', { cl: 'classique', role: 'listitem' }, m, el('div', {}, el('b', {}, c.titre), el('small', {}, c.auteur), el('small', {}, `${dureeMots(c.car / CPS)} · ${c.n} ${/^(ouest|moulin|horla|boule|becasse|lupin)/.test(c.id) ? 'récits' : 'chapitres'}`)), b);
  };
  $('#collection').replaceChildren(...RAYONS.flatMap((n) => { const l = vus.filter((c) => c.rayon === n); return l.length ? [el('h2', {}, n), el('div', { role: 'list' }, ...l.map(ligne))] : []; }));
  if (!vus.length) $('#collection').append(el('p', { cl: 'rien' }, 'Aucun classique ne correspond. Tu peux importer un autre livre avec le bouton +.'));
}
async function prendre(c, b) {
  if (ajoutEnCours) return; ajoutEnCours = c.id; b.disabled = true; b.textContent = '…';
  try {
    const chapitres = await lireClassique(c.id, (p) => (b.textContent = p + ' %'));
    await ranger({ titre: c.titre, auteur: c.auteur, chapitres, type: 'Classique', classique: c.id }); livres = await B.tous('livres'); bulle(`« ${c.titre} » est dans ta bibliothèque.`);
  } catch (e) { etat('Ajout impossible. ' + e.message); scrollTo(0, 0); }
  ajoutEnCours = null; if (place === 'explorer' && !L) explorer();
}
const simple = (t) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const etape = (l) => (l.fini ? 'fini' : (l.lu || 0) > 0.002 || l.pos.c || l.pos.s ? 'cours' : 'neuf');
function rayon() {
  const q = simple($('#cherche').value), vus = livres.filter((l) => (tri === 'tous' || etape(l) === tri) && (!q || simple(l.titre + ' ' + (l.auteur || '')).includes(q)));
  $('#rayon').replaceChildren(...vus.map((l) => {
    const e = etape(l), lu = l.fini ? 1 : l.lu || 0, pc = l.fini ? 100 : e === 'neuf' ? 0 : Math.min(99, Math.max(1, Math.floor(lu * 100)));
    const d = el('button', { cl: 'disque', 'aria-label': `${e === 'cours' ? 'Continuer' : 'Écouter'} ${l.titre}`, clic: () => ouvrirLivre(l.id, true) }, el('span', {}, icone('play'))); d.style.setProperty('--teinte', teinte(l)); d.style.setProperty('--part', pc + '%');
    const etat2 = e === 'fini' ? ['100 %'] : e === 'cours' ? [`${pc} %`, `Il reste ${reste(l)}`] : [reste(l)];
    return el('div', { cl: 'livre', role: 'listitem' }, d, el('button', { cl: 'infos', clic: () => ouvrirLivre(l.id) }, el('b', {}, l.titre), el('small', {}, [...etat2, l.type].join(' · '))), el('button', { cl: 'rond plus', 'aria-label': 'Options pour ' + l.titre, clic: () => feuilleLivre(l) }, '•••'));
  }));
  if (!vus.length && livres.length) $('#rayon').append(el('p', { cl: 'rien' }, q ? 'Aucun livre ne correspond à cette recherche.' : { neuf: 'Tous tes livres sont déjà commencés.', cours: 'Aucun livre en cours. Lance une lecture et tu la retrouveras ici.', fini: 'Aucun livre terminé pour l’instant.' }[tri]));
  document.querySelectorAll('[data-tri]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tri === tri)));
}
document.querySelectorAll('[data-tri]').forEach((b) => (b.onclick = () => { tri = b.dataset.tri; rayon(); })); $('#cherche').oninput = () => (place === 'explorer' ? explorer() : rayon());
$('#b-cherche').onclick = () => { const c = $('#cherche'); c.hidden = !c.hidden; $('#b-cherche').setAttribute('aria-expanded', String(!c.hidden)); if (c.hidden) { c.value = ''; c.oninput(); } else c.focus(); };
function feuilleLivre(l) {
  const garder = async (x) => { Object.assign(l, x); if (l.pos) pref.set('pos:' + l.id, { ...l.pos, vu: Date.now() }); await B.put('livres', l.id, l); fermerF(); biblio(); };
  const a = (t, f, cl = '') => el('button', { cl: 'bouton ' + cl, clic: f }, t), t = el('input', { cl: 'champ', id: 'n-t', value: l.titre });
  const sup = a('Supprimer', () => { sup.textContent = 'Appuie encore pour supprimer définitivement'; sup.onclick = async () => { await B.effacer(l.id); try { localStorage.removeItem('pos:' + l.id); } catch (e) { /* facultatif */ } fermerF(); biblio(); }; }, 'danger');
  const debut = { pos: { c: 0, s: 0, t: 0 }, lu: 0, fini: false };
  feuille(l.titre, 'livre', el('div', { cl: 'pile' }, a(etape(l) === 'cours' ? 'Continuer l’écoute' : 'Écouter', () => { fermerF(); ouvrirLivre(l.id, true); }, 'fort'),
    etape(l) !== 'fini' && a('Marquer comme terminé', () => garder({ fini: true })), etape(l) !== 'neuf' && a('Remettre dans « À commencer »', () => garder(debut)), a('Renommer', (e) => { e.currentTarget.replaceWith(el('div', {}, el('label', { for: 'n-t' }, 'Titre'), t, a('Enregistrer', () => garder({ titre: t.value.trim() || l.titre })))); t.focus(); }), sup));
}
const icone = (n) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', '#i-' + n); s.append(u); return s; };
function feuilleApparence() {
  const th = pref.get('teinte', 'azur'), mo = pref.get('mode2', 'sombre'), co = pref.get('corps', 19), choix = (k, v, t, actuel, p) => { const b = el('button', { cl: 'bouton' + (v === actuel ? ' fort' : ''), 'aria-pressed': String(v === actuel), clic: () => { pref.set(k, v); apparence(); feuilleApparence(); } }, t); if (p) { const x = el('span', { cl: 'pastille' }); x.style.setProperty('--p1', p[0]); x.style.setProperty('--p2', p[1]); b.prepend(x); } return b; };
  feuille('Apparence', 'apparence', el('h3', {}, 'Couleur'), el('div', { cl: 'grille trois' }, choix('teinte', 'azur', 'Azur', th, ['#4d86ff', '#191c26']), choix('teinte', 'jade', 'Jade', th, ['#2fcf9a', '#191c26']), choix('teinte', 'framboise', 'Rose', th, ['#ff6fa8', '#191c26'])),
    el('h3', {}, 'Luminosité'), el('div', { cl: 'grille trois' }, choix('mode2', 'auto', 'Auto', mo), choix('mode2', 'clair', 'Clair', mo), choix('mode2', 'sombre', 'Sombre', mo)),
    el('h3', {}, 'Taille du texte'), el('div', { cl: 'grille' }, ...[[16, 'Petite'], [19, 'Normale'], [22, 'Grande'], [26, 'Très grande']].map(([v, t]) => choix('corps', v, t, co))));
}
document.querySelectorAll('[data-apparence]').forEach((b) => (b.onclick = feuilleApparence));
const etat = (t) => { const e = $('#etat'); e.hidden = !t; e.textContent = t || ''; };
const nouvelId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
async function ranger({ titre, auteur, chapitres, type, classique }, fichier = null) {
  const id = nouvelId(); for (let c = 0; c < chapitres.length; c++) await B.put('chapitres', `${id}:${c}`, chapitres[c]);
  await B.put('livres', id, { id, titre, auteur, genre: 'texte', ...(classique ? { classique } : {}), type: type || (fichier ? typeDe(fichier.name) : 'Texte'), decoupe: 2, voix: pref.get('voix', null), ajout: Date.now(), pos: { c: 0, s: 0, t: 0 }, marques: [], chapitres: chapitres.map((c) => ({ titre: c.titre.slice(0, 140), car: c.blocs.reduce((a, b) => a + b.t.length, 0) })) });
  if (fichier) await B.put('fichiers', id, { nom: fichier.name, blob: new Blob([await fichier.arrayBuffer()], { type: fichier.type }) }).catch(() => {}); // le livre reste lisible même si la copie ne tient pas
  return id;
}
const lireDuree = (f) => new Promise((ok, ko) => { const a = new Audio(); a.preload = 'metadata'; a.onloadedmetadata = () => { ok(a.duration); URL.revokeObjectURL(a.src); }; a.onerror = () => ko(new Error('Ce fichier audio n’est pas lisible par ce navigateur.')); a.src = URL.createObjectURL(f); });
async function rangerAudio(fs) {
  fs.sort((a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true })); const id = nouvelId(), ch = [];
  for (const f of fs) { etat(`Ajout de ${f.name}`); const d = await lireDuree(f), c = ch.length; await B.put('chapitres', `${id}:${c}`, { titre: f.name, blocs: [] }); await B.putAudio(`${id}|src|${c}|0`, new Blob([await f.arrayBuffer()], { type: f.type || 'audio/mpeg' }), { duree: d, reperes: [0], taille: f.size }); ch.push({ titre: f.name.replace(/\.[^.]+$/, '').replace(/_/g, ' '), duree: d }); }
  let t = ch[0].titre; if (ch.length > 1) { let i = 0; while (i < t.length && ch.every((x) => x.titre[i] === t[i])) i++; t = t.slice(0, i).replace(/[\s\-–\d.(]+$/, '') || 'Livre audio'; }
  await B.put('livres', id, { id, titre: t, auteur: '', genre: 'audio', ajout: Date.now(), pos: { c: 0, s: 0, t: 0 }, marques: [], chapitres: ch }); return id;
}
async function recevoir(fs) {
  fs = [...fs]; if (!fs.length) return; navigator.storage && navigator.storage.persist && navigator.storage.persist().catch(() => {});
  const sons = fs.filter((f) => /^audio\//.test(f.type) || /\.(mp3|m4[ab]|ogg|wav)$/i.test(f.name)); const err = []; let id = null, n = 0;
  if (sons.length) try { id = await rangerAudio(sons); n++; } catch (e) { err.push(e.message); }
  for (const f of fs.filter((x) => !sons.includes(x))) { etat(`Lecture de « ${f.name} »…`); try { if (/\.avh$/i.test(f.name)) await importerAvh(f); else id = await ranger(await importer(f, etat), f); n++; } catch (e) { err.push(`« ${f.name} » : ${e.message}`); } }
  etat(err.join(' ')); place = 'biblio'; await biblio(); if (n === 1 && id && !err.length) { await ouvrirLivre(id); bulle(`Livre ajouté : ${joliDuree(L.duree)} d’écoute.`); }
}
$('#fichier').onchange = (e) => { recevoir(e.target.files).finally(() => (e.target.value = '')); };
$('#ouvrir').onclick = $('#ouvrir2').onclick = feuilleAjout;
addEventListener('dragover', (e) => e.preventDefault()); addEventListener('drop', (e) => { e.preventDefault(); if (!L && e.dataTransfer.files.length) recevoir(e.dataTransfer.files); });
// ----- menu « Ajouter »
function feuilleAjout() {
  const l = (ic, nom, sous, f) => el('button', { cl: 'choix', clic: f }, icone(ic), el('span', {}, el('b', {}, nom), el('small', {}, sous)));
  feuille('Ajouter', 'ajout', el('div', { cl: 'liste' },
    l('fichier', 'Fichier', 'EPUB, PDF, Word, TXT, MP3 ou .avh', () => { fermerF(); $('#fichier').click(); }),
    l('texte', 'Texte', 'Coller ou écrire un texte', () => feuilleTexte()),
    l('scan', 'Scanner', 'Photographier les pages d’un livre papier', feuilleScan),
    l('lien', 'Lien web', 'Écouter un article à partir de son adresse', () => feuilleLien()),
    l('video', 'YouTube', 'Écouter la transcription d’une vidéo', () => feuilleYoutube())));
}
const champ = (id, nom, x) => [el('label', { for: id }, nom), Object.assign(x, { id, className: 'champ' })];
async function coller(x) { try { const t = await navigator.clipboard.readText(); if (t) { x.value = t; x.dispatchEvent(new Event('input')); } else bulle('Rien à coller.'); } catch (e) { x.focus(); bulle('Appuie longuement dans la case, puis choisis « Coller ».'); } }
function feuilleTexte(titre = '', texte = '', note = '', type = 'Texte') {
  const t = el('input', { value: titre, placeholder: 'Titre' }), x = el('textarea'); x.value = texte;
  feuille(texte ? 'Vérifier le texte' : 'Texte', 'texte', note && el('p', {}, note), ...champ('c-t', 'Titre', t), ...champ('c-x', 'Texte', x),
    el('div', { cl: 'actions' }, el('button', { cl: 'bouton fort', clic: () => creer(t.value, x.value, type) }, 'Ajouter à mes livres'), texte ? null : el('button', { cl: 'bouton', clic: () => coller(x) }, 'Coller')));
}
async function creer(titre, texte, type = 'Texte') {
  const c = texteBrut(texte); if (!c.length) return bulle('Il n’y a pas encore de texte.');
  brouillon = { titre: '', texte: '', pages: 0 }; fermerF();
  const id = await ranger({ titre: titre.trim() || 'Texte du ' + new Date().toLocaleDateString('fr-FR'), auteur: '', chapitres: c, type }); await ouvrirLivre(id); bulle(`Ajouté : ${joliDuree(L.duree)} d’écoute.`);
}
let brouillon = { titre: '', texte: '', pages: 0 }, scanEnCours = false;
function feuilleScan() {
  const t = el('input', { value: brouillon.titre, placeholder: 'Titre' }), x = el('textarea'); x.value = brouillon.texte;
  const suivi = el('p', { role: 'status' }, brouillon.pages ? `${brouillon.pages} page${brouillon.pages > 1 ? 's' : ''} lue${brouillon.pages > 1 ? 's' : ''}. Corrige le texte si besoin.` : 'Pose la page à plat, bien éclairée, et cadre une seule page par photo. Les photos restent sur ton appareil.');
  const im = el('input', { type: 'file', accept: 'image/*', multiple: '', hidden: '' }), b = el('button', { cl: 'bouton' + (brouillon.pages ? '' : ' fort'), clic: () => im.click() }, brouillon.pages ? 'Ajouter des pages' : 'Prendre ou choisir des photos'), ok = el('button', { cl: 'bouton fort', clic: () => creer(t.value, x.value, 'Scan') }, 'Ajouter à mes livres');
  t.oninput = () => (brouillon.titre = t.value); x.oninput = () => (brouillon.texte = x.value);
  im.onchange = async () => {
    const fs = [...im.files]; if (!fs.length || scanEnCours) return; scanEnCours = true; b.disabled = ok.disabled = true; x.readOnly = true; let rate = 0;
    for (let i = 0; i < fs.length; i++) { suivi.textContent = `Lecture de la photo ${i + 1} sur ${fs.length}…`; try { const p = await A.lirePhoto(fs[i]); if (p) { brouillon.texte = A.joindre(brouillon.texte, p); brouillon.pages++; } else rate++; } catch (e) { rate++; console.warn(e); } }
    scanEnCours = false; A.fermerScan();
    if ($('#d').open && $('#d').dataset.q === 'scan') feuilleScan(); if (rate) bulle(rate > 1 ? `${rate} photos sans texte lisible.` : 'Une photo sans texte lisible. Reprends-la plus près, bien éclairée.');
  };
  const plein = brouillon.pages > 0 || brouillon.texte;
  if (scanEnCours) { b.disabled = ok.disabled = true; suivi.textContent = 'Lecture des photos en cours…'; }
  feuille('Scanner', 'scan', suivi, im, plein && el('div', {}, ...champ('s-t', 'Titre', t), ...champ('s-x', 'Texte reconnu', x)), el('div', { cl: 'actions' }, plein ? ok : null, b, plein ? el('button', { cl: 'lien', clic: () => { if (scanEnCours) return; brouillon = { titre: '', texte: '', pages: 0 }; feuilleScan(); } }, 'Recommencer') : null));
}
function feuilleLien(adresse = '') {
  const x = el('input', { type: 'url', value: adresse, placeholder: 'https://', autocapitalize: 'off' }), err = el('p', { role: 'status' }, 'L’adresse est envoyée au service gratuit Jina Reader, qui en extrait le texte. N’y mets pas de lien privé.');
  const b = el('button', { cl: 'bouton fort', clic: async () => {
    const u = A.adresseWeb(x.value); if (!u) return bulle('Colle une adresse complète, par exemple https://…');
    if (A.estYoutube(u)) return feuilleYoutube(u);
    b.disabled = true; b.textContent = 'Lecture de la page…';
    try { const r = await A.lireLien(u); if ($('#d').open && $('#d').dataset.q === 'lien') feuilleTexte(r.titre, r.texte, 'Enlève ce qui dépasse (menus, publicités), puis ajoute.', 'Lien web'); }
    catch (e) { b.disabled = false; b.textContent = 'Lire la page'; err.replaceChildren(e.message + ' Tu peux ouvrir la page, copier l’article et le coller dans « Texte ». ', el('button', { cl: 'lien', clic: () => feuilleTexte() }, 'Coller le texte')); }
  } }, 'Lire la page');
  feuille('Lien web', 'lien', ...champ('l-u', 'Adresse de la page', x), el('div', { cl: 'actions' }, b, el('button', { cl: 'bouton', clic: () => coller(x) }, 'Coller')), err);
}
function feuilleYoutube(u = '') {
  const t = el('input', { placeholder: 'Titre de la vidéo' }), x = el('textarea', { placeholder: 'Colle ici la transcription' });
  feuille('YouTube', 'youtube', el('p', {}, 'YouTube ne laisse pas une application lire ses vidéos directement. Sur ordinateur, ouvre la vidéo, déplie la description, clique sur « Afficher la transcription », puis copie-la ici. Les minutages sont enlevés tout seuls.'),
    u && el('p', {}, el('a', { href: u, target: '_blank', rel: 'noopener', cl: 'lien' }, 'Ouvrir la vidéo')), ...champ('y-t', 'Titre', t), ...champ('y-x', 'Transcription', x),
    el('div', { cl: 'actions' }, el('button', { cl: 'bouton fort', clic: () => creer(t.value || 'Vidéo YouTube', A.nettoyerTranscription(x.value), 'YouTube') }, 'Ajouter à mes livres'), el('button', { cl: 'bouton', clic: () => coller(x) }, 'Coller')));
}
$('#essai').onclick = async () => ouvrirLivre(await ranger({ titre: 'Le phare', auteur: 'Texte d’essai', chapitres: texteBrut('Chapitre 1\n\nChaque soir, à la même heure, Awa montait les cent douze marches du phare. Elle comptait à voix basse, une main posée sur la pierre froide.\n\n« Encore toi ! » lança le gardien sans se retourner. Il reconnaissait son pas depuis longtemps.\n\n— Je suis venue écouter la suite, répondit-elle. Hier, le bateau entrait dans le brouillard.\n\nLe vieil homme sourit, ferma son carnet et baissa la lampe.\n\nChapitre 2\n\nLe bateau, donc, avançait sans bruit. Personne à bord ne parlait. On entendait seulement l’eau, puis, très loin, une cloche.\n\nEst-ce que la côte était proche ? Le capitaine n’en savait rien, mais il fit ralentir les machines.') }));

// ================= Démarrage =================
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready).then(() => {
  // un seul rechargement au premier passage : active le calcul sur plusieurs cœurs
  if (!self.crossOriginIsolated && !L && !pref.get('isole', 0)) { pref.set('isole', 1); setTimeout(() => { if (!L && !$('#d').open) location.reload(); }, 300); }
}).catch(() => {});
await B.ouvrir().then(() => { const h = location.hash.slice(1); return h ? ouvrirLivre(h) : biblio(); }).catch((e) => etat('Le stockage du navigateur est bloqué (navigation privée ?). ' + e.message));
