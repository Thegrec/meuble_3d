# Revue de code — étape 3 (fichier projet, CSV, PNG, GLB, fermeture)

Relecture en lecture seule. Périmètre : `src/core/{projectFile,projectZip,cutlist,exportSize,glb,imageSize}.ts`, `src/export/gltf.ts`, `src/ui/{editor,exportDialogs,menu,confirmDialog}.ts`, `src/scene/viewer.ts` (`snapshot`), `src/platform.ts`, `src-tauri/src/{lib,guard}.rs`.

**Verdict** : aucun point bloquant. L'enregistrement est atomique, l'ouverture est bien protégée (zip-slip, tailles, JSON, DOM) et le pont JS ↔ Rust est cohérent. Restent deux risques de perte de données (écrasement silencieux, rechargement de la page) et quelques trous à l'ouverture d'un fichier piégé (images géantes, matériaux non référencés).

## 1. Corrections demandées par la revue de l'étape 2

| Point | État | Remarque |
|---|---|---|
| Écriture atomique (`write_file`) | **Fait** | `guard.rs:326` : temporaire `create_new`, `sync_all`, `rename`, fsync du dossier sous Unix, temporaire supprimé en cas d'erreur. Voir M3 (droits du fichier). |
| Téléchargement : temporaire unique + rename | **Fait** | `lib.rs:802-842`, annulation revérifiée avant le rename. |
| `cancel_download` | **Fait** | `lib.rs:684`, inscription retirée par `Drop`, testé. JS : `platform.ts:157`. |
| Redirections | **Fait** | `max_redirects(0)` et boucle manuelle `lib.rs:551-574`. `verifier_redirection` refuse les IP littérales, `localhost`, les ports ≠ 443 et les identifiants. `*.struffelproductions.com` reste plus large que nécessaire (acceptable). |
| `pick_open` : erreur explicite si `canonicalize` échoue | **Fait** | `lib.rs:298-304`, aucune autorisation partielle. |
| `pick_open` `allowWrite` | **Fait** | `lib.rs:294`, ignoré pour un dossier. Utilisé par `editor.ts:572`. |
| `pick_save` ajoute l'extension | **Partiel** | `guard.rs:249`, `lib.rs:353`. Fait, mais un fichier existant peut être écrasé sans confirmation : voir I1. |
| `remove_path` sur un lien symbolique | **Fait** | `chemin_sans_suivre` + `symlink_metadata` (`guard.rs:364-411`), testé. |
| `set_dirty` / `close-requested` / `confirm_close` | **Fait** | `lib.rs:864-898`, `platform.ts:183-191`, `editor.ts:495-531`. Le dialogue n'est pas empilé si un autre est ouvert. Voir I2 (rechargement) et M6. |
| Copie `octets.clone()` dans `write_file` | **Non fait** | `lib.rs:406`, devient pénalisante avec les projets : voir I5. |
| Doc obsolète `ARCHITECTURE.md` | **Fait** | §35. |
| `safeFileName` Windows, `__thumb.png`, `allSettled`, bornes échelle/décalage, bibliothèque corrompue, etc. | **Fait** | D'après `ARCHITECTURE.md` et lecture rapide de `platform.ts:170-182`, `projectFile.ts:215-216`. |
| CSV (guillemets, formules) | **Fait** | `cutlist.ts:121`. |
| GLB normales DX | **Fait** | `gltf.ts:61`. |
| PNG sans voile, gizmo ni grille | **Fait** | `editor.ts:670-681`, `viewer.ts:273`. |

## 2. Cohérence JS ↔ Rust

Rien à corriger.
- Les 13 commandes de `generate_handler!` correspondent aux appels de `platform.ts`.
- Arguments en camelCase : `allowWrite` → `allow_write`, `defaultName`, `destPath`. Corps binaire de `write_file` et en-tête `x-path` encodé avec `encodeURIComponent`.
- Retours :
  - `list_dir` renvoie `is_dir` en snake_case, comme l'interface `DirEntry` côté JS ;
  - `pick_save` renvoie `string | null` ;
  - `cancel_download` renvoie un `bool`, ignoré côté JS.
