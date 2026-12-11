# Revue de code — étape 2 (matériaux ambientCG) et CONTRAT v2 Rust

Relu sur la copie figée `/tmp/m3d-e2`, sans rien modifier. Les numéros de ligne renvoient à cette copie.
Verdict : **rien de bloquant côté sécurité.** Les gardes de chemins Rust sont solides. Les risques réels
sont ailleurs : perte de données (bibliothèque), mémoire (gros ZIP) et concurrence (téléchargements, enregistrements).

## Bloquant

Aucun.

## Important

### 1. `library.json` peut être perdu ou revenir en arrière (enregistrements concurrents, écriture non atomique, lecture qui ne signale rien)
- `src/materials/library.ts:236-238` : `save()` n'est pas sérialisé. Il est appelé par `createFromFiles` (l.219), `update` (l.88) et `remove` (l.99).
  Les écritures passent par `spawn_blocking` et peuvent se terminer dans le désordre. Exemple : un import local pendant
  qu'un téléchargement en ligne se termine. L'écriture `[A]` arrive après `[A,B]`, B disparaît au redémarrage et son dossier reste orphelin.
- `src-tauri/src/lib.rs:331` : `fs::write` tronque puis écrit. Un plantage pendant l'écriture laisse un JSON tronqué.
- `src/core/library.ts:307-314` : un JSON illisible donne `[]` sans le signaler. L'import suivant réécrit alors une bibliothèque
  ne contenant que le nouveau matériau, et **toute la bibliothèque est perdue**.
- `library.ts:221` : en cas d'échec, `this.materials.pop()` retire le *dernier* élément, qui peut être celui d'un import concurrent.

**Correction :**
- (a) Mettre les enregistrements en file : `this.saving = this.saving.then(() => write(serialize(this.materials)))`.
- (b) Rendre `write_file` atomique côté Rust : fichier temporaire dans le même dossier ouvert en `create_new`, `sync_all`, puis `rename`. Cela vaut aussi pour les chemins `pick_save`, donc pour les projets de l'étape 3.
- (c) Si le JSON est illisible, renommer le fichier en `library.json.corrompu-<date>`, afficher un avertissement et ne pas l'écraser.
- (d) Remplacer le retour en arrière par `splice(indexOf(m), 1)`.

