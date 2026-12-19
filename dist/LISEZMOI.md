# Publier une mise à jour ou un message

Ce dossier est lu par toutes les applis LaserPrint installées (au lancement, et toutes les 6 heures en arrière-plan).

## Mise à jour
1. Remplacer `LaserPrint.apk` par la nouvelle version (même nom, même clé de signature, `versionName` plus grand).
2. Dans `latest.json`, changer `version`, `size` (taille du fichier en octets) et `notes` (les nouveautés, une par ligne).

## Message ou promotion
Ajouter un objet dans la liste `messages` de `news.json` :

```json
{
  "messages": [
    {
      "id": "scanpro-2027",
      "title": "Découvrez ScanPro by Shams",
      "text": "Ma nouvelle appli pour scanner vos documents.",
      "image": "https://raw.githubusercontent.com/Moushamir/LaserPrint/main/dist/promo-scanpro.jpg",
      "button": "Découvrir",
      "url": "https://play.google.com/store/apps/details?id=...",
      "start": "2027-01-10",
      "end": "2027-02-10",
      "notify": true
    }
  ]
}
```

- `id` : unique, chaque message n'est montré qu'une fois par téléphone.
- `image`, `button`, `url`, `start`, `end` : facultatifs. L'image (format 2:1, JPEG ou PNG) se met dans ce dossier.
- `notify` : `false` pour afficher seulement la popup dans l'appli, sans notification Android.
