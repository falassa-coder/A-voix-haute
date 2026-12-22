// Ajouter autrement que par un fichier : photo de page, lien web, transcription YouTube
let moteur = null;
async function ocr() {
  return (moteur ||= (async () => {
    const m = await import('./scan.esm.min.js'); const T = m.default || m;
    const u = (n) => new URL('./' + n, location.href).href;
    return (T.createWorker || m.createWorker)('fra', 1, { workerPath: u('scan-worker.min.js'), corePath: u('tesseract-core-simd-lstm.wasm.js'), langPath: u('').replace(/\/$/, ''), workerBlobURL: false, gzip: true });
  })().catch((e) => { moteur = null; throw e; }));
}
export async function fermerScan() { const m = moteur; moteur = null; if (m) try { (await m).terminate(); } catch (e) { /* déjà arrêté */ } }

async function preparer(fichier) {
  const url = URL.createObjectURL(fichier), im = new Image();
  try { await new Promise((ok, ko) => { im.onload = ok; im.onerror = () => ko(new Error('Cette image n’est pas lisible.')); im.src = url; }); } finally { setTimeout(() => URL.revokeObjectURL(url), 5000); }
  const k = Math.min(1, 2400 / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas');
  c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
  c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); return c;
}
export async function lirePhoto(fichier) {
  const c = await preparer(fichier); const { data } = await (await ocr()).recognize(c); c.width = c.height = 0;
  const lignes = data.text.split('\n').map((l) => l.trim()), num = (l) => /^[-–—\s]*\d{1,4}[-–—\s]*$/.test(l);
  while (lignes.length && (!lignes[0] || num(lignes[0]))) lignes.shift(); // numéro de page en haut ou en bas
  while (lignes.length && (!lignes[lignes.length - 1] || num(lignes[lignes.length - 1]))) lignes.pop();
  const large = Math.max(0, ...lignes.map((l) => l.length)), paras = []; let p = '';
  const fin = () => { if (/\p{L}{2}/u.test(p)) paras.push(p.trim()); p = ''; };
  lignes.forEach((l, i) => {
    if (!l) return fin();
    p = /\p{L}[-‐]$/u.test(p) && /^\p{Ll}/u.test(l) ? p.slice(0, -1) + l : p + (p ? ' ' : '') + l;
    const suite = lignes[i + 1] || '';
    if (/[.!?…»”"]$/.test(l) && (l.length < large * 0.85 || /^[—–-]\s/.test(suite))) fin(); // ligne courte finie par un point : fin de paragraphe
  });
  fin(); return paras.join('\n\n');
}
export function joindre(a, b) { // une phrase coupée entre deux pages est recollée
  if (!a || !b) return a || b;
  if (/\p{L}[-‐]$/u.test(a) && /^\p{Ll}/u.test(b)) return a.slice(0, -1) + b;
  return a + (/[.!?…»”"]$/.test(a) || !/^\p{Ll}/u.test(b) ? '\n\n' : ' ') + b;
}

export const estYoutube = (u) => /(^|\.)(youtube\.com|youtu\.be)$/i.test(hote(u));
const hote = (u) => { try { return new URL(u).hostname; } catch (e) { return ''; } };
export function adresseWeb(s) { const m = s.trim().match(/https?:\/\/\S+/) || (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(s.trim()) ? ['https://' + s.trim()] : null); return m && hote(m[0]).includes('.') ? m[0] : null; }

export function nettoyerMarkdown(md) {
  let t = md.replace(/\r/g, '').replace(/```[\s\S]*?```/g, '').replace(/^(.+)\n=+\s*$/gm, '# $1').replace(/^(.+)\n-{3,}\s*$/gm, '## $1');
  const lignes = t.split('\n').filter((l) => {
    const s = l.trim(); if (/^(\||[-*_]{3,}$)/.test(s)) return false;
    const liens = (s.match(/\[[^\]]*\]\([^)]*\)/g) || []).join('').replace(/\([^)]*\)/g, ''), texte = s.replace(/!?\[[^\]]*\]\([^)]*\)/g, '').replace(/[\s*+\-•|·>#\d.]/g, '');
    return !(liens && texte.length < 4 && !/^#/.test(s)); // menus et images seules
  });
  t = lignes.join('\n').replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/https?:\/\/\S+/g, '')
    .replace(/(\*\*|__|`)/g, '').replace(/(^|\s)[*_](\S[^*_\n]*)[*_](?=[\s.,;:!?)]|$)/gm, '$1$2').replace(/^\s*>\s?/gm, '').replace(/^\s*[*+•-]\s+/gm, '').replace(/\\([^\w\s])/g, '$1').replace(/^#{5,}\s*/gm, '');
  const titre = t.search(/^# \S/m); if (titre > 0 && titre < t.length * 0.5) t = t.slice(titre);
  return t.replace(/\n{3,}/g, '\n\n').trim();
}
export async function lireLien(url) {
  let r; const stop = new AbortController(), min = setTimeout(() => stop.abort(), 45000);
  try { r = await fetch('https://r.jina.ai/' + url, { signal: stop.signal, credentials: 'omit' }); } catch (e) { throw new Error('Le service de lecture ne répond pas.'); } finally { clearTimeout(min); }
  if (!r.ok) throw new Error(r.status === 429 ? 'Trop de demandes d’un coup. Réessaie dans une minute.' : 'Cette page n’a pas pu être lue.');
  const brut = await r.text(), tete = brut.split('Markdown Content:'), texte = nettoyerMarkdown(tete.slice(1).join('Markdown Content:') || brut);
  if (/^Warning: Target URL returned error/m.test(tete[0])) throw new Error('Ce site refuse la lecture automatique.');
  if (texte.length < 200) throw new Error('Presque aucun texte trouvé : la page est peut-être réservée aux abonnés.');
  return { titre: ((brut.match(/^Title: (.+)$/m) || [])[1] || hote(url)).trim(), texte };
}

export function nettoyerTranscription(s) {
  let prec = ''; const l = [];
  for (let x of s.replace(/\r/g, '').split('\n')) {
    x = x.trim();
    if (!x || /^WEBVTT|^(Kind|Language):|-->|^\d+$/.test(x)) continue;
    x = x.replace(/^\(?(\d{1,2}:)?\d{1,2}:\d{2}\)?\s*/, '').replace(/^(\d+ heures?,? )?(\d+ minutes?( et|,)? )?\d+ secondes?(?=\p{L}|$)/u, '').replace(/<[^>]+>/g, '').replace(/\[[^\]]{1,40}\]/g, '').replace(/^(>>|-)\s*/, '').trim();
    if (!x || x === prec) continue; prec = x; l.push(x);
  }
  const t = l.join(' ').replace(/\s+/g, ' ').trim(); if (!t) return '';
  const ponct = (t.match(/[.!?]/g) || []).length > t.length / 400, out = [];
  let c = ''; // sans ponctuation : des blocs courts, pour garder des pauses
  for (const m of ponct ? t.split(/(?<=[.!?])\s+/) : t.split(' ')) { c += (c ? ' ' : '') + m; if (c.length > (ponct ? 450 : 180)) { out.push(c); c = ''; } }
  if (c) out.push(c); return out.join('\n\n');
}
