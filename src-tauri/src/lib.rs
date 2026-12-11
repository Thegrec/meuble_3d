//! Coquille Rust de Meuble3D (Tauri v2) — CONTRAT v2 du pont plateforme.
//!
//! Le JS ne peut plus accéder à des chemins arbitraires (voir docs/ARCHITECTURE.md,
//! « CONTRAT v2 du pont plateforme ») :
//! - lecture : dossier de données de l'app, ou fichiers/dossiers choisis par `pick_open` ;
//! - écriture : dossier de données, ou chemin exact choisi par `pick_save` ;
//! - création/suppression de dossiers, téléchargements : dossier de données uniquement ;
//! - réseau : https, hôte initial dans la liste blanche ambientCG (`guard::HOTES_AUTORISES`).
//!
//! Tauri v2 convertit les noms d'arguments Rust snake_case en camelCase côté JS
//! (`dest_path` → `destPath`, `default_name` → `defaultName`).
//!
//! | Commande           | Arguments JS                                     | Retour JS                             |
//! |--------------------|--------------------------------------------------|---------------------------------------|
//! | `pick_open`        | `{ kind: 'files'\|'folder', multiple, filters }` | `string[]` (vide si annulé)           |
//! | `pick_save`        | `{ defaultName, filters }`                       | `string \| null` (null si annulé)     |
//! | `read_file`        | `{ path, maxBytes? }`                            | `ArrayBuffer` (≤ maxBytes, 2 Gio max) |
//! | `write_file`       | corps `Uint8Array`, en-tête `x-path`             | `null`                                |
//! | `list_dir`         | `{ path }`                                       | `{ name: string, is_dir: boolean }[]` |
//! | `make_dir`         | `{ path }`                                       | `null` (récursif)                     |
//! | `remove_path`      | `{ path }`                                       | `null` (absent = pas d'erreur)        |
//! | `app_data_dir`     | —                                                | `string` (créé si absent)             |
//! | `http_get`         | `{ url }`                                        | `ArrayBuffer` (≤ 20 Mo)               |
//! | `download_to_file` | `{ url, destPath }`                              | `number` (octets écrits, ≤ 2 Gio)     |
//! | `cancel_download`  | `{ url }`                                        | `boolean` (true si trouvé)            |
//! | `set_dirty`        | `{ dirty: boolean }`                             | `null`                                |
//! | `confirm_close`    | —                                                | `null` (détruit la fenêtre)           |
//!
//! `pick_open` accepte aussi `allowWrite: boolean` (défaut `false`, ignoré pour `folder`) :
//! les fichiers choisis deviennent aussi inscriptibles par `write_file` (Ouvrir un
//! `.meuble3d` puis Enregistrer dessus). `pick_save` ajoute la première extension du
//! premier filtre si le chemin choisi n'a aucune des extensions de ce filtre, et
//! renvoie ce chemin final (seul ce chemin est autorisé en écriture) ; si ce chemin
//! complété existe déjà, il demande « Remplacer » / « Annuler » (natif), `null` si annulé.
//!
//! Fermeture : si `set_dirty({ dirty: true })` a été appelé, cliquer sur la croix ne
//! ferme pas la fenêtre ; l'événement `close-requested` (charge utile `null`) est émis.
//! Le JS demande confirmation puis appelle `confirm_close` (ferme sans redemander).
//!
//! `filters` : `{ name: string, extensions: string[] }[]` (extensions sans point, ex. `['zip']`),
//! facultatif (`[]` ou absent). `multiple` est facultatif (défaut `false`).
//!
//! Événement `download-progress` : `{ url: string, received: number, total: number | null }`,
//! émis au plus ~10 fois/s pendant `download_to_file` (une fois à 0 au début, une fois à la fin).
//! `url` est la chaîne exacte passée par le JS.
//!
//! Toutes les erreurs sont des `String` en français (la promesse d'`invoke` est rejetée).
//!
//! Exemples d'appel JS exacts (`import { invoke } from '@tauri-apps/api/core'`,
//! `import { listen } from '@tauri-apps/api/event'`) :
//!
//! ```js
//! const fichiers = await invoke('pick_open', {
//!   kind: 'files', multiple: true,
//!   filters: [{ name: 'Textures', extensions: ['zip', 'jpg', 'png'] }],
//! });                                                     // [] si annulé
//! const [dossier] = await invoke('pick_open', { kind: 'folder', multiple: false, filters: [] });
//! const cible = await invoke('pick_save', {
//!   defaultName: 'projet.meuble3d',
//!   filters: [{ name: 'Projet Meuble3D', extensions: ['meuble3d'] }],
//! });                                                     // null si annulé
//!
//! const buf = new Uint8Array(await invoke('read_file', { path }));       // 2 Gio max
//! const zip = new Uint8Array(await invoke('read_file', { path, maxBytes: 1024 ** 3 }));
//! // Écriture : le corps EST le Uint8Array ; chemin dans l'en-tête `x-path`
//! // encodé avec encodeURIComponent (les en-têtes n'acceptent pas « é »).
//! await invoke('write_file', bytes, { headers: { 'x-path': encodeURIComponent(path) } });
//! const entries = await invoke('list_dir', { path });   // [{ name, is_dir }]
//! await invoke('make_dir', { path });
//! await invoke('remove_path', { path });
//! const dir = await invoke('app_data_dir');              // ex. ~/.local/share/fr.meuble3d.app
//! const json = new Uint8Array(await invoke('http_get', { url: 'https://ambientcg.com/api/v2/full_json?…' }));
//!
//! const stop = await listen('download-progress', (e) => {
//!   const { url, received, total } = e.payload;          // total peut être null
//! });
//! const n = await invoke('download_to_file', {
//!   url: 'https://ambientcg.com/get?file=Wood099_2K-JPG.zip',
//!   destPath: `${dir}/tmp/Wood099_2K-JPG.zip`,
//! });
//! stop();
//! // Annulation (depuis un bouton) : download_to_file rejette avec « Téléchargement annulé ».
//! await invoke('cancel_download', { url: 'https://ambientcg.com/get?file=Wood099_2K-JPG.zip' });
//!
//! // Écriture sur un projet ouvert :
//! const [chemin] = await invoke('pick_open', {
//!   kind: 'files', multiple: false, allowWrite: true,
//!   filters: [{ name: 'Projet Meuble3D', extensions: ['meuble3d'] }],
//! });
//!
//! // Protection de la fermeture :
//! await invoke('set_dirty', { dirty: true });            // à chaque changement d'état
//! await listen('close-requested', async () => {
//!   if (await demanderConfirmation()) await invoke('confirm_close');
//! });
//! ```

