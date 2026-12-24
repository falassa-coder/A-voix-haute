import { corriger, corrigerPerso } from './prononciation.js?v=8';
// Import des livres et préparation du texte pour la voix.
// Un chapitre = { titre, blocs: [{ t: texte, h: true si titre }] }
const net = (s) => s.replace(/\u00ad|\u200b/g, '').replace(/[\s\u00a0\u202f]+/g, ' ').trim();
const RE_CHAP = /^\s*((chapitre|livre|partie|tome|acte|chapter)\s+(\d{1,3}|[ivxlc]{1,7}|premier|première|un|une|deux|trois|quatre|cinq|six|sept|huit|neuf|dix)(?![\p{L}\p{N}]).{0,80}|(première|deuxième|troisième|quatrième|cinquième|seconde)\s+partie(\s*[:.–—-].{0,80})?|(prologue|épilogue|préface|introduction|conclusion|avant-propos|postface|remerciements|dédicace)(\s*[:.–—-].{0,80})?|[IVXLC]{1,7}\.?)\s*$/iu;

// Charge une bibliothèque à la demande : fichier du site, sinon copie publique en ligne
const LIBS = {
  mammoth: ['./mammoth.browser.min.js', 'https://cdn.jsdelivr.net/npm/mammoth@1.13.1/mammoth.browser.min.js'],
  JSZip: ['./jszip.min.js', 'https://cdn.jsdelivr.net/npm/jszip@3.10.2/dist/jszip.min.js'],
};
const enCours = {};
function script(nom) {
  if (globalThis[nom]) return Promise.resolve();
  return (enCours[nom] ||= (async () => {
    for (const src of LIBS[nom]) {
      await new Promise((fini) => {
        const s = document.createElement('script'); s.src = src; if (/^https/.test(src)) s.crossOrigin = 'anonymous';
        s.onload = fini; s.onerror = () => { s.remove(); fini(); }; document.head.append(s);
      });
      if (globalThis[nom]) return;
    }
    throw new Error(`le fichier ${LIBS[nom][0].slice(2)} est introuvable sur ton site. Vérifie qu’il est bien dans le dépôt GitHub, puis réessaie.`);
  })().finally(() => delete enCours[nom]));
}

const BLOCS = new Set('P DIV H1 H2 H3 H4 H5 H6 LI BLOCKQUOTE SECTION ARTICLE BODY MAIN UL OL DL DT DD PRE TABLE TBODY TR HEADER FOOTER ASIDE CENTER FIGURE'.split(' '));
const SAUTE = new Set('SCRIPT STYLE NAV HEAD SVG IMG FIGCAPTION AUDIO VIDEO'.split(' '));

