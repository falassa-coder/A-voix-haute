// Onglet « Explorer » : classiques du domaine public, livrés avec l'application dans classiques.zip
// [identifiant, titre, auteur, rayon, nombre de chapitres, nombre de caractères]
export const CLASSIQUES = [
  ["miserables-1", "Les Misérables, tome 1 : Fantine", "Victor Hugo", "Romans", 70, 648469],
  ["miserables-2", "Les Misérables, tome 2 : Cosette", "Victor Hugo", "Romans", 76, 572037],
  ["miserables-3", "Les Misérables, tome 3 : Marius", "Victor Hugo", "Romans", 76, 502938],
  ["miserables-4", "Les Misérables, tome 4 : L’Idylle rue Plumet", "Victor Hugo", "Romans", 76, 717486],
  ["miserables-5", "Les Misérables, tome 5 : Jean Valjean", "Victor Hugo", "Romans", 67, 616009],
  ["notre-dame", "Notre-Dame de Paris", "Victor Hugo", "Romans", 59, 1014132],
  ["condamne", "Le Dernier Jour d’un condamné", "Victor Hugo", "Romans", 49, 133983],
  ["germinal", "Germinal", "Émile Zola", "Romans", 40, 999093],
  ["bonheur-dames", "Au Bonheur des Dames", "Émile Zola", "Romans", 16, 906461],
  ["rouge-noir", "Le Rouge et le Noir", "Stendhal", "Romans", 75, 997652],
  ["bovary", "Madame Bovary", "Gustave Flaubert", "Romans", 35, 679358],
  ["bel-ami", "Bel-Ami", "Guy de Maupassant", "Romans", 18, 617373],
  ["une-vie", "Une vie", "Guy de Maupassant", "Romans", 14, 437076],
  ["sans-famille", "Sans famille", "Hector Malot", "Romans", 42, 664827],
  ["petit-chose", "Le Petit Chose", "Alphonse Daudet", "Romans", 30, 479077],
  ["mare-diable", "La Mare au diable", "George Sand", "Romans", 21, 207836],
  ["fadette", "La Petite Fadette", "George Sand", "Romans", 40, 321984],
  ["swann", "Du côté de chez Swann", "Marcel Proust", "Romans", 21, 994944],
  ["monte-cristo-1", "Le Comte de Monte-Cristo, tome 1", "Alexandre Dumas", "Aventures et mystère", 31, 718734],
  ["monte-cristo-2", "Le Comte de Monte-Cristo, tome 2", "Alexandre Dumas", "Aventures et mystère", 24, 698708],
  ["monte-cristo-3", "Le Comte de Monte-Cristo, tome 3", "Alexandre Dumas", "Aventures et mystère", 29, 663049],
  ["monte-cristo-4", "Le Comte de Monte-Cristo, tome 4", "Alexandre Dumas", "Aventures et mystère", 33, 679531],
  ["mousquetaires", "Les Trois Mousquetaires", "Alexandre Dumas", "Aventures et mystère", 69, 1305103],
  ["tour-monde", "Le Tour du monde en 80 jours", "Jules Verne", "Aventures et mystère", 37, 413857],
  ["vingt-mille", "Vingt mille lieues sous les mers", "Jules Verne", "Aventures et mystère", 47, 861376],
  ["centre-terre", "Voyage au centre de la Terre", "Jules Verne", "Aventures et mystère", 45, 408528],
  ["ile-mysterieuse", "L’Île mystérieuse", "Jules Verne", "Aventures et mystère", 62, 1196227],
  ["strogoff", "Michel Strogoff", "Jules Verne", "Aventures et mystère", 32, 633881],
  ["lupin", "Arsène Lupin, gentleman-cambrioleur", "Maurice Leblanc", "Aventures et mystère", 9, 321221],
  ["chambre-jaune", "Le Mystère de la chambre jaune", "Gaston Leroux", "Aventures et mystère", 29, 497276],
  ["ouest-africain", "Contes de l’Ouest africain", "Recueillis par F.-V. Équilbecq, 1913", "Contes et nouvelles", 18, 72071],
  ["candide", "Candide", "Voltaire", "Contes et nouvelles", 30, 184903],
  ["zadig", "Zadig", "Voltaire", "Contes et nouvelles", 21, 143701],
  ["moulin", "Lettres de mon moulin", "Alphonse Daudet", "Contes et nouvelles", 25, 271324],
  ["horla", "Le Horla et autres nouvelles", "Guy de Maupassant", "Contes et nouvelles", 14, 240891],
  ["boule-suif", "Boule de suif et autres nouvelles", "Guy de Maupassant", "Contes et nouvelles", 12, 216801],
  ["becasse", "Contes de la bécasse", "Guy de Maupassant", "Contes et nouvelles", 17, 201373]
].map(([id, titre, auteur, rayon, n, car]) => ({ id, titre, auteur, rayon, n, car }));
export const RAYONS = ['Contes et nouvelles', 'Aventures et mystère', 'Romans'];

let archive = null;
export function ouvrirArchive(progres) {
  return (archive ||= (async () => {
    await new Promise((ok, ko) => { if (globalThis.JSZip) return ok(); const s = document.createElement('script'); s.src = './jszip.min.js'; s.onload = ok; s.onerror = () => { s.remove(); ko(new Error('jszip.min.js est introuvable sur ton site.')); }; document.head.append(s); });
    let r; try { r = await fetch('./classiques.zip'); } catch (e) { throw new Error('Connexion nécessaire pour le premier ajout.'); }
    if (!r.ok) throw new Error('classiques.zip est introuvable sur ton site. Vérifie qu’il est bien sur GitHub.');
    const total = +r.headers.get('content-length') || 8e6, l = r.body.getReader(), b = []; let recu = 0;
    for (;;) { const { done, value } = await l.read(); if (done) break; b.push(value); recu += value.length; progres && progres(Math.min(99, Math.round((recu / total) * 100))); }
    return JSZip.loadAsync(new Blob(b));
  })().catch((e) => { archive = null; throw e; }));
}
export async function lireClassique(id, progres) {
  const f = (await ouvrirArchive(progres)).file(id + '.txt'); if (!f) throw new Error('Ce livre manque dans la collection.');
  return (await f.async('string')).split('\x01').slice(1).map((c) => { const [titre, ...l] = c.trim().split('\n'); return { titre, blocs: l.filter(Boolean).map((t) => (t[0] === '#' ? { t: t.slice(1), h: true } : { t })) }; });
}