mod guard;

use std::collections::HashSet;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow, WindowEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

/// Taille maximale d'une réponse `http_get` (JSON de l'API, vignettes).
const HTTP_MAX_OCTETS: u64 = 20 * 1024 * 1024; // 20 Mo
/// Taille maximale d'un `download_to_file` (ZIP ambientCG 4K/8K).
const TELECHARGEMENT_MAX_OCTETS: u64 = 2 * 1024 * 1024 * 1024; // 2 Gio
/// Intervalle minimal entre deux événements `download-progress`.
const INTERVALLE_PROGRESSION: Duration = Duration::from_millis(100);
/// Nombre maximal de redirections suivies (boucle manuelle, voir `ouvrir`).
const MAX_REDIRECTIONS: u32 = 10;
/// Message d'erreur d'un téléchargement annulé par `cancel_download`.
const MSG_ANNULE: &str = "Téléchargement annulé";

/// Téléchargements en cours : (url exacte passée par le JS, drapeau d'annulation).
#[derive(Default)]
struct Telechargements {
    en_cours: Mutex<Vec<(String, Arc<AtomicBool>)>>,
}

/// Inscription d'un téléchargement dans `Telechargements`, retirée à la destruction.
struct Inscription<'a> {
    etat: &'a Telechargements,
    drapeau: Arc<AtomicBool>,
}

impl<'a> Inscription<'a> {
    fn new(etat: &'a Telechargements, url: &str) -> Self {
        let drapeau = Arc::new(AtomicBool::new(false));
        if let Ok(mut v) = etat.en_cours.lock() {
            v.push((url.to_owned(), drapeau.clone()));
        }
        Inscription { etat, drapeau }
    }
}

impl Drop for Inscription<'_> {
    fn drop(&mut self) {
        if let Ok(mut v) = self.etat.en_cours.lock() {
            v.retain(|(_, d)| !Arc::ptr_eq(d, &self.drapeau));
        }
    }
}

/// Modifications non enregistrées (signalées par le JS via `set_dirty`).
#[derive(Default)]
struct Fermeture {
    modifie: AtomicBool,
}

/// Listes d'autorisation en mémoire (chemins canoniques), remplies par les dialogues.
#[derive(Default)]
struct Autorisations {
    /// Fichiers et dossiers (récursivement) choisis via `pick_open`.
    lecture: Mutex<HashSet<PathBuf>>,
    /// Chemins exacts choisis via `pick_save`.
    ecriture: Mutex<HashSet<PathBuf>>,
}

#[derive(Serialize)]
pub struct DirEntry {
    name: String,
    is_dir: bool,
}

#[derive(Deserialize, Default)]
pub struct Filtre {
    name: String,
    #[serde(default)]
    extensions: Vec<String>,
}

#[derive(Serialize, Clone)]
struct Progression<'a> {
    url: &'a str,
    received: u64,
    total: Option<u64>,
}

