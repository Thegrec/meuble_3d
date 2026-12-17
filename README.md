# Meuble3D

Meuble3D est une application de bureau, pour Windows et Linux, qui sert à concevoir des meubles en panneaux de bois.
On assemble des planches en 3D, on leur donne une vraie texture de bois et on obtient une liste de découpe prête pour l'atelier.

![Meuble3D : buffet avec textures ambientCG, liste des planches et propriétés](docs/captures/etape2-materiau.png)

Fonctions principales :

- **Planches** : ajout, déplacement et rotation à la souris (gizmo), dimensions au millimètre, duplication, annuler/rétablir.
- **Gabarits** : caisson, étagère, tiroir sur coulisses (épaisseur réglable), porte à charnières et abattant à vérins, paramétrés à l'insertion.
- **Magnétisme** : sur la grille (pas réglable) et bord à bord entre planches.
- **Matériaux réalistes** : textures PBR [ambientCG](https://ambientcg.com) (couleur, relief, rugosité, occlusion), à l'échelle réelle. Sens du fil et chants réglables.
- **Exports** : liste de découpe CSV (Excel), image PNG haute définition, modèle 3D GLB (Blender, visionneuses…).
- **Fichier projet `.meuble3d`** : un seul fichier, textures comprises, que l'on peut partager.

| Bibliothèque de matériaux | Liste de découpe | Rendu PNG |
|---|---|---|
| ![Bibliothèque](docs/captures/etape2-bibliotheque.png) | ![Liste de découpe](docs/captures/etape3-decoupe.png) | ![Rendu](docs/captures/etape3-rendu.png) |

---

## Installation sous Windows (10 et 11, 64 bits)

Deux versions au choix :

- **Installeur** `Meuble3D_<version>_x64-setup.exe` (recommandé). Il installe l'application pour l'utilisateur courant, sans droits administrateur, et crée un raccourci dans le menu Démarrer.
- **Exécutable portable** `Meuble3D_<version>_x64_portable.exe`. Rien à installer : il se lance directement, depuis n'importe quel dossier ou une clé USB.

**WebView2.** Meuble3D affiche son interface avec le moteur Microsoft Edge WebView2.
- Il est déjà présent sur Windows 11 et sur un Windows 10 à jour.
- S'il manque, l'installeur le télécharge automatiquement (connexion Internet nécessaire à ce moment-là).
- La version portable ne l'installe pas. Si l'application ne s'ouvre pas, installez le « Evergreen Bootstrapper » : <https://developer.microsoft.com/microsoft-edge/webview2/>. Pour un ordinateur hors ligne, prenez le « Evergreen Standalone Installer ».

**Avertissement SmartScreen.** Les exécutables ne sont pas signés numériquement : un certificat de signature de code est payant et n'a pas été acheté pour ce projet. Au premier lancement, Windows affiche « Windows a protégé votre ordinateur ». Pour continuer :
1. cliquez sur **Informations complémentaires** ;
2. cliquez sur **Exécuter quand même**.

Ne le faites que si vous avez obtenu le fichier d'une source de confiance. Vous pouvez aussi comparer son empreinte avec celle qui est publiée : `Get-FileHash .\Meuble3D_*_x64-setup.exe -Algorithm SHA256` dans PowerShell.

**Désinstallation** : Paramètres → Applications → Meuble3D → Désinstaller. La version portable se supprime simplement. Dans les deux cas, vos matériaux restent en place (voir [Données utilisateur](#données-utilisateur)).

## Installation sous Linux (64 bits)

### AppImage (toutes distributions récentes)

```bash
chmod +x Meuble3D_*_amd64.AppImage
./Meuble3D_*_amd64.AppImage
```

Si un message indique que **FUSE** est absent (par exemple sur Ubuntu 24.04 sans `libfuse2`), deux solutions :

```bash
./Meuble3D_*_amd64.AppImage --appimage-extract-and-run     # sans rien installer
sudo apt install libfuse2t64                               # ou installer FUSE 2 (Ubuntu 24.04)
```

### Paquet .deb (Debian, Ubuntu, Mint…)

```bash
sudo apt install ./Meuble3D_*_amd64.deb
meuble3d
```

Ce paquet dépend de `libwebkit2gtk-4.1-0`, que `apt` installe automatiquement. Pour désinstaller : `sudo apt remove meuble3d`.

### Problèmes d'affichage

Fenêtre blanche ou noire, ou plantage au démarrage (pilotes NVIDIA, certaines sessions Wayland) ? Lancez l'application avec :

```bash
WEBKIT_DISABLE_DMABUF_RENDERER=1 ./Meuble3D_*_amd64.AppImage
```

---

## Prise en main

> 📘 **Tutoriel illustré pas à pas** : [docs/HOWTO.md](docs/HOWTO.md) — construction complète d'une table de chevet (tourillons, rainures, trous, tenons, tiroir sur coulisses, porte et abattant, quarts de rond, charnière, pieds, matériaux, liste de découpe).

1. **Ajouter des planches** : bouton **＋ Planche**, ou un gabarit (**Caisson**, **Étagère**, **Tiroir**, **Porte**). Un dialogue demande les dimensions extérieures et l'épaisseur.
2. **Sélectionner** une planche : clic dans la vue 3D ou dans la liste de gauche. **Maj+clic** ajoute une planche à la sélection ou l'en retire.
3. **Déplacer / pivoter** : faites glisser les poignées du gizmo (outils **Déplacer** `G` et **Pivoter** `R`), ou saisissez les valeurs dans l'onglet **Propriétés** (dimensions, position, rotation en mm et en degrés).
4. **Magnétisme** (barre d'outils) :
   - **Grille** : arrondit les positions au pas choisi (10 mm par défaut) ;
   - **Bord à bord** : colle une planche contre ses voisines.
6. **Usiner et assembler** (groupe **Liaisons**) : **Profil d'arête** (`P` : quart de rond, chanfrein, feuillure), **Percer** (`T`), **Rainurer** (`U`) et **Assembler** (`A`). Ce dernier perce automatiquement des **tourillons** ou des **lamellos** entre les planches sélectionnées qui se touchent ; le nombre de perçages dépend de la longueur de la jonction. Les gabarits **Caisson** et **Étagère** sont assemblés par tourillons dès l'insertion (au choix : lamellos ou aucun). La liste de découpe compte la quincaillerie.
7. **Portes, abattants et tiroirs** : sélectionnez un caisson puis **Porte** pour l'habiller d'une porte à charnières (une ou deux, en applique ou encastrée ; boîtiers Ø35 et embases percés automatiquement) ou d'un abattant à vérins à gaz, avec ou sans poignée (barre vissée, 2 × Ø5 ; bouton Ajouter / Retirer la poignée). L'angle d'ouverture se règle dans **Propriétés › Ouverture**. Le **Tiroir** reçoit deux coulisses dont on règle l'épaisseur (0 = sans).
5. **Vues** : orbite, face, dessus, côté. **Cadrer tout** (`F`) recentre la vue.

**Souris** (vue 3D) :
- clic gauche : tourner ;
- clic droit : déplacer la vue ;
- molette : zoomer ;
- clic molette glissé **sur une planche** : la déplacer, avec son groupe lié ou la sélection qui la contient. Elle suit le pointeur dans le plan face à la vue ; **Maj** : déplacement horizontal (au sol) ; **Alt** : la planche seule. Le magnétisme s'applique, et Ctrl+Z annule le glisser en une fois.

### Raccourcis clavier

Sur macOS, Cmd remplace Ctrl.

| Raccourci | Action |
|---|---|
| Ctrl+N | Nouveau projet |
| Ctrl+O | Ouvrir un projet |
| Ctrl+S | Enregistrer |
| Ctrl+Maj+S | Enregistrer sous |
| Ctrl+Z | Annuler |
| Ctrl+Y ou Ctrl+Maj+Z | Rétablir |
| Ctrl+D | Dupliquer la sélection |
| Ctrl+A | Tout sélectionner |
| Suppr ou Retour arrière | Supprimer la sélection |
| Échap | Désélectionner |
| G | Outil Déplacer |
| R | Outil Pivoter |
| F | Cadrer tout |
| Double-clic (liste) | Renommer une planche |
| ? ou F1 | Aide des raccourcis |

Dans l'application de bureau, F5, Ctrl+R (rechargement), Ctrl+P et Ctrl+F sont désactivés : un rechargement ferait perdre le projet non enregistré.

---

## Matériaux ambientCG

Les textures viennent d'[ambientCG](https://ambientcg.com). Elles sont sous licence **CC0** : domaine public, utilisables librement, même commercialement, sans attribution obligatoire.

Onglet **Matériaux**, trois façons d'ajouter un matériau :

- **Importer un ZIP téléchargé** : sur ambientcg.com, téléchargez un matériau (par exemple `Wood049_2K-JPG.zip`), puis utilisez **Importer** et choisissez le ZIP. Aucune connexion n'est nécessaire ensuite.
- **Importer des images** : un jeu de cartes (`…_Color.jpg`, `…_NormalGL.jpg`, `…_Roughness.jpg`…), un dossier, ou une simple photo JPG/PNG (matériau « teinte », couleur seule).
- **Recherche en ligne** (application de bureau, connexion Internet nécessaire) : cherchez « wood », « oak »… choisissez la résolution (1K, 2K, 4K), puis téléchargez. Le téléchargement s'affiche dans la barre d'état et peut être annulé.

Limites à l'import :
- 256 Mio par image ;
- 16 384 px de côté et 268 Mpx par image (au-delà, l'image est refusée, car elle saturerait la mémoire) ;
- ZIP de 1 Gio au plus.

Les textures affichées sont réduites à 4096 px. Les fichiers d'origine ne sont pas modifiés.

**Réglages d'un matériau** (onglet Matériaux) :
- **Échelle réelle** : taille, en mm, couverte par une répétition de la texture (1000 mm par défaut pour ambientCG, qui photographie environ 1 m × 1 m). Elle peut être modifiée planche par planche dans Propriétés.
- **Fil image** : indique si le veinage de la photo est horizontal ou vertical.

**Réglages d'une planche** (Propriétés) :
- **Sens du fil** : long (le long de la plus grande dimension) ou travers (90°). Il est repris dans la liste de découpe.
- **Échelle** propre à la planche et **décalage** de la texture.
- **Chants** : matériau distinct des faces (par exemple une bande de chant en noyer sur un panneau en chêne). Dans l'onglet Matériaux, bloc **Appliquer**, ligne **Chants** (planche active, sélection ou tout le meuble), ou glisser-déposer d'une vignette sur la planche avec la touche Maj enfoncée.

---

## Fichiers et exports

| Fichier | Contenu |
|---|---|
| **`.meuble3d`** | Projet complet : archive ZIP contenant `project.json` (planches, vue) et les textures des matériaux utilisés. À l'ouverture, ces matériaux sont ajoutés à la bibliothèque s'ils n'y sont pas déjà. On peut donc envoyer un projet à quelqu'un qui n'a pas les matériaux. Taille indicative : quelques Mo en 1K, 20 à 60 Mo par matériau 4K. |
| **CSV** (liste de découpe) | Longueur (dans le sens du fil), largeur, épaisseur, matériau, chants, sens du fil, quantité. Planches identiques regroupées, plus les totaux en m² par matériau. Séparateur `;`, virgule décimale, UTF-8 : il s'ouvre directement dans Excel en français. Sous LibreOffice, choisissez UTF-8 et le séparateur `;`. Un nom de planche qui commence par `=`, `+`, `@` ou `-` suivi d'un chiffre reçoit une apostrophe, par sécurité contre les formules. |
| **PNG** | Rendu de la vue actuelle sans grille, gizmo ni sélection : 1×, 2×, 4× ou largeur libre, jusqu'à 8192 px. Fond transparent possible. Si la carte graphique ne suit pas, l'image est automatiquement refaite en taille réduite, et la barre d'état l'indique. |
| **GLB** (glTF binaire) | Modèle 3D avec matériaux et textures, **en mètres** (axe Y vers le haut), un nœud nommé par planche. Il s'ouvre dans Blender (Fichier → Importer → glTF), dans les visionneuses glTF/GLB et dans SketchUp (avec une extension d'import glTF). |

Il n'y a pas d'enregistrement automatique. Pensez à enregistrer (Ctrl+S). À la fermeture, l'application propose d'enregistrer les modifications.

---

## Données utilisateur

La bibliothèque de matériaux est rangée dans le dossier de données de l'application :

| Système | Dossier |
|---|---|
| Windows | `%APPDATA%\fr.meuble3d.app\` (en général `C:\Users\<vous>\AppData\Roaming\fr.meuble3d.app\`) |
| Linux | `~/.local/share/fr.meuble3d.app/` (ou `$XDG_DATA_HOME/fr.meuble3d.app/`) |

Ce dossier contient :
- `library.json` : la liste des matériaux et leurs réglages ;
- `materials/<id>/` : les textures de chaque matériau et sa vignette ;
- `tmp/` : les téléchargements en cours (vidé au démarrage) ;
- éventuellement `library.json.corrompu-<date>` : copie de secours d'une bibliothèque illisible.

**Sauvegarde** : copiez tout le dossier, application fermée. La désinstallation ne le supprime pas : supprimez-le à la main pour repartir de zéro.

Vos projets `.meuble3d` sont enregistrés là où vous le choisissez.

---

## Compiler depuis les sources

Le détail (prérequis, compilation croisée Windows depuis Linux, CI) se trouve dans [docs/BUILD.md](docs/BUILD.md). En résumé :

**Linux** (Ubuntu 22.04 ou 24.04) :

```bash
sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev \
  libssl-dev libayatana-appindicator3-dev librsvg2-dev patchelf
# Rust stable (rustup) et Node 22
npm ci
npx tauri build --bundles appimage,deb
```

**Windows** (Visual Studio Build Tools 2022 « Développement Desktop en C++ », Rust stable MSVC, Node 22) :

```powershell
npm ci
npx tauri build --bundles nsis
```

**Développement** : `npm run tauri dev` (fenêtre de l'application) ou `npm run dev` (interface seule dans un navigateur, sans la recherche en ligne).

## Tests

```bash
npm test                                             # tests unitaires (Vitest)
cargo test --manifest-path src-tauri/Cargo.toml      # tests Rust (chemins autorisés, hôtes, écriture atomique…)
npm run build                                        # vérification TypeScript + build
node scripts/e2e-etape1.mjs                          # parcours de bout en bout dans Chrome headless
node scripts/e2e-etape2.mjs                          #   (puppeteer-core ; chacun lance son propre
node scripts/e2e-etape3.mjs                          #    serveur vite preview, puis l'arrête)
node scripts/e2e-final.mjs
```

Les scripts e2e acceptent `SKIP_BUILD=1` pour réutiliser `dist/`. Ils ont besoin de Chrome ou de Chromium (`/usr/bin/google-chrome` par défaut ; sinon, indiquez le chemin dans la variable `CHROME`).

---

## Limites connues

- **Exécutables non signés** : avertissement SmartScreen sous Windows (voir plus haut).
- **Non testé sur un vrai Windows** : la version Windows est compilée par compilation croisée depuis Linux, puis vérifiée par les tests automatiques. Elle n'a pas encore été essayée sur un PC Windows réel (WebView2, dialogues de fichiers, SmartScreen).
- **Téléchargement ambientCG non testé en conditions réelles** : l'environnement de développement n'avait pas accès à ambientcg.com. La recherche et le téléchargement ont été testés avec des réponses simulées et une archive d'exemple.
- **Rendu PNG sous Linux** (WebKitGTK) : le rendu par tuiles est conçu pour fonctionner, mais il n'a été vérifié que dans Chromium.
- Pas d'enregistrement automatique ni de liste de projets récents. Après un redémarrage, « Enregistrer » redemande l'emplacement du fichier.
- Les textures sont réduites à 4096 px pour l'affichage.
- Navigateur (mode développement) : Ctrl+N ne peut pas être intercepté, et la recherche en ligne est bloquée par le CORS.

## Dépannage

- **Vue 3D noire, ou message « contexte WebGL perdu »** : enregistrez le projet, mettez à jour le pilote graphique, préférez des textures 1K ou 2K, puis redémarrez l'application.
- **Recherche en ligne impossible derrière un proxy d'entreprise** : l'application utilise le magasin de certificats du système. Importez plutôt les ZIP téléchargés depuis un navigateur.
- **Un projet s'ouvre avec des avertissements** (matériau manquant, image refusée…) : les éléments en cause sont remplacés par le bois par défaut. Le reste du projet est intact.

## Licence

Licence de Meuble3D : **à définir**.

Composants tiers :
- three.js (MIT) ;
- JSZip (MIT ou GPLv3, au choix ; utilisé ici sous MIT) ;
- Tauri (MIT ou Apache-2.0).

Les textures ambientCG sont sous CC0.
