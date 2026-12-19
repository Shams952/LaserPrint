<p align="center">
  <img src="web/icons/icon-192.png" width="96" alt="">
</p>

<h1 align="center">LaserPrint by Shams</h1>

<p align="center">
  <b>🇫🇷 L'appli Android pour imprimantes thermiques A4 Bluetooth</b><br>
  <b>🇬🇧 The Android app for Bluetooth A4 thermal printers</b>
</p>

<p align="center">
  <a href="https://github.com/Moushamir/LaserPrint/raw/main/dist/LaserPrint.apk"><b>⬇️ Télécharger l'APK / Download the APK</b></a>
</p>

<p align="center">
  <img src="screenshots/01-accueil.jpg" width="200" alt="Accueil">
  <img src="screenshots/04-visionneuse.jpg" width="200" alt="Visionneuse">
  <img src="screenshots/02-recadrage.jpg" width="200" alt="Recadrage">
  <img src="screenshots/07-organiseur.jpg" width="200" alt="Organiseur">
</p>

---

## 🇫🇷 Français

L'application d'origine fournie avec ces imprimantes (SharpFox) étant peu pratique, LaserPrint la remplace avec une interface moderne et beaucoup plus de fonctions. Pensée pour l'imprimante thermique portable **A4 C80** (aussi vendue sous d'autres marques), elle fonctionne avec la plupart des imprimantes thermiques Bluetooth ESC/POS ou TSPL.

### Fonctions
- **Tout imprimer** : photos, PDF de plusieurs pages, documents scannés, notes, QR codes (lien, texte, Wi-Fi), texte copié, partage depuis n'importe quelle appli.
- **Scan intelligent** : détection automatique de la feuille, redressement de la perspective, recadrage manuel des 4 coins.
- **Aperçu avant impression** du vrai rendu thermique, page par page.
- **Organiser les pages** : supprimer, réordonner par glisser-déposer, pivoter, dupliquer.
- **Mise en page** : orientation portrait / paysage / auto, ajustement automatique au A4, formats A4, A5, B5, Letter et rouleaux, 2 ou 4 pages par feuille, mode affiche, marges, copies, choix des pages, numéros de page.
- **Rendus** : Auto, Document (texte net), Photo, Mixte, Trait, Trame, avec luminosité, contraste et noirceur.
- **Export PDF compressé** à partager (Drive, WhatsApp, e-mail…) ou à enregistrer.
- **Historique** des impressions avec réimpression en un geste.
- **Mises à jour intégrées** : l'appli prévient quand une nouvelle version est disponible et l'installe en un geste.
- **Notifications** des nouveautés (désactivables dans les Réglages).
- Interface façon **One UI**, **mode sombre**, fonctionne **hors ligne**.

### Installation
1. Sur votre téléphone Android (8.0 ou plus récent), touchez **[Télécharger l'APK](https://github.com/Moushamir/LaserPrint/raw/main/dist/LaserPrint.apk)**.
2. Ouvrez le fichier téléchargé. Si Android le demande, autorisez l'installation depuis votre navigateur.
3. Si Play Protect affiche « Application inconnue », touchez **Plus de détails › Installer quand même**.
4. Allumez l'imprimante, ouvrez LaserPrint et touchez **Ajouter** pour la connecter.

Si rien ne s'imprime : **Réglages › Langage de l'imprimante**, essayez ESC/POS puis TSPL, avec une **Page de test**.

### Mises à jour
L'appli vérifie elle-même les nouvelles versions publiées ici (dossier `dist/`) et propose de les installer. La première fois, Android demande d'autoriser LaserPrint à installer des applis : c'est normal.

---

## 🇬🇧 English

The stock app shipped with these printers (SharpFox) is clumsy, so LaserPrint replaces it with a modern interface and many more features. Designed for the portable **A4 C80** thermal printer (also sold under other brands), it works with most Bluetooth thermal printers using ESC/POS or TSPL.

### Features
- **Print anything**: photos, multi-page PDFs, scanned documents, notes, QR codes (link, text, Wi-Fi), copied text, sharing from any app.
- **Smart scan**: automatic page detection, perspective correction, manual 4-corner crop.
- **Print preview** of the real thermal output, page by page.
- **Organise pages**: delete, drag to reorder, rotate, duplicate.
- **Layout**: portrait / landscape / auto orientation, automatic fit to A4, A4, A5, B5, Letter and roll paper, 2 or 4 pages per sheet, poster mode, margins, copies, page ranges, page numbers.
- **Rendering**: Auto, Document (crisp text), Photo, Mixed, Line art, Halftone, with brightness, contrast and darkness.
- **Compressed PDF export** to share (Drive, WhatsApp, email…) or save.
- **Print history** with one-tap reprint.
- **Built-in updates**: the app tells you when a new version is out and installs it in one tap.
- **Notifications** about news (can be turned off in Settings).
- **One UI** style, **dark mode**, works **offline**.

### Install
1. On your Android phone (8.0 or newer), tap **[Download the APK](https://github.com/Moushamir/LaserPrint/raw/main/dist/LaserPrint.apk)**.
2. Open the downloaded file. If Android asks, allow installs from your browser.
3. If Play Protect shows "Unknown app", tap **More details › Install anyway**.
4. Turn the printer on, open LaserPrint and tap **Add** to connect it.

Nothing prints? Go to **Settings › Printer language**, try ESC/POS then TSPL, and print a **Test page**.

### Updates
The app checks for new versions published here (`dist/` folder) and offers to install them. The first time, Android asks you to allow LaserPrint to install apps: this is expected.

---

<p align="center">
  <img src="screenshots/06-options.jpg" width="200" alt="Options">
  <img src="screenshots/11-qr-code.jpg" width="200" alt="QR code">
  <img src="screenshots/13-historique.jpg" width="200" alt="Historique">
  <img src="screenshots/mise-a-jour.jpg" width="200" alt="Mise à jour">
</p>
<p align="center">
  <img src="screenshots/clair-accueil.jpg" width="200" alt="Accueil, thème clair">
  <img src="screenshots/clair-visionneuse.jpg" width="200" alt="Visionneuse, thème clair">
  <img src="screenshots/clair-organiseur.jpg" width="200" alt="Organiseur, thème clair">
  <img src="screenshots/15-reglages.jpg" width="200" alt="Réglages">
</p>

## Code source / Source code
- `web/` : l'interface (HTML, CSS, JavaScript) / the interface.
- `android/` : l'appli Android (WebView + Bluetooth natif) / the Android app (WebView + native Bluetooth).

```sh
cd android
./sync-web.sh                 # copie web/ dans l'appli / copies web/ into the app
gradle assembleRelease        # -> app/build/outputs/apk/release/
```

La signature se configure dans `android/keystore/keystore.properties` (non publié). / Signing is set in `android/keystore/keystore.properties` (not published).