/// Exécute une fonction bloquante (E/S fichier, réseau, dialogue) hors des workers async.
async fn bloquant<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| format!("Opération interrompue : {}", e))?
}

/// Dossier de données de l'application, créé si absent (non canonique).
fn dossier_donnees(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Dossier de données introuvable : {}", e))?;
    fs::create_dir_all(&dir).map_err(|e| {
        format!(
            "Impossible de créer le dossier de données « {} » : {}",
            dir.display(),
            e
        )
    })?;
    Ok(dir)
}

/// Dossier de données canonique (pour les comparaisons `starts_with`).
fn racine_donnees(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = dossier_donnees(app)?;
    dir.canonicalize().map_err(|e| {
        format!(
            "Dossier de données inaccessible « {} » : {}",
            dir.display(),
            e
        )
    })
}

fn copie_liste(m: &Mutex<HashSet<PathBuf>>) -> HashSet<PathBuf> {
    m.lock().map(|g| g.clone()).unwrap_or_default()
}

// ---------------------------------------------------------------- dialogues

fn appliquer_filtres<R: tauri::Runtime>(
    mut d: tauri_plugin_dialog::FileDialogBuilder<R>,
    filtres: &[Filtre],
) -> tauri_plugin_dialog::FileDialogBuilder<R> {
    for f in filtres {
        let exts: Vec<&str> = f
            .extensions
            .iter()
            .map(|e| e.trim_start_matches('.'))
            .filter(|e| !e.is_empty())
            .collect();
        if !exts.is_empty() {
            d = d.add_filter(&f.name, &exts);
        }
    }
    d
}

fn en_chemins(v: Vec<tauri_plugin_dialog::FilePath>) -> Vec<PathBuf> {
    v.into_iter().filter_map(|f| f.into_path().ok()).collect()
}

/// Dialogue d'ouverture natif. `kind` : `"files"` ou `"folder"`. Les chemins renvoyés
/// (et tout le contenu d'un dossier) deviennent lisibles par `read_file`/`list_dir`.
/// Avec `allowWrite: true` (fichiers seulement), les fichiers choisis deviennent
/// aussi inscriptibles par `write_file`. Un chemin non canonicalisable (certains
/// lecteurs réseau ou virtuels) donne une erreur explicite.
/// Appel JS : `invoke('pick_open', { kind: 'files', multiple: true, allowWrite: false, filters: [{ name, extensions }] })`
#[tauri::command]
async fn pick_open(
    window: WebviewWindow,
    autorisations: State<'_, Autorisations>,
    kind: String,
    multiple: Option<bool>,
    filters: Option<Vec<Filtre>>,
    allow_write: Option<bool>,
) -> Result<Vec<String>, String> {
    let multiple = multiple.unwrap_or(false);
    let filtres = filters.unwrap_or_default();
    let dossier = match kind.as_str() {
        "files" | "file" => false,
        "folder" => true,
        autre => {
            return Err(format!(
                "pick_open : type « {} » inconnu (attendu « files » ou « folder »).",
                autre
            ))
        }
    };
    let w = window.clone();
    let chemins = bloquant(move || {
        let mut d = w.dialog().file().set_parent(&w);
        if !dossier {
            d = appliquer_filtres(d, &filtres);
        }
        Ok(match (dossier, multiple) {
            (false, false) => en_chemins(d.blocking_pick_file().into_iter().collect()),
            (false, true) => en_chemins(d.blocking_pick_files().unwrap_or_default()),
            (true, false) => en_chemins(d.blocking_pick_folder().into_iter().collect()),
            (true, true) => en_chemins(d.blocking_pick_folders().unwrap_or_default()),
        })
    })
    .await?;

    let ecrire = allow_write.unwrap_or(false) && !dossier;
    // Canonicalisation d'abord : en cas d'échec, rien n'est autorisé.
    let mut canoniques = Vec::with_capacity(chemins.len());
    for p in &chemins {
        let c = p.canonicalize().map_err(|e| {
            format!(
                "Le chemin choisi « {} » est inaccessible pour Meuble3D (lecteur réseau ou virtuel ?) : {}. Copiez-le d'abord sur un disque local.",
                p.display(),
                e
            )
        })?;
        canoniques.push(c);
    }
    {
        let mut lecture = autorisations
            .lecture
            .lock()
            .map_err(|_| "Liste d'autorisation inaccessible.")?;
        lecture.extend(canoniques.iter().cloned());
    }
    if ecrire {
        let mut ecriture = autorisations
            .ecriture
            .lock()
            .map_err(|_| "Liste d'autorisation inaccessible.")?;
        ecriture.extend(canoniques);
    }
    Ok(chemins
        .into_iter()
        .map(|p| p.to_string_lossy().into_owned())
        .collect())
}

