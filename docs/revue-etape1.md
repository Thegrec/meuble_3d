# Revue de code — étape 1

Relecture en lecture seule de `src/`, `src-tauri/` (lib.rs, tauri.conf.json, capabilities), CI et `scripts/build-all.sh`, par rapport à `docs/ARCHITECTURE.md`.
`npx tsc --noEmit` passe sans erreur.

Bilan : le noyau pur (`model`, `snap`, `uv`, `templates`, `history`) est propre et conforme au cahier technique. La matrice de rotation correspond bien à `makeRotationFromEuler('XYZ')`. Les gabarits ne se chevauchent pas : caisson, étagère et tiroir ont été vérifiés à la main. Les UV sont en mm, avec une échelle constante et le fil porté par V. Les groupes suivent l'ordre +X,-X,+Y,-Y,+Z,-Z. **Rien de bloquant pour l'étape 1.** Les points « Important » marqués (É2) sont à traiter avant ou pendant l'étape 2.

---

## Important

### 1. Sécurité Tauri : pas de CSP et accès disque illimité depuis le JS
- `src-tauri/tauri.conf.json:27` met `"csp": null`. `src-tauri/src/lib.rs:63` (read_file), `:74` (write_file), `:110` (list_dir), `:132` (make_dir) et `:140` (remove_path) acceptent n'importe quel chemin absolu. Les commandes personnalisées sont autorisées par défaut pour la fenêtre.
- Risque : aujourd'hui, la page ne charge que du contenu local empaqueté et `h()` n'utilise que `textContent`/`append`. Le risque est donc faible. Mais à l'étape 2, des données distantes entreront dans la page : JSON ambientCG, noms de fichiers des ZIP importés, `project.json` d'un `.meuble3d` reçu. Une seule injection HTML suffirait alors pour qu'un script lise, écrase ou supprime n'importe quel fichier de l'utilisateur, `remove_dir_all` compris.
- Corrections proposées :
  1. Une CSP stricte, compatible avec three/JSZip (ni eval ni script inline) :
     `"csp": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self' ipc: http://ipc.localhost; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-src 'none'"`.
     Les vignettes ambientCG doivent alors passer par `http_get` puis un blob, pas par `<img src="https://…">`. Ajouter éventuellement `"freezePrototype": true`.
  2. `remove_path`, `make_dir` et `list_dir` : les restreindre au dossier de données. Dans une fonction `dans_app_data(app, p)`, appeler `canonicalize` sur le parent puis vérifier `starts_with(app_data_dir)`. Rien dans l'application n'a besoin de supprimer quoi que ce soit hors de `<AppData>`.
  3. `write_file` : le restreindre aussi à `<AppData>`. Ajouter une commande `save_file_dialog(data, defaultName, filters)` qui ouvre le dialogue côté Rust (`tauri_plugin_dialog::DialogExt`) et écrit le fichier. Le JS ne fournit alors plus jamais de chemin de destination (`src/platform.ts:116-122`).
  4. `read_file` : il reste nécessaire pour `pickFiles`/`pickDirectory` (`platform.ts:102,113`). Deux options : (a) mémoriser côté Rust les chemins renvoyés par le dialogue et n'autoriser que ceux-là plus `<AppData>` ; (b) faire lire les fichiers par une commande `pick_files` côté Rust. Au minimum, garder la CSP comme première barrière.
  5. `http_get` (`lib.rs:175`) : la restriction à https est déjà correcte. On peut ajouter une liste blanche facultative d'hôtes (`ambientcg.com`, `*.ambientcg.com` et le CDN de redirection), ce qui évite que le webview serve de proxy vers des hôtes internes.

### 2. (É2) `http_get` : délai global de 60 s et téléchargement d'1 Gio en mémoire
- `lib.rs:190` (`timeout_global(60 s)`) coupera les ZIP ambientCG 2K/4K sur une connexion moyenne : 60 Mo à 5 Mbit/s prennent environ 100 s. `lib.rs:46` et `:221` chargent jusqu'à 1 Gio dans un `Vec`, sérialisé ensuite vers le JS, puis copié en `Uint8Array`. Le pic mémoire est d'environ 2 à 3 fois la taille.
- Correction : remplacer le délai global par `timeout_connect` + `timeout_recv_body`/`timeout_per_call`, ou porter le global à environ 30 min. Ajouter une commande `download_to_file(url, path)` qui écrit en flux dans `<AppData>/tmp/…`, éventuellement avec un événement de progression, et que le JS lit ensuite avec `read_file` ou décompresse côté Rust. Garder `http_get` pour le JSON de l'API.