- Événements :
  - `download-progress` avec `{url, received, total}`, filtré sur l'URL exacte ;
  - `close-requested` (charge `()`) reçu par `listen` global : `Emitter::emit` émet vers toutes les cibles.
- Le message `Téléchargement annulé` est identique des deux côtés.
- La capability `core:window:allow-set-title` est bien ajoutée.

## 3. Bloquant

Aucun.

## 4. Important

**I1. Écrasement silencieux après l'ajout de l'extension** (`lib.rs:353`, `guard.rs:249`)
Sous GTK, l'utilisateur tape « Cuisine » alors que `Cuisine.meuble3d` existe. Le dialogue ne demande rien (le fichier « Cuisine » n'existe pas), Rust ajoute `.meuble3d`, puis `write_file` écrase l'ancien projet. Même chose pour `.csv`, `.png` et `.glb`.
→ Si le chemin complété diffère du chemin choisi **et** existe :
- soit renvoyer `{ path, overwrite: true }` et confirmer côté JS (`confirmDialog` « Remplacer « Cuisine.meuble3d » ? ») ;
- soit renvoyer une erreur explicite et rouvrir le dialogue.

**I2. Rechargement de la page = perte du projet sans confirmation** (`editor.ts:870`)
`else if (ctrl) return;` laisse passer Ctrl+R, Ctrl+Maj+R et F5. WebView2 garde ses raccourcis navigateur par défaut (à vérifier selon la version de wry/Tauri). Un rechargement ne déclenche pas `CloseRequested` et il n'y a pas de `beforeunload` : le projet non enregistré est perdu.
→ Dans le `keydown`, `preventDefault()` sur F5, Ctrl+R, Ctrl+Maj+R, Ctrl+P et Ctrl+F (application de bureau uniquement). En plus, dans le code Rust : désactiver les raccourcis navigateur de WebView2 si l'option est exposée (`browser_accelerator_keys(false)` côté wry).

**I3. Matériaux du fichier : tous importés, sans plafond** (`projectFile.ts:279-293`, `editor.ts:578-579`)
`parseProjectJson` garde **tous** les matériaux de `materials`, même ceux qu'aucune planche ne référence, et `planMaterialMerge` les importe tous. Un fichier tiers (32 Mio de JSON) peut créer des dizaines de milliers d'entrées et de dossiers dans la bibliothèque.
→ Après la normalisation des planches, ne garder que `referencedMaterialIds(boards)`. Plafonner aussi le nombre de matériaux (par exemple 500) avec une `ProjectFileError`.

**I4. Images aux dimensions énormes : saturation mémoire de la WebView** (`materials/library.ts:238`, `scene/materials.ts:42-46`)
Une carte PNG de 2 Mo peut annoncer 60 000 × 60 000 px.
- `makeThumbnail` (appelé à l'ouverture si le fichier n'a pas de vignette) décode l'image à pleine taille.
- `createImageBitmap(…, {resizeWidth})` décode aussi tout avant de réduire, dans la plupart des moteurs.
Résultat : 14 Gio demandés, et la WebView plante (Windows) ou est tuée (Linux).
→ Avec `imageSize()`, refuser à l'import **et** à l'ouverture toute image de plus de 16 384 px de côté ou de plus de 2,7×10⁸ px. Faire de même pour une image dont on ne sait pas lire les dimensions. Le matériau est alors ignoré, avec un avertissement.

**I5. Mémoire à l'enregistrement de gros projets** (`lib.rs:406`, `projectZip.ts:18-37`, `platform.ts:126`)
Pour 10 matériaux 4K (environ 600 Mo de cartes), on garde jusqu'à 4 copies en mémoire, soit 2 à 3 Gio : cartes lues, ZIP généré, tampon IPC, puis `octets.clone()`.
→ Supprimer le clone : écrire dans la commande async avec `tokio::task::block_in_place` et la tranche empruntée, ou `spawn_blocking` d'un `Arc` si l'API le permet. Libérer les cartes lues au fur et à mesure (pas de tableau intermédiaire).