/// Dialogue « Enregistrer sous » natif. Le chemin renvoyé devient inscriptible par `write_file`.
/// Si le nom choisi n'a aucune des extensions du premier filtre (GTK ne l'ajoute pas),
/// la première est ajoutée ici et c'est ce chemin final qui est autorisé et renvoyé.
/// Si ce chemin complété existe déjà, un dialogue natif « Remplacer » / « Annuler »
/// est affiché (le dialogue d'enregistrement n'a pas pu le faire pour ce nom-là) ;
/// « Annuler » (ou fermeture du dialogue) → `null`, rien n'est autorisé.
/// Appel JS : `invoke('pick_save', { defaultName: 'projet.meuble3d', filters: [{ name, extensions }] })`
#[tauri::command]
async fn pick_save(
    window: WebviewWindow,
    autorisations: State<'_, Autorisations>,
    default_name: Option<String>,
    filters: Option<Vec<Filtre>>,
) -> Result<Option<String>, String> {
    let filtres = filters.unwrap_or_default();
    let exts = filtres
        .first()
        .map(|f| f.extensions.clone())
        .unwrap_or_default();
    let w = window.clone();
    let choix = bloquant(move || {
        let mut d = appliquer_filtres(w.dialog().file().set_parent(&w), &filtres);
        if let Some(nom) = default_name.filter(|n| !n.trim().is_empty()) {
            d = d.set_file_name(nom);
        }
        Ok(d.blocking_save_file().and_then(|f| f.into_path().ok()))
    })
    .await?;
    let Some(choisi) = choix else { return Ok(None) };
    let p = guard::completer_extension(&choisi, &exts);
    if guard::remplacement_a_confirmer(&choisi, &p) {
        let nom = p
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        let w = window.clone();
        let remplacer = bloquant(move || {
            Ok(w.dialog()
                .message(format!(
                    "Le fichier « {} » existe déjà dans ce dossier.\n\nVoulez-vous le remplacer ?",
                    nom
                ))
                .title("Meuble3D — confirmer l'enregistrement")
                .kind(MessageDialogKind::Warning)
                .buttons(MessageDialogButtons::OkCancelCustom(
                    "Remplacer".into(),
                    "Annuler".into(),
                ))
                .parent(&w)
                .blocking_show())
        })
        .await?;
        if !remplacer {
            return Ok(None);
        }
    }
    let c = guard::canonicaliser_souple(&p)?;
    autorisations
        .ecriture
        .lock()
        .map_err(|_| "Liste d'autorisation inaccessible.")?
        .insert(c);
    Ok(Some(p.to_string_lossy().into_owned()))
}

// ---------------------------------------------------------------- fichiers

/// Lit un fichier (dossier de données ou fichier/dossier choisi) → ArrayBuffer côté JS.
/// Plafond : `maxBytes` (facultatif, borné à 2 Gio, défaut 2 Gio), vérifié par la taille
/// du fichier **avant** la lecture : au-delà, rejet « Fichier trop volumineux : … ».
/// Appel JS : `new Uint8Array(await invoke('read_file', { path, maxBytes }))`
#[tauri::command]
async fn read_file(
    app: AppHandle,
    autorisations: State<'_, Autorisations>,
    path: String,
    max_bytes: Option<u64>,
) -> Result<Response, String> {
    let max = max_bytes
        .unwrap_or(guard::LECTURE_MAX_OCTETS)
        .min(guard::LECTURE_MAX_OCTETS);
    let racine = racine_donnees(&app)?;
    let lecture = copie_liste(&autorisations.lecture);
    let data = bloquant(move || {
        let c = guard::verifier_lecture(&path, &racine, &lecture)?;
        guard::lire_limite(&c, max, &path)
    })
    .await?;
    Ok(Response::new(data))
}