### 3. (É2) `BoardMeshes` n'est pas prêt pour des matériaux par planche
- `src/scene/boardMeshes.ts:42-46` crée 6 matériaux partagés et codés en dur. `:78` échange les matériaux pour signaler la sélection. Avec des textures PBR, cet échange ferait perdre la texture de la planche sélectionnée.
- `:59` et `:71` appellent `createBoardGeometry(b)` sans échelle matériau, et `geometryKey` (`:29`) ne contient que `b.texScaleMm`. Quand `texScaleMm` vaut `null`, un changement de `scaleMm` du matériau ne reconstruirait donc pas les UV.
- Aucune méthode `dispose()` pour les matériaux et les textures.
- Refactor proposé avant l'étape 2 :
  - Injecter un `MaterialResolver` : `get(materialId|null) → { material: THREE.Material; scaleMm: number }`, qui s'appuie sur un cache de textures avec compteur de références et `dispose()` à la suppression d'un matériau de la bibliothèque.
  - Choisir `mesh.material = [resolve(b.materialId), resolve(b.edgeMaterialId ?? b.materialId)]`, conformément à `MATERIAL_MAIN`/`MATERIAL_EDGE` de `uv.ts`.
  - Faire de `geometryKey` une clé sur l'échelle résolue : `b.texScaleMm ?? mat.scaleMm`.
  - Afficher la sélection sans toucher au matériau : `lineSel` existe déjà. Y ajouter un contour (OutlinePass, ou une copie de la géométrie en `BackSide` légèrement agrandie), ou un `emissive` piloté par `onBeforeCompile`/uniform, appliqué à un clone par planche sélectionnée seulement.
  - Textures : `colorSpace = SRGBColorSpace` pour la seule carte Color, `wrapS/T = RepeatWrapping`, `anisotropy = renderer.capabilities.getMaxAnisotropy()`, `normalScale.y = -1` si `normalDX`. **Ignorer `_Displacement`**, inutile sur un pavé de 24 sommets. `aoMap` fonctionne sur le canal UV 0 (`texture.channel = 0` par défaut depuis r151), donc pas besoin de `uv1`.

### 4. (É2) Modèle et éditeur limités aux champs de l'étape 1
- `src/core/model.ts:28-32` : `MaterialRef` avec signature d'index `[key: string]: unknown`. Le remplacer par le type `LibraryMaterial` du cahier (`maps`, `normalDX`, `scaleMm`, `source`, `assetId?`), défini dans le noyau pur, et ne garder aucune donnée binaire dans `Project` : l'historique sérialise tout le projet à chaque commit (`history.ts:15`).
- `src/ui/editor.ts:192` (`updateBoard`) et `properties.ts:11` n'acceptent que `name|size|position|rotation`. Il faut un `updateBoards(ids: string[], patch: Partial<Omit<Board,'id'>>)` qui produise **une seule** entrée d'historique, pour « appliquer à la sélection/à tout ».
- Le panneau de propriétés est à étendre (fil, échelle, décalage, chant). Prévoir une sous-section par planche plutôt que de grossir `build()`.

### 5. Annuler, supprimer ou Échap pendant un glisser du gizmo désynchronisent l'état
- `src/ui/editor.ts:299-314` traite les raccourcis même pendant un glisser. `undo()` (`:202`) remplace `this.project`, mais `Gizmo.starts` (`gizmo.ts:101`, `begin()`) garde des références vers les anciens objets `Board`. Le reste du glisser modifie alors des planches détachées. Le gizmo bouge seul et le déplacement est perdu au relâchement. Même problème avec Suppr (`deleteSelection`). De plus, `gizmo.attach()` ignore la nouvelle sélection tant que `dragging` vaut vrai (`gizmo.ts:86`).
- Correction : au début du gestionnaire `keydown`, ajouter `if (this.gizmo.dragging) return;` ; idem dans `select()`/`refresh()` pendant le glisser.

### 6. (É2) Unité du décalage de texture et sens du fil des textures
- `src/core/uv.ts:89` : `texOffset` s'ajoute en **répétitions**, pas en mm, ce qui est conforme à la formule du cahier. Mais dès que l'utilisateur change l'échelle, le motif se décale. Il sera aussi plus naturel de saisir le décalage en mm dans l'interface.
- Proposition : décider maintenant de stocker `texOffset` en mm : `(p + half + offsetMm) / scale`. Mettre à jour le cahier et `uv.test.ts` avant que des projets soient enregistrés (étape 3).
- La convention « fil sur V » suppose que le fil de la texture est vertical. Ce n'est pas le cas de toutes les textures ambientCG Wood. Prévoir dans `LibraryMaterial` un `grainRotation: 0|90`, appliqué par une permutation u/v dans `buildBoxGeometryData` ou par `texture.rotation`.