**I6. Lecture du `.meuble3d` sans plafond** (`lib.rs:377`, `editor.ts:572-576`)
`read_file` charge le fichier entier, quelle que soit sa taille, puis JSZip le parcourt. Un fichier de plusieurs Gio (ou une erreur de sélection) fait planter l'application avant toute validation.
→ Ajouter un plafond dans `read_file`, par exemple `max: Option<u64>` ou un plafond fixe de 2 Gio vérifié avec `metadata().len()`, avec un message français. Côté JS, refuser avant `unpackProjectZip` au-delà de `ZIP_LIMITS.maxTotalBytes`.

**I7. Fusion par « jumeau ambientCG » : l'apparence du projet change** (`projectFile.ts:373-377`)
La règle 2 (même `assetId` et même nom) réutilise le matériau de la bibliothèque sans comparer `scaleMm`, `grainRotation`, `normalDX` ni la résolution des cartes. Un projet réglé à 600 mm s'ouvre à 1 000 mm chez le destinataire, en 1K au lieu de 4K.
→ Ne réutiliser le jumeau que si `materialSignature` sans l'id est égale. Sinon, importer la copie du projet : la copie du projet fait foi, comme le prévoit la règle 3.
Note : la règle 1 compare les **noms** de fichiers, pas leur contenu. C'est acceptable parce que les identifiants sont aléatoires ; à documenter.

**I8. Capture PNG : copie synchrone du canvas WebGL à valider sous WebKitGTK** (`viewer.ts:298-310`)
Sans `preserveDrawingBuffer`, la capture suppose que `toBlob` copie le tampon *avant* le `resize()` du bloc `finally`. C'est le cas dans Chromium/WebView2 et conforme à la spécification. WebKitGTK reste à vérifier : risque d'image noire ou à la taille de la vue.
→ Ajouter un test manuel sous Linux. Si besoin, rendre dans un `WebGLRenderTarget` puis `readPixels` vers un canvas 2D, ce qui évite aussi de redimensionner le canvas affiché. À 8192 px avec MSAA, il faut environ 1 Gio de mémoire GPU et une perte de contexte est probable sur un GPU intégré. Proposer 4096 px par défaut et prévenir au-delà.

## 5. Mineur

**M1. Identifiants de matériau** (`projectFile.ts:58`)
`SAFE_ID` accepte `CON`, `NUL`, `aux`… Le dossier `materials/CON` pose problème sous Windows.
→ Refuser `WINDOWS_RESERVED`, ou plus simple : toujours attribuer un nouvel identifiant aux matériaux importés.

**M2. Limite négative dans `unpackProjectZip`** (`projectZip.ts:140`)
`limits.maxTotalBytes - total` peut devenir négatif, ce qui donne le message « > -3 Mio ».
→ Si le reste est ≤ 0, lever directement « contenu décompressé trop volumineux ».

**M3. Droits du fichier** (`guard.rs:326`)
L'écriture atomique recrée le fichier avec les droits par défaut. Les droits d'origine (0600, groupe…) et les attributs Windows sont perdus.
→ Copier `metadata().permissions()` de l'ancien fichier sur le temporaire avant le `rename`. Un plantage laisse aussi un `.Nom.meuble3d.<pid>.<x>.part` visible dans le dossier de l'utilisateur ; à documenter.

**M4. Cartes perdues sans avertissement**
- `materialFiles` filtre par `isSafeFileName` (`projectFile.ts:113`). Une carte d'une ancienne bibliothèque au nom non conforme n'est pas enregistrée, mais reste dans `project.json`.
- À l'ouverture, `parseProjectJson` (`:287`) la retire sans avertissement.
→ Avertir dans les deux cas.