/// Écrit un fichier binaire (dossier de données, ou chemin choisi via `pick_save`).
/// Corps = octets bruts ; chemin dans l'en-tête `x-path` (encodeURIComponent).
/// Dans le dossier de données, les dossiers parents sont créés. Écriture atomique :
/// fichier temporaire unique du même dossier, `sync_all`, puis renommage (un plantage
/// pendant l'écriture laisse l'ancien fichier intact). Un fichier existant en lecture
/// seule est refusé ; sous Unix ses droits sont conservés. Le corps n'est pas copié :
/// l'écriture se fait sur la tranche empruntée, dans `block_in_place`.
/// Appel JS : `invoke('write_file', bytes, { headers: { 'x-path': encodeURIComponent(path) } })`
#[tauri::command]
async fn write_file(
    app: AppHandle,
    autorisations: State<'_, Autorisations>,
    request: Request<'_>,
) -> Result<(), String> {
    let brut = request
        .headers()
        .get("x-path")
        .ok_or("En-tête « x-path » manquant pour write_file.")?
        .to_str()
        .map_err(|_| "En-tête « x-path » invalide (utilisez encodeURIComponent).")?;
    let path = percent_encoding::percent_decode_str(brut)
        .decode_utf8()
        .map_err(|_| "En-tête « x-path » : encodage UTF-8 invalide.")?
        .into_owned();
    let data: &[u8] = match request.body() {
        InvokeBody::Raw(octets) => octets,
        InvokeBody::Json(_) => {
            return Err(
                "write_file attend un corps binaire (Uint8Array ou ArrayBuffer), pas du JSON."
                    .into(),
            )
        }
    };
    let racine = racine_donnees(&app)?;
    let ecriture = copie_liste(&autorisations.ecriture);
    // Pas de `spawn_blocking` (il exigerait une copie 'static du corps, jusqu'à
    // plusieurs centaines de Mo) : le worker tokio courant passe en mode bloquant.
    // Le runtime de Tauri est multi-thread (`block_in_place` y est permis).
    tokio::task::block_in_place(|| {
        let c = guard::verifier_ecriture(&path, &racine, &ecriture)?;
        if guard::est_dans(&c, &racine) {
            if let Some(parent) = c.parent() {
                fs::create_dir_all(parent).map_err(|e| {
                    format!(
                        "Impossible de créer le dossier « {} » : {}",
                        parent.display(),
                        e
                    )
                })?;
            }
        }
        guard::ecrire_atomique(&c, data, &path)
    })
}

/// Liste un dossier (dossier de données ou dossier choisi), dossiers d'abord puis par nom.
/// Appel JS : `await invoke('list_dir', { path })` → `[{ name, is_dir }]`
#[tauri::command]
async fn list_dir(
    app: AppHandle,
    autorisations: State<'_, Autorisations>,
    path: String,
) -> Result<Vec<DirEntry>, String> {
    let racine = racine_donnees(&app)?;
    let lecture = copie_liste(&autorisations.lecture);
    bloquant(move || {
        let c = guard::verifier_lecture(&path, &racine, &lecture)?;
        let iter = fs::read_dir(&c)
            .map_err(|e| format!("Impossible de lister le dossier « {} » : {}", path, e))?;
        let mut entrees = Vec::new();
        for entree in iter {
            let entree = entree.map_err(|e| format!("Erreur de lecture du dossier : {}", e))?;
            // metadata() suit les liens symboliques.
            let is_dir = fs::metadata(entree.path())
                .map(|m| m.is_dir())
                .unwrap_or(false);
            entrees.push(DirEntry {
                name: entree.file_name().to_string_lossy().into_owned(),
                is_dir,
            });
        }
        entrees.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then_with(|| a.name.cmp(&b.name)));
        Ok(entrees)
    })
    .await
}

/// Crée un dossier et ses parents, dans le dossier de données uniquement.
/// Appel JS : `await invoke('make_dir', { path })`
#[tauri::command]
async fn make_dir(app: AppHandle, path: String) -> Result<(), String> {
    let racine = racine_donnees(&app)?;
    bloquant(move || {
        let c = guard::verifier_donnees(&path, &racine)?;
        fs::create_dir_all(&c)
            .map_err(|e| format!("Impossible de créer le dossier « {} » : {}", path, e))
    })
    .await
}

/// Supprime un fichier ou un dossier (récursif), dans le dossier de données uniquement
/// (jamais le dossier de données lui-même). Ne fait rien si le chemin n'existe pas.
/// Un lien symbolique est supprimé lui-même, jamais sa cible.
/// Appel JS : `await invoke('remove_path', { path })`
#[tauri::command]
async fn remove_path(app: AppHandle, path: String) -> Result<(), String> {
    let racine = racine_donnees(&app)?;
    bloquant(move || {
        let c = guard::chemin_sans_suivre(&path, &racine).map_err(|e| {
            if Path::new(&path).canonicalize().is_ok_and(|p| p == racine) {
                "Refus de supprimer le dossier de données lui-même.".to_string()
            } else {
                e
            }
        })?;
        if c == racine {
            return Err("Refus de supprimer le dossier de données lui-même.".into());
        }
        guard::supprimer_sans_suivre(&c, &path)
    })
    .await
}

/// Dossier de données de l'application (créé s'il n'existe pas).
/// Linux : ~/.local/share/fr.meuble3d.app ; Windows : %APPDATA%\fr.meuble3d.app
/// Appel JS : `await invoke('app_data_dir')`
#[tauri::command]
fn app_data_dir(app: AppHandle) -> Result<String, String> {
    Ok(dossier_donnees(&app)?.to_string_lossy().into_owned())
}

// ---------------------------------------------------------------- réseau

