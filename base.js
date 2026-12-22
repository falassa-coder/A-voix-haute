// Stockage local (IndexedDB) : tout reste sur l'appareil
let db;
const req = (r) => new Promise((ok, ko) => { r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); });
export async function ouvrir() {
  const r = indexedDB.open('a-voix-haute', 2);
  r.onupgradeneeded = () => { for (const s of ['livres', 'chapitres', 'audio', 'infos', 'fichiers']) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s); };
  r.onblocked = () => alert('Ferme les autres onglets de l’application, puis recharge cette page.');
  db = await req(r); db.onversionchange = () => db.close();
}
export const get = (s, k) => req(db.transaction(s).objectStore(s).get(k));
export const tous = (s) => req(db.transaction(s).objectStore(s).getAll());
const fin = (t) => new Promise((ok, ko) => { t.oncomplete = () => ok(); t.onerror = t.onabort = () => ko(t.error); });
export function put(s, k, v) { const t = db.transaction(s, 'readwrite'); t.objectStore(s).put(v, k); return fin(t); }
export function putAudio(k, blob, info) { const t = db.transaction(['audio', 'infos'], 'readwrite'); t.objectStore('audio').put(blob, k); t.objectStore('infos').put(info, k); return fin(t); }
const plage = (p) => IDBKeyRange.bound(p, p + '\uffff');
export async function infos(p) {
  const s = db.transaction('infos').objectStore('infos');
  const [k, v] = await Promise.all([req(s.getAllKeys(plage(p))), req(s.getAll(plage(p)))]);
  return new Map(k.map((x, i) => [x, v[i]]));
}
export const chapitres = (id, n) => { const s = db.transaction('chapitres').objectStore('chapitres'); return Promise.all(Array.from({ length: n }, (_, i) => req(s.get(`${id}:${i}`)))); };
export function effacer(id, audioSeul) {
  const t = db.transaction(['livres', 'chapitres', 'audio', 'infos', 'fichiers'], 'readwrite');
  t.objectStore('audio').delete(plage(id + '|')); t.objectStore('infos').delete(plage(id + '|'));
  if (!audioSeul) { t.objectStore('chapitres').delete(plage(id + ':')); t.objectStore('livres').delete(id); t.objectStore('fichiers').delete(id); }
  return fin(t);
}
export function oter(cles) { const t = db.transaction(['audio', 'infos'], 'readwrite'); for (const k of cles) { t.objectStore('audio').delete(k); t.objectStore('infos').delete(k); } return fin(t); }
