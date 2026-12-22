# À voix haute

Lecteur personnel de livres à voix haute : EPUB, PDF, Word, TXT, texte collé, livres audio MP3.

## Mise en ligne sur GitHub Pages
1. Décompresse le dossier.
2. Crée un nouveau dépôt GitHub public, par exemple `a-voix-haute`.
3. « Add file » puis « Upload files » : glisse tout le contenu du dossier, y compris le dossier `moteur`. Valide.
4. « Settings », « Pages », branche `main`, dossier `/ (root)`, « Save ».
5. Ouvre l'adresse affichée après une ou deux minutes.

Sur le téléphone, ouvre la même adresse et choisis « Ajouter à l'écran d'accueil » (Chrome sur Android, Safari sur iPhone).

Ouvrir `index.html` par double-clic ne fonctionne pas : l'application a besoin d'une adresse web.

## À savoir
- Les livres et l'audio restent dans le navigateur de chaque appareil. Rien n'est envoyé sur GitHub. Effacer les données du navigateur les supprime.
- Audio : environ 29 Mo par heure d'écoute.
- N'ajoute jamais de livres dans le dépôt GitHub, il est public.
- Après une modification du code, recharge la page. Si tu modifies un fichier de `moteur`, change `app-v1` en `app-v2` dans `sw.js`.

## Composants libres
Piper et ses voix (Siwis : CC BY 4.0, Jessica et Pierre : CC BY-SA 4.0, Tom : AGPLv3), eSpeak NG (GPLv3), ONNX Runtime (MIT), pdf.js (Apache 2.0), JSZip (MIT), Mammoth (BSD), lamejs (LGPL), police Literata (OFL).