fn agent_http() -> ureq::Agent {
    ureq::Agent::config_builder()
        .https_only(true)
        // Redirections suivies à la main dans `ouvrir` pour vérifier chaque hôte.
        .max_redirects(0)
        // Pas de délai global : connexion 15 s, puis 60 s max sans recevoir d'octets.
        .timeout_global(None)
        .timeout_resolve(Some(Duration::from_secs(15)))
        .timeout_connect(Some(Duration::from_secs(15)))
        .timeout_per_read(Some(Duration::from_secs(60)))
        .timeout_per_write(Some(Duration::from_secs(60)))
        .user_agent("Meuble3D")
        .http_status_as_error(false)
        // Magasin de certificats du système (Windows / Linux) plutôt que la liste
        // Mozilla embarquée : fonctionne aussi derrière un proxy d'entreprise.
        .tls_config(
            ureq::tls::TlsConfig::builder()
                .provider(ureq::tls::TlsProvider::Rustls)
                .root_certs(ureq::tls::RootCerts::PlatformVerifier)
                .build(),
        )
        .build()
        .into()
}

type Reponse = ureq::http::Response<ureq::Body>;

/// Lance la requête GET (URL initiale déjà validée par `guard::verifier_url`), suit
/// au plus `MAX_REDIRECTIONS` redirections en vérifiant chaque cible
/// (`guard::verifier_redirection` : https, port 443, ni IP littérale ni localhost),
/// puis vérifie le statut et la taille annoncée.
fn ouvrir(
    initiale: &url::Url,
    max: u64,
    annule: &AtomicBool,
) -> Result<(Reponse, Option<u64>), String> {
    let agent = agent_http();
    let mut courante = initiale.clone();
    let mut sauts = 0;
    let reponse = loop {
        if annule.load(Ordering::Relaxed) {
            return Err(MSG_ANNULE.into());
        }
        let url = courante.as_str();
        let reponse = agent
            .get(url)
            .call()
            .map_err(|e| format!("Échec de la requête vers « {} » : {}", url, e))?;
        let statut = reponse.status().as_u16();
        if !matches!(statut, 301 | 302 | 303 | 307 | 308) {
            break reponse;
        }
        sauts += 1;
        if sauts > MAX_REDIRECTIONS {
            return Err(format!("Trop de redirections pour « {} ».", initiale));
        }
        let location = reponse
            .headers()
            .get("location")
            .and_then(|v| v.to_str().ok())
            .ok_or_else(|| format!("Redirection sans destination depuis « {} ».", url))?;
        courante = guard::verifier_redirection(&courante, location)?;
    };
    let url = courante.as_str();
    let statut = reponse.status();
    if !statut.is_success() {
        return Err(format!("Le serveur a répondu {} pour « {} ».", statut, url));
    }
    let total = reponse.body().content_length();
    if total.is_some_and(|t| t > max) {
        return Err(trop_gros(url, max));
    }
    Ok((reponse, total))
}

fn trop_gros(url: &str, max: u64) -> String {
    format!(
        "Téléchargement trop volumineux (plus de {} Mo) : « {} ».",
        max / (1024 * 1024),
        url
    )
}

/// Copie `lecteur` vers `sortie` en refusant de dépasser `max` octets ; `progres(reçus)`
/// est appelé après chaque bloc. `annule` est vérifié avant chaque lecture
/// (erreur « Téléchargement annulé »).
fn copier_limite(
    lecteur: &mut impl Read,
    sortie: &mut impl Write,
    max: u64,
    url: &str,
    annule: &AtomicBool,
    mut progres: impl FnMut(u64),
) -> Result<u64, String> {
    let mut tampon = vec![0u8; 64 * 1024];
    let mut recus: u64 = 0;
    loop {
        if annule.load(Ordering::Relaxed) {
            return Err(MSG_ANNULE.into());
        }
        let n = match lecteur.read(&mut tampon) {
            Ok(0) => break,
            Ok(n) => n,
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(e) => {
                return Err(format!(
                    "Erreur pendant le téléchargement de « {} » : {}",
                    url, e
                ))
            }
        };
        recus += n as u64;
        if recus > max {
            return Err(trop_gros(url, max));
        }
        sortie
            .write_all(&tampon[..n])
            .map_err(|e| format!("Erreur d'écriture pendant le téléchargement : {}", e))?;
        progres(recus);
    }
    Ok(recus)
}

/// GET HTTPS en mémoire (JSON de l'API ambientCG, vignettes) → ArrayBuffer, 20 Mo max.
/// Appel JS : `new Uint8Array(await invoke('http_get', { url }))`
#[tauri::command]
async fn http_get(url: String) -> Result<Response, String> {
    let u = guard::verifier_url(&url)?;
    bloquant(move || {
        let jamais = AtomicBool::new(false);
        let (mut reponse, total) = ouvrir(&u, HTTP_MAX_OCTETS, &jamais)?;
        let mut data = Vec::with_capacity(total.unwrap_or(0).min(HTTP_MAX_OCTETS) as usize);
        let mut lecteur = reponse.body_mut().with_config().limit(u64::MAX).reader();
        copier_limite(
            &mut lecteur,
            &mut data,
            HTTP_MAX_OCTETS,
            u.as_str(),
            &jamais,
            |_| {},
        )?;
        Ok(Response::new(data))
    })
    .await
}