---

## Mineur

7. `src/ui/properties.ts:110` : `commitVec` relit les deux autres axes depuis les champs affichés, arrondis à 2 décimales (`:90-92`). Modifier un seul axe arrondit donc silencieusement les autres, alors que le gizmo stocke 3 décimales. Partir de la planche réelle : `const cur = [...board[field]]`.
8. `src/scene/gizmo.ts:388-391` : la décomposition Euler peut donner des triplets équivalents mais déroutants dans le panneau, par exemple `[180, 0, 180]` au lieu de `[0, 180, 0]`. On peut normaliser en préférant |x|,|z| ≤ 90 quand c'est possible, ou l'accepter et le documenter.
9. `src/ui/dom.ts:33` : `isTyping` considère une case à cocher comme un champ de saisie. Après avoir cliqué « Grille » ou « Bord à bord », Ctrl+Z et Suppr sont ignorés jusqu'au clic suivant. Limiter le test aux `input` de type texte, nombre, etc.
10. `src/ui/templateDialog.ts:106-117` : quand « Panneau de fond » est décoché, le champ désactivé `epaisseurFond` est quand même validé ; une valeur vide bloque l'insertion. Ignorer les champs `disabled`.
11. `src/ui/templateDialog.ts:29,41,54` : les casts `as never` masquent tout contrôle de type. Typer `DEFS` en générique (`TemplateDef<P>` avec `build(p: P)`), ou parser vers `CaissonParams`, etc.
12. `src/scene/viewer.ts:196` : `fitShadow` n'est appelé que par `frame()`. Une planche déplacée loin de la zone cadrée n'a plus d'ombre. Recalculer après `commit()`/`refresh()` à partir de `contentBox()`.
13. `src/scene/viewer.ts:35` : `preserveDrawingBuffer: true` coûte en performance sur certains GPU. Pour l'export PNG (étape 3), il suffit d'appeler `renderer.render()` puis `canvas.toBlob()` dans la même tâche.
14. `src/scene/viewer.ts:78` : la grille est à `y = 0.5`. Elle traverse donc le dessous des planches posées au sol, sur 0,5 mm visible en vue rasante. On peut la mettre à `y = 0` avec `polygonOffset` sur le sol, ou `depthWrite = false`.
15. `src/core/templates.ts:65-67` : la plage 3 à 8 mm imposée au fond du caisson est arbitraire. Un fond de 10 ou 12 mm est courant ; un avertissement suffirait.
16. `src-tauri/src/lib.rs:63,110` : opérations `std::fs` bloquantes dans des commandes `async`, qui occupent un worker tokio sur de gros fichiers. Utiliser `spawn_blocking`, comme déjà fait pour `http_get`, ou `tokio::fs`.
17. `docs/ARCHITECTURE.md:44` annonce des commandes « testées dans lib.rs », mais lib.rs ne contient aucun `#[cfg(test)]` et la CI (`.github/workflows/build.yml:150`) ne lance que `npm test`. Ajouter quelques tests Rust (write/read aller-retour avec chemin accentué, remove_path absent, refus de http://) et une étape `cargo test --manifest-path src-tauri/Cargo.toml`.
18. `src/core/model.ts:79` (`cloneProject`) et `src/core/history.ts:49` (`current`) sont inutilisés pour l'instant ; ils pourront servir à l'étape 3, sinon les retirer.

## Points vérifiés sans remarque
- `snap.ts` : magnétisme par axe, bord à bord prioritaire, voisinage avec marge, grille sur le coin minimum ; AABB des planches pivotées correct.
- `uv.ts` : enroulement CCW corrigé selon la normale, groupes 0 = faces principales et 1 = chants, bois de bout avec V = épaisseur, continuité du fil entre face et chant.
- `templates.ts` : aucun chevauchement, épaisseur bien détectée sur l'axe attendu pour chaque pièce.
- `history.ts` : instantanés JSON, commits identiques ignorés, limite de 200.
- `boardMeshes.ts` : les géométries et `EdgesGeometry` sont libérées à la reconstruction et à la suppression.
- `templateDialog` : le dialogue est retiré du DOM à la fermeture, sans écouteur orphelin.
- CI et `build-all.sh` : cohérents (artefacts, `beforeBuildCommand` désactivé une fois dist/ construit). `dragDropEnabled: false` est présent.