### 2. Gros ZIP et bombes de décompression : saturation de la mémoire
- `library.ts:165` : le ZIP téléchargé (jusqu'à 2 Gio autorisés par Rust) est relu **en entier** dans le JS, puis `JSZip.loadAsync` le garde en mémoire.
  Or `onlineDialog.ts:105` propose toutes les résolutions, y compris 8K-PNG (1 à 2 Go). Résultat probable : plantage du webview, et perte du
  projet en cours (pas encore de sauvegarde avant l'étape 3).
- `library.ts:143` puis `188-189` : `entry.async('uint8array')` décompresse **avant** de vérifier `MAX_MAP_BYTES`. Une entrée qui gonfle à plusieurs Go suffit.
- `platform.ts:118` et `125-129` : `pickFiles` et `pickDirectory` lisent *tous* les fichiers choisis, y compris ceux du dossier qui ne sont pas des images (.exr, .blend, etc.).
  `read_file` (lib.rs:281) n'a pas de taille maximale.
- Textures 8K : environ 5 cartes × 8192² × 4 octets plus les mipmaps, soit près de 2 Go de mémoire GPU. Rien ne gère la perte de contexte WebGL (`webglcontextlost`).

**Correction :**
- Masquer ou désactiver les téléchargements de plus de 4K ou de plus de ~400 Mo (`dl.size`). Vérifier aussi le nombre d'octets renvoyé par `downloadToFile` avant `readFile`.
- Avant `entry.async`, vérifier `entry._data.uncompressedSize` (JSZip 3.10). Plafonner aussi la taille totale décompressée.
- Dans `pickDirectory`, filtrer sur les extensions zip/jpg/jpeg/png *avant* de lire.
- Ajouter un plafond à `read_file` (par ex. 1 Gio).
- Réduire les textures au-delà de `min(4096, maxTextureSize)` (avec `createImageBitmap(blob, { resizeWidth })`).

### 3. Deux téléchargements du même fichier se corrompent l'un l'autre
- `lib.rs:562` : le fichier temporaire s'appelle `.<nom>.<pid>.part`, identique pour deux téléchargements du même fichier. `File::create` (l.578) le tronque, les deux flux écrivent dedans, puis l'un des `rename` échoue.
- `library.ts:162` : la destination est la même, et le `finally removePath(dest)` (l.168) supprime le fichier de l'autre téléchargement.
- Comment y arriver : `onlineDialog.ts:172`. Une recherche ou un changement de page pendant un téléchargement recrée la carte avec un bouton actif. De plus, « Déjà dans la bibliothèque » (l.109-110) n'empêche rien.
- `platform.ts:106` : la progression est filtrée par URL, donc deux téléchargements de la même URL mélangent leurs barres.

**Correction :**
- Rust : nom temporaire unique (compteur `AtomicU64`), ouvert en `OpenOptions::new().write(true).create_new(true)`. Cela supprime aussi le TOCTOU d'un lien symbolique préexistant.
- JS : destination `tmp/<newId>-<nom>` ; `Set` des `assetId` en cours dans `MaterialLibrary` ; bouton désactivé (ou message clair) si l'asset est déjà en cours ou déjà présent.

### 4. Supprimer un matériau puis annuler laisse des références vers un matériau effacé
- `editor.ts:339-353` : les planches sont remises à `null` et l'état est validé dans l'historique. **Ctrl+Z** rétablit les `materialId` du matériau supprimé, mais ses fichiers sont effacés.
  On voit alors le bois clair et « Matériau introuvable ». À l'étape 3, ces identifiants seront enregistrés dans `project.json` sans matériau correspondant.
- L'entrée d'historique est validée même si `library.remove` échoue.
- `editor.ts:468-473` : le dépôt d'une vignette accepte n'importe quel identifiant venu du `dataTransfer`, sans vérifier `library.get(id)`.

**Correction (au choix) :**
- (a) Suppression douce : déplacer le dossier vers `<AppData>/trash/<id>` et garder l'entrée marquée `deleted` jusqu'au prochain démarrage, pour que l'annulation puisse le restaurer.
- (b) Au minimum, une fonction pure `sanitizeMaterialRefs(project, ids connus)` appelée après annuler/rétablir et à l'ouverture d'un projet, avec un message. Vérifier aussi l'identifiant au dépôt.

### 5. Fichiers temporaires et dossiers orphelins jamais nettoyés ; pas d'annulation
- Si l'application est tuée ou plante, `.part` et `tmp/*.zip` restent dans `<AppData>/tmp`. Les dossiers `materials/<id>` restent aussi quand le `removePath` qui ne bloque pas échoue (`library.ts:100-104`, `227`) ou dans le cas du n° 1.
- Il n'existe aucune commande d'annulation de téléchargement. La fermeture du dialogue est refusée pendant un téléchargement (`onlineDialog.ts:57`), donc l'utilisateur reste bloqué jusqu'à 2 Gio.

**Correction :**
- Dans `load()`, **seulement si `library.json` a été lu correctement**, vider `tmp/` et supprimer les dossiers `materials/*` absents de la bibliothèque.
- Annulation : commande Rust `cancel_download` qui lève un `AtomicBool` lu dans la boucle `copier_limite` (lib.rs:482), plus un bouton « Annuler ».

## Mineur

1. **Redirections libres** (`lib.rs:420-422`) : `https_only` est bien vérifié à chaque saut (vérifié dans le code d'ureq 3.6 : `run.rs:155`), mais l'hôte de destination ne l'est pas.
   Une redirection ouverte sur un hôte de la liste blanche permettrait de lire `https://192.168.x.x/...` ou `https://127.0.0.1:port` et de renvoyer la réponse au JS.
   C'est conforme au contrat, mais il faudrait au moins refuser les adresses IP littérales et `localhost` après une redirection (`max_redirects(0)` et boucle manuelle qui appelle `verifier_url` sur `Location`).
   `*.struffelproductions.com` est aussi plus large que nécessaire.
2. **`pick_open`** (`lib.rs:229`) : un échec de `canonicalize` est ignoré. Le chemin est renvoyé au JS mais ne peut pas être lu, avec un message trompeur (« Accès en lecture refusé »). Cas typiques : certains lecteurs réseau ou virtuels sous Windows. Renvoyer une erreur explicite.
3. **`remove_path` sur un lien symbolique** (`lib.rs:389-401`) : on agit sur le chemin canonique, donc on supprime la **cible** (dans le dossier de données) au lieu du lien. Pour supprimer le lien lui-même, utiliser `symlink_metadata` sur le chemin non résolu, avec un parent canonique vérifié.
4. **Windows, noms de fichiers** (`ambientcg.ts:110-113`) : `safeFileName` ne traite ni les noms réservés (`CON.jpg`, `AUX.png`, `NUL`, `COM1`…) ni les points ou espaces finaux. Sous le préfixe `\\?\` produit par la canonicalisation, ces fichiers sont créés tels quels et l'Explorateur ne peut plus les supprimer. Préfixer avec `_` et retirer les `.`/espaces finaux.
5. **`thumb.png` écrase la carte couleur** (`library.ts:198-213`) : `importImage('thumb.png')`, ou un jeu de cartes dont la couleur s'appelle ainsi, est remplacé par la vignette de 128 px. Correction : `used.add('thumb.png')` avant la boucle.
6. **Échelle et décalage par planche non bornés** (`materialSection.ts:282-303`) : une échelle de 0,0001 mm donne des UV énormes et du moiré ; un décalage de 1e12 provoque une perte de précision. Appliquer `clampScale` et borner le décalage à ±1e6.
7. **`pickDirectory`** (`platform.ts:126`) : un seul fichier illisible, par exemple un lien qui sort du dossier (refusé par la garde), fait échouer tout l'import (`Promise.all`). Utiliser `allSettled` et ignorer les fichiers concernés.
8. **`importPicked`** (`library.ts:116-129`) : si le 2ᵉ matériau échoue, le 1ᵉʳ est importé mais l'utilisateur ne voit que « Import impossible ». Il faut aussi désactiver les boutons d'import pendant `setBusy` (`editor.ts:307`), ce qui réduit le n° 1.
9. **Copie inutile** dans `write_file` (`lib.rs:308`) : `octets.clone()` double la mémoire pour de gros fichiers (projets de l'étape 3). Peu grave.
10. **Documentation obsolète** : `ARCHITECTURE.md:33-58` (ancienne section « Pont plateforme ») parle encore de `dialog:default`, des dialogues JS, d'une taille de 1 Gio et d'un délai global de 60 s. La marquer « obsolète, voir CONTRAT v2 » pour éviter qu'un agent ne la suive.
11. Les changements de matériau en bibliothèque (échelle, fil d'image) ne sont pas dans l'historique annuler/rétablir. C'est acceptable, mais à documenter.

## Préparation de l'étape 3 (`.meuble3d`, CSV, PNG, GLB)

- **Validation et migration** : rien n'existe encore pour relire `project.json`. Il faut une fonction pure et testée `parseProject(unknown) → Project`, qui :
  - vérifie `version` (nombre ; refuser une version supérieure avec un message français) et appelle `migrate(v)` ;
  - valide `normalizeBoard` : nombres finis, `size > 0`, `grain` 0|90, `texOffset` de longueur 2, identifiants uniques ;
  - normalise `materials` avec `normalizeMaterial`.
  Le type `version: 1` littéral de `model.ts:364` gênera la migration : lire en `unknown`.
- **Noms de fichiers venant d'un projet tiers** : `SAFE_FILE` (`core/library.ts:266`) accepte `:`, `*`, `?` et les noms réservés. Pour un `.meuble3d` reçu, exiger `safeFileName(f) === f` et refuser `thumb.png` comme nom de carte.
  Lire les fichiers du ZIP **à partir des noms de `project.json`** (`materials/<id>/<f>`), jamais en parcourant les chemins du ZIP. Garder les plafonds du n° 2.
- **Fusion avec la bibliothèque** : même identifiant mais contenu différent (projet venant d'une autre machine) → réattribuer l'identifiant et mettre à jour les planches. Même identifiant avec `scaleMm`/`grainRotation` différents → décider qui fait foi (proposition : la copie du projet pour ce projet).
- **Matériaux orphelins à l'enregistrement** : les références sans matériau (n° 4) doivent être retirées ou signalées. Ne copier que les matériaux réellement utilisés (`materialId` ∪ `edgeMaterialId`).
- **`pick_save`** (`lib.rs:254-263`) : sous Linux (GTK), l'extension n'est pas ajoutée si l'utilisateur ne la tape pas. Le JS **ne doit pas** ajouter `.meuble3d` après coup, sinon le chemin ne correspond plus exactement à la liste d'écriture et l'écriture est refusée. Ajouter l'extension du premier filtre côté Rust avant l'insertion dans la liste.
  La liste est perdue au redémarrage : « Enregistrer » après réouverture devra repasser par `pick_save`, et les « projets récents » ne sont pas possibles en l'état.
- **Écriture atomique** du `.meuble3d` (n° 1 b), sinon un plantage pendant l'enregistrement détruit le projet existant de l'utilisateur.
- **CSV** : mettre entre guillemets les champs contenant `;`, `"` ou un saut de ligne, et préfixer d'une apostrophe les noms commençant par `=`, `+`, `-` ou `@` (injection de formules dans Excel).
- **GLB** : glTF n'a pas de `normalScale.y`. `GLTFExporter` exporte une échelle scalaire, donc les normales DirectX (`normalDX`) seront inversées en Y dans le GLB. Il faut inverser le canal vert sur un canvas à l'export, ou convertir dès l'import.
  Vérifier aussi que les cartes de rugosité et de métal séparées sont bien fusionnées en `metallicRoughnessTexture`.
- **PNG** : `viewer.snapshot()` (`viewer.ts:222`) capture aussi le voile de sélection, les arêtes orange, le gizmo et la grille. Les masquer le temps du rendu.

## Points vérifiés sans remarque

- **`guard.rs`** :
  - Les opérations utilisent le chemin canonique renvoyé, et non la chaîne du JS. La fenêtre TOCTOU se limite donc à une substitution de lien par un processus local.
  - `..` dans la partie inexistante est refusé.
  - Sous Windows, `..` est normalisé lexicalement par Win32, ce qui est cohérent avec ce qu'ouvre Windows.
  - Les préfixes `\\?\`, `\\?\UNC\`, `\\.\pipe` et les lecteurs réseau aboutissent à un chemin canonique hors de la racine ou à une erreur.
  - Casse : les deux côtés sont canonicalisés.
  - ADS : `fichier.zip:flux` est un composant distinct, donc refusé pour un fichier choisi et inoffensif dans le dossier de données.
  - Un `Mutex` empoisonné donne une liste vide, donc un refus.
- **URL** : https, port 443, pas d'identifiants, pas d'adresse IP, liste blanche par suffixe avec point. `gzip` : `content_length()` vaut `None` quand ureq décompresse, donc le contrôle « incomplet » ne déclenche pas à tort, et la limite porte sur les octets décompressés.
- **Compilation Windows** : seul le test `liens_symboliques` utilise `std::os::unix`, sous `#[cfg(unix)]`. `is_not_a_directory` a un repli hors Unix. Pas d'autre code propre à Unix.
- **CSP** effective conforme au contrat, sans script inline dans `dist/index.html`. Capabilities réduites à `core:default`.
- **Aucun `innerHTML`** dans `src` : `h()` passe par `textContent`/`append`. Le JSON de l'API n'est inséré que comme texte, attribut ou valeur.
- **Zip-slip** neutralisé : seul `safeFileName(baseName(nom))` est écrit, dans `materials/<newId>/`.
- **Détection des cartes** : GL préférée à DX, `normalScale.y = -1` pour DX, sRGB **uniquement** pour Color, `NoColorSpace` pour les autres.
  `aoMap` sur le canal 0 (three 0.187 : correct sans `uv1`), `RepeatWrapping`, anisotropie maximale. La TBN calculée par dérivées gère les UV permutés ou en miroir.
- **Comptage de références** :
  - Les `textureKeys` sont ajoutées *de façon synchrone* avant le premier `await`, donc `release` pendant un chargement libère bien.
  - `isAlive` empêche d'attacher des textures à un matériau libéré.
  - `RefCache` libère les textures après leur résolution.
- **URL blob** révoquées : `loadTexture`, vignettes à la suppression, dialogue en ligne à la fermeture, `decode()`.
- **UV** reconstruits quand l'échelle, le fil, le fil d'image ou le décalage changent (`geometryKey` inclut les échelles effectives des faces et des chants).
- **Messages d'erreur** en français partout, côté Rust comme côté JS.