// Transforme du HTML en blocs ; `ancres` = identifiants où démarre un chapitre
function blocsHtml(racine, ancres = new Map()) {
  const blocs = []; let courant = ''; let marque = null;
  const vider = (h = false) => {
    const t = net(courant); courant = '';
    if (t && /[\p{L}\p{N}]/u.test(t)) { blocs.push({ t, h, ...(marque ? { chap: marque } : {}) }); marque = null; }
  };
  const aller = (n) => {
    if (n.nodeType === 3) { courant += n.data; return; }
    if (n.nodeType !== 1) return;
    const nom = n.tagName.toUpperCase();
    if (SAUTE.has(nom)) return;
    if (nom === 'A' && /^#_Toc/.test(n.getAttribute('href') || '')) return; // sommaire Word
    if (nom === 'BR') { courant += ' '; return; }
    if (nom === 'SUP' && /^[\s\d*\[\]()]+$/.test(n.textContent)) return; // appels de note
    const bloc = BLOCS.has(nom);
    if (bloc) vider();
    const id = n.getAttribute('id') || n.getAttribute('name');
    if (id && ancres.has(id)) { if (!bloc) vider(); marque = ancres.get(id); }
    for (const e of n.childNodes) aller(e);
    if (bloc) vider(/^H[1-4]$/.test(nom));
  };
  aller(racine); vider();
  return blocs;
}

// Enlève le sommaire imprimé (« Chapitre 3 ...... 41 »), qui créait de faux chapitres vides
function sansSommaire(blocs) {
  const pts = (b) => /(\.{3,}|…{2,}|(\. ){3,})\s*\d{1,4}$/.test(b.t), num = (b) => b.t.length < 110 && /\D\d{1,4}$/.test(b.t);
  const garde = blocs.map((b) => !pts(b));
  for (let i = 0; i < blocs.length;) { let j = i; while (j < blocs.length && num(blocs[j]) && !/^\s*(chapitre|partie|livre|tome|acte)\s+\d+$/i.test(blocs[j].t)) j++; if (j - i >= 4) for (let k = i; k < j; k++) garde[k] = false; i = Math.max(j, i + 1); }
  return blocs.filter((b, i) => garde[i] && !(/^(sommaire|table des matières)$/i.test(b.t)));
}

function decouper(blocs, titreDefaut) {
  blocs = sansSommaire(blocs);
  // chapitres d'après les titres, sinon par tranches
  const chaps = [];
  for (const b of blocs) {
    const debut = b.h || (b.t.length < 90 && RE_CHAP.test(b.t));
    const der = chaps[chaps.length - 1];
    if (debut && !(der && der.blocs.every((x) => x.h))) chaps.push({ titre: b.t, blocs: [{ t: b.t, h: true }] });
    else if (debut) { der.titre = der.titre + ' : ' + b.t; der.blocs.push({ t: b.t, h: true }); }
    else { if (!der) chaps.push({ titre: titreDefaut, blocs: [] }); chaps[chaps.length - 1].blocs.push({ t: b.t }); }
  }
  if (chaps.length > 1) return chaps;
  const tout = chaps[0] ? chaps[0].blocs : [];
  const total = tout.reduce((a, b) => a + b.t.length, 0);
  if (total < 25000) return chaps;
  const out = []; let c = null, n = 0;
  for (const b of tout) {
    if (!c || n > 15000) { c = { titre: 'Partie ' + (out.length + 1), blocs: [] }; out.push(c); n = 0; }
    c.blocs.push(b); n += b.t.length;
  }
  return out;
}

const xml = (s) => new DOMParser().parseFromString(s, 'application/xml');
const parNom = (d, n) => [...d.getElementsByTagNameNS('*', n)];
function resoudre(base, rel) {
  const p = base.split('/').slice(0, -1);
  for (const s of decodeURIComponent(rel).split('/')) { if (s === '..') p.pop(); else if (s !== '.' && s) p.push(s); }
  return p.join('/');
}

async function epub(fichier) {
  await script('JSZip');
  const zip = await JSZip.loadAsync(fichier);
  const lire = async (p) => { const f = zip.file(p); return f ? f.async('string') : null; };
  const chiffre = await lire('META-INF/encryption.xml');
  if (chiffre) {
    const cibles = parNom(xml(chiffre), 'CipherReference').map((e) => e.getAttribute('URI') || '');
    if (cibles.some((u) => /\.x?html?$/i.test(u))) throw new Error('Ce livre est protégé (DRM) : l’application ne peut pas le lire. Il faut une version sans protection.');
  }
  const cont = await lire('META-INF/container.xml');
  if (!cont) throw new Error('Ce fichier EPUB est incomplet.');
  const opfP = parNom(xml(cont), 'rootfile')[0].getAttribute('full-path');
  const opf = xml(await lire(opfP));
  const meta = (n) => { const e = parNom(opf, n)[0]; return e ? net(e.textContent) : ''; };
  const items = new Map(parNom(opf, 'item').map((i) => [i.getAttribute('id'), i]));
  const spine = parNom(opf, 'itemref').filter((i) => i.getAttribute('linear') !== 'no').map((i) => items.get(i.getAttribute('idref'))).filter(Boolean);
  // table des matières : fichier -> [{ancre, titre}]
  const toc = new Map();
  const ajouter = (base, href, titre) => {
    if (!href || !net(titre)) return;
    const [p, a] = href.split('#'); const k = resoudre(base, p);
    if (!toc.has(k)) toc.set(k, []);
    toc.get(k).push({ a: a || null, titre: net(titre) });
  };
  const nav = [...items.values()].find((i) => /\bnav\b/.test(i.getAttribute('properties') || ''));
  const ncx = [...items.values()].find((i) => /ncx/.test(i.getAttribute('media-type') || ''));
  let navP = null;
  if (nav) {
    navP = resoudre(opfP, nav.getAttribute('href'));
    const d = new DOMParser().parseFromString(await lire(navP) || '', 'text/html');
    const n = [...d.querySelectorAll('nav')].find((x) => /toc/.test(x.getAttribute('epub:type') || '')) || d.querySelector('nav');
    if (n) n.querySelectorAll('a[href]').forEach((a) => ajouter(navP, a.getAttribute('href'), a.textContent));
  }
  if (!toc.size && ncx) {
    const p = resoudre(opfP, ncx.getAttribute('href'));
    for (const np of parNom(xml(await lire(p) || '<a/>'), 'navPoint')) {
      const c = [...np.children].find((e) => e.localName === 'content'), l = [...np.children].find((e) => e.localName === 'navLabel');
      if (c && l) ajouter(p, c.getAttribute('src'), l.textContent);
    }
  }
  const chaps = [];
  for (const it of spine) {
    const p = resoudre(opfP, it.getAttribute('href'));
    if (p === navP) continue;
    const s = await lire(p); if (!s) continue;
    const d = new DOMParser().parseFromString(s.replace(/<(script|style|title|a|i|b|span|p|div)\b([^>]*)\/>/gi, '<$1$2></$1>'), 'text/html');
    const e = toc.get(p) || [];
    const ancres = new Map(e.filter((x) => x.a).map((x) => [x.a, x.titre]));
    const blocs = blocsHtml(d.body, ancres);
    if (!blocs.length) continue;
    const tete = e.find((x) => !x.a);
    if (tete && !blocs[0].chap) blocs[0].chap = tete.titre;
    if (!toc.size && blocs[0].h) blocs[0].chap = blocs[0].t;
    for (const b of blocs) {
      const { chap, ...reste } = b;
      if (chap || !chaps.length) chaps.push({ titre: chap || (b.h ? b.t : 'Début'), blocs: [] });
      chaps[chaps.length - 1].blocs.push(reste);
    }
  }
  const bons = chaps.filter((c) => c.blocs.length);
  return { titre: meta('title'), auteur: meta('creator'), chapitres: bons.length > 1 ? bons : decouper(bons.flatMap((c) => c.blocs), 'Texte') };
}

async function pdf(fichier, progres) {
  const lib = await import('./pdf.min.mjs');
  lib.GlobalWorkerOptions.workerSrc = new URL('./pdf.worker.min.mjs', location.href).href;
  let doc;
  try { doc = await lib.getDocument({ data: new Uint8Array(await fichier.arrayBuffer()), isEvalSupported: false }).promise; }
  catch (e) { throw new Error(e.name === 'PasswordException' ? 'Ce PDF est protégé par un mot de passe.' : 'Ce PDF n’a pas pu être ouvert.'); }
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    progres && progres(`Lecture du PDF : page ${i} sur ${doc.numPages}`);
    const tc = await (await doc.getPage(i)).getTextContent();
    const lignes = []; let l = null;
    for (const it of tc.items) {
      if (!('str' in it)) continue;
      const y = it.transform[5], x = it.transform[4], h = Math.abs(it.transform[3]) || it.height || 10;
      if (l && Math.abs(l.y - y) < h * 0.5) {
        l.t += (x - l.fin > h * 0.18 && !/\s$/.test(l.t) && !/^\s/.test(it.str) ? ' ' : '') + it.str; if (it.str.trim()) { l.fin = x + it.width; l.h = Math.max(l.h, h); }
      } else if (it.str.trim()) { l = { t: it.str, y, x, h, fin: x + it.width }; lignes.push(l); }
    }
    pages.push(lignes.map((q) => ({ ...q, t: net(q.t) })).filter((q) => q.t));
  }
  // en-têtes et pieds de page répétés, numéros de page
  const cle = (t) => t.replace(/\d+/g, '#').toLowerCase();
  const freq = new Map();
  for (const p of pages) for (const k of new Set([p[0], p[1], p[p.length - 1], p[p.length - 2]].filter(Boolean).map((q) => cle(q.t)))) freq.set(k, (freq.get(k) || 0) + 1);
  const seuil = Math.max(3, pages.length * 0.25);
  const hs = pages.flat().map((q) => q.h).sort((a, b) => a - b), hMed = hs[hs.length >> 1] || 10;
  const blocs = []; let cur = null;
  const fermer = () => { if (cur) { blocs.push({ t: net(cur.t), h: cur.h }); cur = null; } };
  for (const p of pages) {
    const utiles = p.filter((q, i) => { const bord = i < 2 || i >= p.length - 2; return !(bord && (/^[-–—\s]*\d{1,4}[-–—\s]*$/.test(q.t) || (freq.get(cle(q.t)) || 0) >= seuil)); });
    const gauche = Math.min(...utiles.map((q) => q.x)), droite = Math.max(...utiles.map((q) => q.fin));
    let prec = null;
    for (const q of utiles) {
      const titre = q.h > hMed * 1.25 && q.t.length < 120;
      const seul = q.t.length < 60 && RE_CHAP.test(q.t);
      const ecart = prec ? prec.y - q.y : 0;
      const courte = prec && prec.fin < droite - (droite - gauche) * 0.12;
      const finPhrase = cur && /[.!?…:»"”]$/.test(cur.t);
      const nouveau = !cur || titre !== !!cur.h || seul || cur.seul || /^[—–•]\s?/.test(q.t)
        || (prec && (ecart > q.h * 1.9 || (q.x > gauche + q.h * 0.8 && finPhrase) || (courte && finPhrase)));
      if (nouveau) { fermer(); cur = { t: q.t, h: titre || seul, seul }; }
      else if (/[\p{L}]-$/u.test(cur.t) && /^\p{Ll}/u.test(q.t)) cur.t = cur.t.slice(0, -1) + q.t;
      else cur.t += ' ' + q.t;
      prec = q;
    }
  }
  fermer();
  if (blocs.reduce((a, b) => a + b.t.length, 0) < pages.length * 20) throw new Error('Ce PDF ne contient que des images (pages scannées) : il n’y a pas de texte à lire.');
  let info = {}; try { info = (await doc.getMetadata()).info || {}; } catch (e) { /* facultatif */ }
  return { titre: /[\p{L}]{3}/u.test(info.Title || '') && !/anonym|untitled|sans titre/i.test(info.Title) && !/\.(docx?|indd|qxd)$/i.test(info.Title) ? net(info.Title) : '', auteur: /anonym|unspecified/i.test(info.Author || '') ? '' : net(info.Author || ''), chapitres: decouper(blocs, 'Texte') };
}

async function docx(fichier) {
  await script('mammoth');
  const { value } = await mammoth.convertToHtml({ arrayBuffer: await fichier.arrayBuffer() });
  return { titre: '', auteur: '', chapitres: decouper(blocsHtml(new DOMParser().parseFromString(value, 'text/html').body), 'Texte') };
}

export function texteBrut(s) {
  s = s.replace(/\r\n?/g, '\n').replace(/^\ufeff/, '').replace(/^(#{1,4} .+)\n(?!\n)/gm, '$1\n\n');
  const paras = /\n\s*\n/.test(s) ? s.split(/\n\s*\n/) : s.split('\n');
  return decouper(paras.map((t) => ({ t: net(t.replace(/(\p{L})-\n(\p{Ll})/gu, '$1$2').replace(/\n/g, ' ')) })).map((b) => (/^#{1,4} /.test(b.t) ? { t: b.t.replace(/^#+ /, ''), h: true } : b)).filter((b) => /[\p{L}\p{N}]/u.test(b.t)), 'Texte');
}

export async function importer(fichier, progres) {
  const ext = (fichier.name.split('.').pop() || '').toLowerCase();
  const nom = fichier.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ');
  let r;
  if (ext === 'epub') r = await epub(fichier);
  else if (ext === 'pdf') r = await pdf(fichier, progres);
  else if (ext === 'docx') r = await docx(fichier);
  else if (ext === 'txt' || ext === 'md') {
    const o = await fichier.arrayBuffer(); let s;
    try { s = new TextDecoder('utf-8', { fatal: true }).decode(o); } catch (e) { s = new TextDecoder('windows-1252').decode(o); }
    r = { chapitres: texteBrut(s) };
  } else if (ext === 'srt' || ext === 'vtt') { r = { chapitres: texteBrut((await import('./ajout.js?v=8')).nettoyerTranscription(await fichier.text())) };
  } else if (ext === 'html' || ext === 'htm') r = { chapitres: decouper(blocsHtml(new DOMParser().parseFromString(await fichier.text(), 'text/html').body), 'Texte') };
  else throw new Error(/^(azw3?|kfx|mobi)$/.test(ext) ? 'Les fichiers Kindle ne sont pas lisibles ici. Utilise une version EPUB sans protection.' : `Format .${ext} non pris en charge. Formats acceptés : EPUB, PDF, Word (.docx), TXT, MP3.`);
  if (!r.chapitres.length) throw new Error('Aucun texte trouvé dans ce fichier.');
  return { titre: r.titre || nom, auteur: r.auteur || '', chapitres: r.chapitres };
}

// ---------- Texte -> phrases -> texte à dire ----------
const ABR = /(?:^|[\s(«"])(?:M|MM|Mme|Mlle|Mgr|Dr|Pr|St|Ste|art|cf|etc|p|pp|vol|chap|fig|n|av|apr|J|C|[A-Z])\.$/;
export function phrases(t) {
  const out = []; let d = 0; const re = /[.!?…]+[\s\u00a0]*[»"”)]*\s+(?=[\p{Lu}\p{N}«"“—–\-(ÀÉÈÊ])/gu; let m;
  while ((m = re.exec(t))) {
    const s = t.slice(d, m.index + m[0].length);
    if (m[0][0] === '.' && m[0][1] !== '.' && ABR.test(t.slice(Math.max(0, m.index - 8), m.index + 1)) && !/etc\.$/.test(t.slice(0, m.index + 1))) continue;
    out.push(s.trim()); d = m.index + m[0].length;
  }
  if (t.slice(d).trim()) out.push(t.slice(d).trim());
  return out;
}

const ROM = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
const romain = (r) => { let n = 0; for (let i = 0; i < r.length; i++) { const a = ROM[r[i]], b = ROM[r[i + 1]] || 0; n += a < b ? -a : a; } return n; };
const estRomain = (r) => /^(?=[IVXLC])(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/.test(r);
const ORD = ['', 'premier', 'deuxième', 'troisième', 'quatrième', 'cinquième', 'sixième', 'septième', 'huitième', 'neuvième', 'dixième', 'onzième', 'douzième', 'treizième', 'quatorzième', 'quinzième', 'seizième', 'dix-septième', 'dix-huitième', 'dix-neuvième', 'vingtième', 'vingt et unième'];

export function aDire(t, mode = 'ia') { // 'ia' : toutes les corrections ; 'sys' : celles de l'utilisateur ; 'brut' : aucune
  let s = ' ' + t + ' ';
  s = s.replace(/[’‘ʼ]/g, "'").replace(/[«»“”"„]/g, ' ').replace(/\[\d+\]/g, ' ')
    .replace(/(^|\s)[—–-]\s+/g, ', ').replace(/\s[—–]\s?/g, ', ').replace(/…/g, '...')
    .replace(/\bMM\.\s/g, 'messieurs ').replace(/\bS\. ?M\. (?=(?:le |la |l'|\p{Lu}))/gu, 'Sa Majesté ').replace(/\bM\.\s(?=\p{Lu}|(?:de|du|des|le|la|les|et)\s|[dl]')/gu, 'monsieur ').replace(/\bMme\b\.?/g, 'madame').replace(/\bMmes\b/g, 'mesdames').replace(/\bMlle\b\.?/g, 'mademoiselle')
    .replace(/\bDr\b\.?\s(?=\p{Lu})/gu, 'docteur ').replace(/\bMgr\b\.?/g, 'monseigneur').replace(/\bcf\./gi, 'confer').replace(/\betc\./g, 'et cetera.')
    .replace(/\bn[°º]\s?(?=\d)/gi, 'numéro ').replace(/§/g, 'paragraphe ').replace(/&/g, ' et ')
    .replace(/\bav\. J\.-C\./g, 'avant Jésus-Christ').replace(/\bapr?\. J\.-C\./g, 'après Jésus-Christ')
    .replace(/\b([IVX]{1,5})(?:e|ème|è)(?=[\s,.;:)])/g, (m, r) => (estRomain(r) && ORD[romain(r)]) || m)
    .replace(/\b(\p{Lu}\p{Ll}+) Ier(?![\p{L}])/gu, '$1 premier').replace(/\b(\d{1,2})(?:e|ème)(?=[\s,.;:)])/g, (m, n) => ORD[+n] || m).replace(/\b(\d{1,2})\s?h(?=[\s,.;:!?)])(?!\s?\d)/g, '$1 heures')
    .replace(/\b(\d{1,2})\s?h\s?(\d{2})\b/g, (m, h, mn) => `${+h} heures ${+mn || ''}`)
    .replace(/(\d)[ \u00a0\u202f](?=\d{3}\b)/g, '$1')
    .replace(/\b(chapitre|livre|partie|tome|acte|scène|volume|article|titre)\s+([IVXLC]+)\b/gi, (m, a, r) => (r === r.toUpperCase() && estRomain(r) ? `${a} ${romain(r)}` : m))
    .replace(/\b(\p{Lu}\p{Ll}+)\s+(II|III|IV|VI|VII|VIII|IX|XI|XII|XIII|XIV|XV|XVI|XVII|XVIII|XIX|XX|XXI|XXII|XXIII)\b/gu, (m, a, r) => `${a} ${romain(r)}`)
    .replace(/^\s*([IVXLC]{1,7})\.?\s*$/, (m, r) => (estRomain(r) ? ` ${romain(r)}. ` : m))
    .replace(/[*_#|<>{}\\^~=]/g, ' ').replace(/https?:\/\/\S+/g, 'lien internet');
  s = net(s).replace(/^[,;:.\s]+/, '').replace(/\s+([,.])/g, '$1').replace(/,\s*,/g, ',').replace(/([!?.;:]),/g, '$1');
  if (!/[\p{L}\p{N}]/u.test(s)) return [];
  s = mode === 'ia' ? corriger(s) : mode === 'sys' ? corrigerPerso(s) : s;
  if (!/[.!?;:,]$/.test(s)) s += '.';
  // une phrase trop longue est dite en plusieurs morceaux
  const out = []; let reste = s;
  while (reste.length > 320) {
    const zone = reste.slice(0, 320);
    let k = Math.max(zone.lastIndexOf('; '), zone.lastIndexOf(': '));
    if (k < 100) k = zone.lastIndexOf(', ');
    if (k < 100) k = zone.lastIndexOf(' ');
    if (k < 100) k = 319;
    out.push(reste.slice(0, k + 1).trim()); reste = reste.slice(k + 1).trim();
  }
  if (reste) out.push(reste);
  return out;
}

// Phrases d'un chapitre, regroupées en « parties » (un fichier audio par partie, environ 20 secondes)
export function structurer(chap, fin = 2) {
  const ph = [];
  chap.blocs.forEach((b, bi) => { const l = b.h ? [b.t] : phrases(b.t); l.forEach((t, i) => ph.push({ t, b: bi, h: !!b.h, pause: b.h ? 0.9 : i === l.length - 1 ? 0.6 : 0.3 })); });
  const parties = []; let c = null;
  ph.forEach((p, i) => {
    const max = fin === 1 ? (parties.length <= 1 ? 260 : 900) : parties.length <= 1 ? 180 : 340; // parties courtes : la lecture démarre vite
    if (!c || (c.car && c.car + p.t.length > max)) { c = { de: i, a: i, car: 0 }; parties.push(c); }
    c.a = i + 1; c.car += p.t.length; p.partie = parties.length - 1;
  });
  return { phrases: ph, parties };
}
