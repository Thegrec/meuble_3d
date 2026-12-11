#!/usr/bin/env bash
# Meuble3D — builds Linux (AppImage + .deb) et Windows (installeur NSIS + .exe) depuis Linux.
#
# Usage : scripts/build-all.sh [dossier_de_sortie]
#   dossier_de_sortie (optionnel) : les binaires y sont copiés (ex. /mnt/project-files/meuble3d/binaires/)
#
# Variables utiles :
#   SKIP_LINUX=1 / SKIP_WINDOWS=1   : sauter une plateforme
#   SKIP_FRONTEND=1                 : ne pas relancer `npm run build` (dist/ déjà prêt)
#
# Prérequis (Ubuntu 24.04) : voir docs/BUILD.md (webkit2gtk-4.1, nsis, clang, lld, llvm,
# cible rustup x86_64-pc-windows-msvc, cargo-xwin).
set -euo pipefail

cd "$(dirname "$0")/.."
RACINE="$(pwd)"
SORTIE="${1:-}"
VERSION="$(node -p "require('./src-tauri/tauri.conf.json').version")"
debut=$(date +%s)

# Le frontend est construit une seule fois ici, puis on désactive beforeBuildCommand.
if [[ "${SKIP_FRONTEND:-0}" != "1" ]]; then
  echo "==> Frontend : npm run build"
  npm run build
fi
[[ -f dist/index.html ]] || { echo "ERREUR : dist/index.html absent (npm run build a-t-il échoué ?)" >&2; exit 1; }
SANS_FRONT='{"build":{"beforeBuildCommand":""}}'

if [[ "${SKIP_LINUX:-0}" != "1" ]]; then
  echo "==> Linux : AppImage + deb"
  # linuxdeploy est lui-même une AppImage : sans FUSE (conteneurs), on l'extrait à la volée.
  APPIMAGE_EXTRACT_AND_RUN=1 npx tauri build --bundles appimage,deb --config "$SANS_FRONT"
fi

if [[ "${SKIP_WINDOWS:-0}" != "1" ]]; then
  echo "==> Windows : x86_64-pc-windows-msvc via cargo-xwin (NSIS + exe)"
  # Les hôtes Microsoft (aka.ms, download.visualstudio.microsoft.com) utilisés par défaut
  # par xwin peuvent être inaccessibles : on utilise le compilateur « clang » de cargo-xwin
  # avec le sysroot MSVC libre windows-msvc-sysroot (téléchargé depuis GitHub, ~245 Mo,
  # mis en cache dans ~/.cache/cargo-xwin). Mettre XWIN_CROSS_COMPILER=clang-cl pour revenir
  # au mode xwin classique (CRT + SDK Microsoft officiels) si ces hôtes sont joignables.
  export XWIN_CROSS_COMPILER="${XWIN_CROSS_COMPILER:-clang}"
  export XWIN_MSVC_SYSROOT_DOWNLOAD_URL="${XWIN_MSVC_SYSROOT_DOWNLOAD_URL:-https://github.com/trcrsired/windows-msvc-sysroot/releases/download/2026-01-16/windows-msvc-sysroot.tar.xz}"
  npx tauri build --runner cargo-xwin --target x86_64-pc-windows-msvc --config "$SANS_FRONT"
fi

LIN=src-tauri/target/release
WIN=src-tauri/target/x86_64-pc-windows-msvc/release
FICHIERS=()
[[ "${SKIP_LINUX:-0}" != "1" ]] && FICHIERS+=(
  "$LIN/bundle/appimage/Meuble3D_${VERSION}_amd64.AppImage"
  "$LIN/bundle/deb/Meuble3D_${VERSION}_amd64.deb")
[[ "${SKIP_WINDOWS:-0}" != "1" ]] && FICHIERS+=(
  "$WIN/bundle/nsis/Meuble3D_${VERSION}_x64-setup.exe"
  "$WIN/meuble3d.exe")

echo
echo "==> Binaires produits :"
for f in "${FICHIERS[@]}"; do ls -lh "$RACINE/$f"; done

if [[ -n "$SORTIE" ]]; then
  mkdir -p "$SORTIE/"
  for f in "${FICHIERS[@]}"; do
    nom="$(basename "$f")"
    # L'exe autonome est renommé pour être explicite.
    [[ "$nom" == "meuble3d.exe" ]] && nom="Meuble3D_${VERSION}_x64_portable.exe"
    cp -f "$RACINE/$f" "$SORTIE/$nom"
  done
  echo "==> Copiés dans $SORTIE/"
fi
echo "==> Terminé en $(( $(date +%s) - debut )) s"