/// Téléchargement en flux vers `dest_path` (dossier de données uniquement), via un
/// fichier temporaire du même dossier renommé à la fin. 2 Gio max. Renvoie le nombre
/// d'octets. Émet `download-progress` `{ url, received, total }` (≤ ~10/s).
/// Annulable par `cancel_download` avec la même `url` (rejet « Téléchargement annulé »).
/// Appel JS : `await invoke('download_to_file', { url, destPath })`
#[tauri::command]
async fn download_to_file(app: AppHandle, url: String, dest_path: String) -> Result<u64, String> {
    let u = guard::verifier_url(&url)?;
    let racine = racine_donnees(&app)?;
    let dest = guard::verifier_donnees(&dest_path, &racine)?;
    if dest == racine {
        return Err("Destination invalide : c'est le dossier de données lui-même.".into());
    }
    bloquant(move || {
        let etat = app.state::<Telechargements>();
        let inscription = Inscription::new(&etat, &url);
        telecharger_vers(&app, &url, &u, &racine, &dest, &inscription.drapeau)
    })
    .await
}

/// Annule les téléchargements en cours de cette URL (chaîne exacte passée à
/// `download_to_file`). Renvoie `true` si au moins un a été trouvé. L'annulation est
/// prise en compte entre deux lectures réseau (au plus 60 s si le serveur se tait).
/// Appel JS : `await invoke('cancel_download', { url })`
#[tauri::command]
fn cancel_download(etat: State<'_, Telechargements>, url: String) -> bool {
    annuler_telechargements(&etat, &url)
}

fn annuler_telechargements(etat: &Telechargements, url: &str) -> bool {
    let Ok(v) = etat.en_cours.lock() else {
        return false;
    };
    let mut trouve = false;
    for (_, d) in v.iter().filter(|(u, _)| *u == url) {
        d.store(true, Ordering::Relaxed);
        trouve = true;
    }
    trouve
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn copie_limitee_et_annulation() {
        let annule = AtomicBool::new(false);
        let source = vec![7u8; 200_000];
        let mut sortie = Vec::new();
        let mut appels = 0;
        let n = copier_limite(&mut &source[..], &mut sortie, 1 << 20, "u", &annule, |_| {
            appels += 1
        })
        .unwrap();
        assert_eq!(n, 200_000);
        assert_eq!(sortie, source);
        assert!(appels >= 4);
        // Dépassement de la taille maximale.
        let e = copier_limite(
            &mut &source[..],
            &mut Vec::new(),
            1000,
            "u",
            &annule,
            |_| {},
        )
        .unwrap_err();
        assert!(e.contains("trop volumineux"), "{e}");
        // Annulation pendant la copie : arrêt avant la lecture suivante.
        let mut sortie = Vec::new();
        let e = copier_limite(&mut &source[..], &mut sortie, 1 << 20, "u", &annule, |_| {
            annule.store(true, Ordering::Relaxed)
        })
        .unwrap_err();
        assert_eq!(e, MSG_ANNULE);
        assert_eq!(sortie.len(), 64 * 1024);
    }

    #[test]
    fn inscriptions_annulation() {
        let etat = Telechargements::default();
        let annuler = |url: &str| annuler_telechargements(&etat, url);
        let a = Inscription::new(&etat, "https://ambientcg.com/a");
        let a2 = Inscription::new(&etat, "https://ambientcg.com/a");
        let b = Inscription::new(&etat, "https://ambientcg.com/b");
        assert!(annuler("https://ambientcg.com/a"));
        assert!(a.drapeau.load(Ordering::Relaxed));
        assert!(a2.drapeau.load(Ordering::Relaxed));
        assert!(!b.drapeau.load(Ordering::Relaxed));
        drop(a);
        drop(a2);
        assert!(!annuler("https://ambientcg.com/a"));
        assert_eq!(etat.en_cours.lock().unwrap().len(), 1);
        drop(b);
        assert!(etat.en_cours.lock().unwrap().is_empty());
    }
}