**M5. Dimensions et caméra extrêmes** (`projectFile.ts:185`, `:224`)
- `size` accepte 1e-300.
- Une caméra avec `position == target`, ou une distance de 1e7, donne une vue inutilisable.
→ `size` ≥ 0,1 mm ; ignorer la caméra si la distance est < 1 ou > 1e6.

**M6. Fermeture pendant un enregistrement** (`editor.ts:491`)
Si un enregistrement est en cours (`busy`) et que l'utilisateur choisit « Enregistrer » dans le dialogue de fermeture, `saveProject` renvoie `false` et la fermeture est annulée sans message.
→ Attendre la fin de l'opération en cours (promesse `busy`), ou afficher un message dans le statut.

**M7. Raccourcis**
- Ctrl+Maj+N et Ctrl+Maj+O déclenchent aussi Nouveau et Ouvrir (`editor.ts:857`) : exiger `!e.shiftKey` sauf pour `s`.
- Dans le navigateur, Ctrl+N ne peut pas être intercepté (déjà indiqué dans l'aide).
- Pas d'autre conflit : g, r et f sans Ctrl ; AZERTY correct grâce à `e.key`.

**M8. Ré-encodage des textures dans le GLB** (`gltf.ts:102`)
- La copie DX hérite de `userData.mimeType = image/jpeg` : la carte normale inversée est ré-encodée en JPEG (artefacts). Forcer `image/png` pour les normales.
- `GLTFExporter` ré-encode aussi toutes les textures par canvas (taille du fichier) ; à documenter.
- Unités (nœud racine à 0,001), nœuds nommés, chants en primitives séparées, fusion rugosité/métal par l'exportateur et AO sur le canal 0 : corrects.

**M9. Apostrophe visible dans le CSV** (`cutlist.ts:123`)
Excel affiche l'apostrophe ajoutée devant un nom comme « -Tablette ».
→ Acceptable pour la sécurité, mais limiter le préfixe à `=`, `+`, `@`, tabulation et retour chariot. Pour `-`, ne préfixer que si le caractère suivant n'est ni une lettre ni un espace.

**M10. `infoDialog` après un enregistrement réussi**
Les avertissements d'enregistrement (carte introuvable) arrivent après le marquage « enregistré ». C'est correct, mais l'utilisateur peut croire le fichier complet s'il ferme le dialogue sans lire. Ajouter le nombre de fichiers omis dans le statut.

**M11. Fuites mémoire**
- Aucune constatée : `DxConverter.dispose()` dans un `finally`, aucun render target ni URL blob créés à l'export.
- `saveFile` (navigateur) révoque l'URL après 10 s.
- Les canvas temporaires du GLB et de `loadTexture` sont libérés par le ramasse-miettes.

## 6. Vérifié sans remarque

**Ouverture d'un fichier piégé**
- Le nom d'origine des entrées ZIP (`unsafeOriginalName`) est classé ; chemins absolus, lettres de lecteur, `\` et `..` sont refusés.
- Les fichiers sont lus **depuis les noms du JSON** (`materials/<id>/<f>` validés).
- Plafonds : 10 000 entrées, 1 Gio en tout, 256 Mio par fichier, 32 Mio pour le JSON.
- Taille annoncée vérifiée, lecture en flux plafonnée, CRC vérifié.
- Version future refusée avec un message français ; nombres finis et bornés ; identifiants de planches dédoublonnés ; caractères de contrôle retirés des noms.
- Aucun `innerHTML` dans `src` : noms et avertissements insérés par `textContent`.

**Chemin après Ouvrir**
- Le chemin non canonique renvoyé par `pick_open` est recanonicalisé par `write_file`, puis comparé à la liste d'écriture.
- Si l'écriture échoue sur un fichier ouvert, on repasse par « Enregistrer sous » (`editor.ts:618-624`).
- L'empreinte est capturée avant les `await`, donc une modification pendant l'enregistrement reste signalée.

**CSV** : `;`, BOM UTF-8, CRLF, virgule décimale, guillemets doublés, regroupement et totaux.

**`exportSize`** : plafond à min(8192, GPU), rapport conservé, largeur personnalisée validée.

**`snapshot`** : visibilité, fond, couleur de fond, rapport de pixels et taille restaurés dans un `finally`, même en cas d'exception. La sélection est remise par `meshes.sync` dans un `finally` (`editor.ts:673-679`).

**`parseGlb`** : contrôles de longueur, d'alignement et des blocs.

**Dialogues** : `keydown` stoppé, Échap géré ; le raccourci est ignoré si un `dialog[open]` existe ou si le menu est ouvert.

## 7. README (absent) — contenu à prévoir pour l'utilisateur

1. **Présentation** : ce que fait Meuble3D, une capture, les fonctions (planches, gabarits, matériaux, liste de découpe CSV, PNG, GLB).
2. **Installation sous Windows**
   - Installeur `Meuble3D_<v>_x64-setup.exe` (NSIS, par utilisateur).
   - **WebView2** : présent sur Windows 10 (à jour) et 11 ; sinon, installé automatiquement par l'installeur (ou lien Evergreen Bootstrapper si l'ordinateur est hors ligne).
   - **SmartScreen** : exécutable non signé → « Informations complémentaires » → « Exécuter quand même ». Préciser pourquoi et donner l'empreinte SHA-256 publiée.
   - Désinstallation : Paramètres → Applications.
