# Meuble3D — compilation et lancement

Application Tauri v2 : frontend Vite (`npm run build` → `dist/`) + coquille Rust (`src-tauri/`).
Identifiant `fr.meuble3d.app`, version lue dans `src-tauri/tauri.conf.json`.

## Développement

```bash
npm install
npm run tauri dev        # lance Vite (http://localhost:5173) puis la fenêtre Tauri
npm run dev              # frontend seul dans un navigateur (implémentation « navigateur » du pont)
```

## Linux (Ubuntu 22.04 / 24.04)

Prérequis :

```bash
sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev \
  libssl-dev libayatana-appindicator3-dev librsvg2-dev patchelf
curl --proto '=https' -sSf https://sh.rustup.rs | sh     # Rust stable
# Node 22 + npm
```

Build :

```bash
npm ci
APPIMAGE_EXTRACT_AND_RUN=1 npx tauri build --bundles appimage,deb
```

`APPIMAGE_EXTRACT_AND_RUN=1` n'est utile que sans FUSE (conteneurs, CI) : linuxdeploy est lui-même une AppImage.

Résultats :
- `src-tauri/target/release/bundle/appimage/Meuble3D_<version>_amd64.AppImage` (autonome, ~78 Mo)
- `src-tauri/target/release/bundle/deb/Meuble3D_<version>_amd64.deb` (~2,5 Mo, dépend de libwebkit2gtk-4.1)
- `src-tauri/target/release/meuble3d` (binaire brut, nécessite webkit2gtk-4.1 installé)

Lancement :

```bash
chmod +x Meuble3D_*_amd64.AppImage && ./Meuble3D_*_amd64.AppImage
# sans FUSE (ex. Ubuntu 24.04 sans libfuse2) :
./Meuble3D_*_amd64.AppImage --appimage-extract-and-run
# ou : sudo apt install ./Meuble3D_*_amd64.deb && meuble3d
```

## Windows

### Sur Windows (natif, recommandé pour la version finale)

Prérequis : Visual Studio Build Tools 2022 (« Développement Desktop en C++ »), Rust stable (rustup, cible MSVC), Node 22.

```powershell
npm ci
npx tauri build --bundles nsis
```

Résultats : `src-tauri\target\release\bundle\nsis\Meuble3D_<version>_x64-setup.exe` et `src-tauri\target\release\meuble3d.exe`.

### Depuis Linux (compilation croisée, cargo-xwin)

Prérequis supplémentaires :

```bash
sudo apt install nsis clang lld llvm
rustup target add x86_64-pc-windows-msvc
cargo install --locked cargo-xwin
```

Build :

```bash
export XWIN_CROSS_COMPILER=clang
export XWIN_MSVC_SYSROOT_DOWNLOAD_URL=https://github.com/trcrsired/windows-msvc-sysroot/releases/download/2026-01-16/windows-msvc-sysroot.tar.xz
npx tauri build --runner cargo-xwin --target x86_64-pc-windows-msvc
```

Résultats : `src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/Meuble3D_<version>_x64-setup.exe` (~2 Mo) et
`src-tauri/target/x86_64-pc-windows-msvc/release/meuble3d.exe` (~4,5 Mo, exe autonome).

Notes :
- Par défaut cargo-xwin télécharge le CRT MSVC et le SDK Windows depuis les serveurs Microsoft (`aka.ms`,
  `download.visualstudio.microsoft.com`). S'ils sont inaccessibles (proxy), `XWIN_CROSS_COMPILER=clang` utilise
  le sysroot libre `windows-msvc-sysroot` hébergé sur GitHub (~245 Mo, mis en cache dans `~/.cache/cargo-xwin`).
  Si les serveurs Microsoft sont joignables, on peut omettre ces deux variables (mode `clang-cl` par défaut).
- `aws-lc-sys` ne se compile pas dans ce mode : `http_get` utilise donc rustls avec le fournisseur crypto `ring`.
- L'installeur n'est pas signé (pas de certificat) : Windows SmartScreen affichera un avertissement
  (« Informations complémentaires » → « Exécuter quand même »).

### Lancement sur Windows

- Installeur : double-cliquer `Meuble3D_<version>_x64-setup.exe` (installation pour l'utilisateur courant, sans droits
  administrateur ; raccourci menu Démarrer). Si WebView2 est absent, l'installeur télécharge son bootstrapper
  (`webviewInstallMode: downloadBootstrapper`, nécessite Internet à ce moment-là).
- Exe autonome (`Meuble3D_<version>_x64_portable.exe`) : se lance directement, mais **requiert le runtime WebView2**,
  présent d'office sur Windows 11 et sur Windows 10 à jour. Sinon :
  https://developer.microsoft.com/microsoft-edge/webview2/
- Données de l'application : `%APPDATA%\fr.meuble3d.app` (Linux : `~/.local/share/fr.meuble3d.app`).

## Tout reconstruire depuis Linux

```bash
scripts/build-all.sh /mnt/project-files/meuble3d/binaires/
```

Le script lance `npm run build` une fois, puis les builds Linux (AppImage + deb) et Windows (NSIS + exe), et copie
les binaires dans le dossier donné. Variables : `SKIP_LINUX=1`, `SKIP_WINDOWS=1`, `SKIP_FRONTEND=1`.
Durée indicative (4 cœurs, caches chauds) : ~2 min par plateforme ; premier build à froid : ~4-5 min par plateforme
(+ téléchargement du sysroot Windows).

## Tests Rust

```bash
cargo test --manifest-path src-tauri/Cargo.toml     # src-tauri/src/guard.rs : chemins autorisés, hôtes
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
```

## CI

`.github/workflows/build.yml` : matrice `ubuntu-22.04` + `windows-latest`, Node 22, Rust stable, `npm ci`,
`npm test`, `cargo test --manifest-path src-tauri/Cargo.toml`, `npx tauri build`, artefacts `meuble3d-linux` et `meuble3d-windows` (aucune release publiée).
