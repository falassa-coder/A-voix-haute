// Catalogue des voix françaises (projet libre Piper). Téléchargées une fois, puis gardées sur l'appareil.
const HF = 'https://huggingface.co/rhasspy/piper-voices/resolve/main/fr/fr_FR/';
const HF2 = 'https://huggingface.co/diffusionstudio/piper-voices/resolve/main/fr/fr_FR/';
const f = (p) => [HF + p, HF2 + p];
export const VOIX = [
  { id: 'siwis', nom: 'Siwis', genre: 'Femme', note: 'Claire et posée', mo: 63, urls: f('siwis/medium/fr_FR-siwis-medium.onnx'), locuteur: null },
  { id: 'jessica', nom: 'Jessica', genre: 'Femme', note: 'Timbre plus chaud', mo: 77, urls: f('upmc/medium/fr_FR-upmc-medium.onnx'), locuteur: 0 },
  { id: 'pierre', nom: 'Pierre', genre: 'Homme', note: 'Même fichier que Jessica', mo: 77, urls: f('upmc/medium/fr_FR-upmc-medium.onnx'), locuteur: 1 },
  { id: 'tom', nom: 'Tom', genre: 'Homme', note: 'Plus lente à préparer', mo: 63, urls: f('tom/medium/fr_FR-tom-medium.onnx'), locuteur: null },
];
export const voixParId = (id) => VOIX.find((v) => v.id === id);
export const CACHE_VOIX = 'voix-v1';