3. **Installation sous Linux**
   - AppImage : `chmod +x Meuble3D_*.AppImage && ./Meuble3D_*.AppImage`. Sans FUSE (Ubuntu 24.04 sans `libfuse2`) : `--appimage-extract-and-run` ou `sudo apt install libfuse2t64`.
   - `.deb` : `sudo apt install ./Meuble3D_*.deb` (dépend de `libwebkit2gtk-4.1`).
   - Problèmes d'affichage (NVIDIA, Wayland) : `WEBKIT_DISABLE_DMABUF_RENDERER=1`.
4. **Données utilisateur**
   - Emplacement : `%APPDATA%\fr.meuble3d.app\` (Windows) et `~/.local/share/fr.meuble3d.app/` (Linux).
   - Contenu : `library.json`, `materials/`, `tmp/`, copies `library.json.corrompu-…`.
   - Comment sauvegarder la bibliothèque ; la désinstallation ne supprime pas ce dossier.
5. **Fichiers `.meuble3d`** : archive ZIP contenant les textures utilisées. Partageable : ouvrir un projet ajoute ses matériaux à la bibliothèque. Taille indicative selon la résolution (1K, 2K, 4K).
6. **Matériaux ambientCG** : textures **CC0** (domaine public, sans attribution obligatoire) ; lien vers ambientcg.com ; connexion Internet nécessaire pour la recherche en ligne. Import manuel d'un ZIP ou d'images JPG/PNG.
7. **Raccourcis clavier** : reprendre `SHORTCUTS`, plus la souris (tourner, déplacer, zoomer).
8. **Exports**
   - CSV : séparateur `;`, ouvrable directement dans Excel FR ; LibreOffice : choisir UTF-8 et `;`.
   - PNG : 8192 px maximum, selon la carte graphique.
   - GLB : unités en mètres, compatible Blender, SketchUp (extension) et visionneuses.
9. **Limites connues** : pas d'enregistrement automatique ; « Enregistrer » redemande l'emplacement après redémarrage (pas de projets récents) ; textures réduites à 4096 px à l'affichage.
10. **Dépannage** : écran noir ou contexte WebGL perdu (mettre à jour le pilote, réduire la résolution des textures), proxy d'entreprise (magasin de certificats du système utilisé), emplacement des journaux.
11. **Compilation** : renvoi à `docs/BUILD.md`. **Licence** de l'application et licences tierces (three.js MIT, JSZip MIT/GPL, Tauri MIT/Apache).