fn telecharger_vers(
    app: &AppHandle,
    url_js: &str,
    initiale: &url::Url,
    racine: &Path,
    dest: &Path,
    annule: &AtomicBool,
) -> Result<u64, String> {
    let url = initiale.as_str();
    let parent = dest.parent().ok_or("Destination invalide.")?;
    fs::create_dir_all(parent).map_err(|e| {
        format!(
            "Impossible de créer le dossier « {} » : {}",
            parent.display(),
            e
        )
    })?;
    // Re-vérification après création (course avec un lien symbolique).
    let parent_c = parent
        .canonicalize()
        .map_err(|e| format!("Dossier « {} » inaccessible : {}", parent.display(), e))?;
    if !guard::est_dans(&parent_c, racine) {
        return Err("Destination hors du dossier de données.".into());
    }
    let nom = dest
        .file_name()
        .ok_or("Destination invalide.")?
        .to_string_lossy();

    let (mut reponse, total) = ouvrir(initiale, TELECHARGEMENT_MAX_OCTETS, annule)?;
    let emettre = |recus: u64| {
        let _ = app.emit(
            "download-progress",
            Progression {
                url: url_js,
                received: recus,
                total,
            },
        );
    };
    emettre(0);

    // Temporaire unique (`create_new`, nom aléatoire) : deux téléchargements du même
    // fichier ne se mélangent pas, et un lien préexistant n'est jamais suivi.
    let (tmp, fichier) = guard::creer_temporaire(&parent_c, &nom)?;
    let resultat = (|| {
        let mut sortie = std::io::BufWriter::with_capacity(256 * 1024, fichier);
        let mut dernier = Instant::now();
        let mut lecteur = reponse.body_mut().with_config().limit(u64::MAX).reader();
        let n = copier_limite(
            &mut lecteur,
            &mut sortie,
            TELECHARGEMENT_MAX_OCTETS,
            url,
            annule,
            |r| {
                if dernier.elapsed() >= INTERVALLE_PROGRESSION {
                    dernier = Instant::now();
                    emettre(r);
                }
            },
        )?;
        if let Some(t) = total.filter(|&t| t != n) {
            return Err(format!(
                "Téléchargement incomplet de « {} » ({} octets reçus sur {}).",
                url, n, t
            ));
        }
        let fichier = sortie
            .into_inner()
            .map_err(|e| format!("Erreur d'écriture pendant le téléchargement : {}", e))?;
        fichier
            .sync_all()
            .map_err(|e| format!("Erreur d'écriture pendant le téléchargement : {}", e))?;
        drop(fichier);
        if annule.load(Ordering::Relaxed) {
            return Err(MSG_ANNULE.to_string());
        }
        fs::rename(&tmp, dest).map_err(|e| {
            format!(
                "Impossible de renommer le fichier vers « {} » : {}",
                dest.display(),
                e
            )
        })?;
        Ok(n)
    })();

    match resultat {
        Ok(n) => {
            emettre(n);
            Ok(n)
        }
        Err(e) => {
            let _ = fs::remove_file(&tmp);
            Err(e)
        }
    }
}

// ---------------------------------------------------------------- fermeture

/// Signale s'il y a des modifications non enregistrées. Tant que `dirty` est vrai,
/// la fermeture de la fenêtre est bloquée et l'événement `close-requested` est émis.
/// Appel JS : `await invoke('set_dirty', { dirty: true })`
#[tauri::command]
fn set_dirty(etat: State<'_, Fermeture>, dirty: bool) {
    etat.modifie.store(dirty, Ordering::SeqCst);
}

/// Ferme la fenêtre sans redemander (après confirmation par l'utilisateur).
/// Appel JS : `await invoke('confirm_close')`
#[tauri::command]
fn confirm_close(window: WebviewWindow, etat: State<'_, Fermeture>) -> Result<(), String> {
    etat.modifie.store(false, Ordering::SeqCst);
    window
        .destroy()
        .map_err(|e| format!("Impossible de fermer la fenêtre : {}", e))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Fournisseur crypto de rustls (ring) pour http_get. Ignoré s'il est déjà installé.
    #[allow(deprecated)] // ring : pas de post-quantique, suffisant pour des téléchargements
    let _ = rustls::crypto::ring::default_provider().install_default();

    tauri::Builder::default()
        // Plugin utilisé uniquement côté Rust (pick_open / pick_save) : aucune
        // permission « dialog:* » n'est accordée au JS dans les capabilities.
        .plugin(tauri_plugin_dialog::init())
        .manage(Autorisations::default())
        .manage(Telechargements::default())
        .manage(Fermeture::default())
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.state::<Fermeture>().modifie.load(Ordering::SeqCst) {
                    api.prevent_close();
                    let _ = window.emit("close-requested", ());
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            pick_open,
            pick_save,
            read_file,
            write_file,
            list_dir,
            make_dir,
            remove_path,
            app_data_dir,
            http_get,
            download_to_file,
            cancel_download,
            set_dirty,
            confirm_close
        ])
        .run(tauri::generate_context!())
        .expect("erreur au démarrage de Meuble3D");
}
