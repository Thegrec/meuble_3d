//! Logique de validation pure (sans Tauri) : chemins autorisés et hôtes HTTP.
//!
//! Toutes les vérifications de chemin se font sur des chemins **canonicalisés**
//! (liens symboliques résolus, `..` éliminés) : un lien symbolique ou un `..`
//! qui sort d'une racine autorisée est donc refusé.

use std::collections::HashSet;
use std::io;
use std::path::{Component, Path, PathBuf};

/// Hôtes autorisés pour l'URL **initiale** de `http_get` / `download_to_file`.
/// Une entrée commençant par `*.` autorise tous les sous-domaines (pas le domaine nu).
pub const HOTES_AUTORISES: &[&str] = &[
    "ambientcg.com",
    "*.ambientcg.com",
    "acg-media.struffelproductions.com",
    "*.struffelproductions.com",
];

/// Canonicalise un chemin qui n'existe peut-être pas encore.
///
/// On remonte jusqu'au premier ancêtre existant, on le canonicalise, puis on
/// rajoute les composants restants (inexistants). Refuse :
/// - les chemins relatifs ou vides ;
/// - un `..` dans la partie inexistante (il ne peut pas être résolu sûrement) ;
/// - un lien symbolique cassé dans le chemin (écrire à travers pourrait sortir).
pub fn canonicaliser_souple(p: &Path) -> Result<PathBuf, String> {
    if p.as_os_str().is_empty() {
        return Err("Chemin vide.".into());
    }
    if !p.is_absolute() {
        return Err(format!("Chemin non absolu refusé : « {} ».", p.display()));
    }
    let mut reste: Vec<std::ffi::OsString> = Vec::new();
    let mut courant: &Path = p;
    loop {
        match courant.canonicalize() {
            Ok(base) => {
                let mut res = base;
                for c in reste.iter().rev() {
                    res.push(c);
                }
                return Ok(res);
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound || is_not_a_directory(&e) => {
                // Existe en tant que lien (cassé) ? → refus.
                if std::fs::symlink_metadata(courant).is_ok() {
                    return Err(format!(
                        "Lien symbolique cassé ou chemin invalide refusé : « {} ».",
                        courant.display()
                    ));
                }
                let nom = match courant.components().next_back() {
                    Some(Component::Normal(n)) => n.to_os_string(),
                    Some(Component::CurDir) => {
                        courant = courant.parent().ok_or("Chemin invalide.")?;
                        continue;
                    }
                    Some(Component::ParentDir) => {
                        return Err(format!(
                            "« .. » refusé dans un chemin inexistant : « {} ».",
                            p.display()
                        ))
                    }
                    _ => return Err(format!("Chemin invalide : « {} ».", p.display())),
                };
                reste.push(nom);
                courant = match courant.parent() {
                    Some(par) if !par.as_os_str().is_empty() => par,
                    _ => return Err(format!("Chemin invalide : « {} ».", p.display())),
                };
            }
            Err(e) => {
                return Err(format!(
                    "Impossible de vérifier le chemin « {} » : {}",
                    p.display(),
                    e
                ))
            }
        }
    }
}

fn is_not_a_directory(e: &io::Error) -> bool {
    // ENOTDIR (20) sous Unix : un composant intermédiaire est un fichier.
    #[cfg(unix)]
    {
        e.raw_os_error() == Some(20)
    }
    #[cfg(not(unix))]
    {
        let _ = e;
        false
    }
}

/// `chemin` (canonique) est-il `racine` (canonique) ou à l'intérieur ?
/// Comparaison par composants (`/a/bc` n'est pas dans `/a/b`).
pub fn est_dans(chemin: &Path, racine: &Path) -> bool {
    chemin.starts_with(racine)
}

/// `chemin` canonique est dans l'une des racines de la liste.
pub fn dans_liste(chemin: &Path, liste: &HashSet<PathBuf>) -> bool {
    liste.iter().any(|r| est_dans(chemin, r))
}

/// Lecture (`read_file`, `list_dir`) : dossier de données ou liste de lecture
/// (fichiers choisis, dossiers choisis récursivement). Renvoie le chemin canonique.
pub fn verifier_lecture(
    path: &str,
    donnees: &Path,
    lecture: &HashSet<PathBuf>,
) -> Result<PathBuf, String> {
    let c = canonicaliser_souple(Path::new(path))?;
    if est_dans(&c, donnees) || dans_liste(&c, lecture) {
        Ok(c)
    } else {
        Err(format!(
            "Accès en lecture refusé : « {} » n'est ni dans le dossier de données ni dans un fichier/dossier choisi.",
            path
        ))
    }
}

/// Écriture (`write_file`) : dossier de données ou chemin exact choisi par `pick_save`.
pub fn verifier_ecriture(
    path: &str,
    donnees: &Path,
    ecriture: &HashSet<PathBuf>,
) -> Result<PathBuf, String> {
    let c = canonicaliser_souple(Path::new(path))?;
    if est_dans(&c, donnees) || ecriture.contains(&c) {
        Ok(c)
    } else {
        Err(format!(
            "Accès en écriture refusé : « {} » n'est ni dans le dossier de données ni un fichier choisi via « Enregistrer sous ».",
            path
        ))
    }
}

/// `make_dir`, `remove_path`, `download_to_file` : dossier de données uniquement.
pub fn verifier_donnees(path: &str, donnees: &Path) -> Result<PathBuf, String> {
    let c = canonicaliser_souple(Path::new(path))?;
    if est_dans(&c, donnees) {
        Ok(c)
    } else {
        Err(format!(
            "Opération refusée : « {} » est hors du dossier de données de l'application.",
            path
        ))
    }
}

/// Vérifie qu'une URL est en https, sans identifiants, port 443 par défaut,
/// et que son hôte est dans [`HOTES_AUTORISES`].
pub fn verifier_url(url: &str) -> Result<url::Url, String> {
    let u = url::Url::parse(url.trim()).map_err(|_| format!("Adresse invalide : « {} ».", url))?;
    if u.scheme() != "https" {
        return Err(format!(
            "Seules les adresses https:// sont autorisées (reçu : « {} »).",
            url
        ));
    }
    if !u.username().is_empty() || u.password().is_some() {
        return Err("Les identifiants dans l'adresse sont refusés.".into());
    }
    if u.port().is_some_and(|p| p != 443) {
        return Err(format!("Port non autorisé dans « {} ».", url));
    }
    let hote = match u.host() {
        Some(url::Host::Domain(d)) => d.to_ascii_lowercase(),
        _ => return Err(format!("Hôte non autorisé dans « {} ».", url)),
    };
    if hote_autorise(&hote) {
        Ok(u)
    } else {
        Err(format!(
            "Hôte « {} » non autorisé (seuls ambientcg.com et ses CDN sont permis).",
            hote
        ))
    }
}

/// Hôte (minuscules, sans point final) dans la liste blanche ?
pub fn hote_autorise(hote: &str) -> bool {
    let hote = hote.trim_end_matches('.');
    HOTES_AUTORISES
        .iter()
        .any(|motif| match motif.strip_prefix("*.") {
            Some(dom) => {
                hote.len() > dom.len() + 1
                    && hote.ends_with(dom)
                    && hote.as_bytes()[hote.len() - dom.len() - 1] == b'.'
            }
            None => hote == *motif,
        })
}

/// Vérifie la cible d'une redirection (`Location`, relative ou absolue, résolue
/// par rapport à `base`). L'hôte est libre (CDN), mais on refuse :
/// - tout autre schéma que https, un port autre que 443, des identifiants ;
/// - les hôtes qui sont des adresses IP littérales (v4 ou v6, y compris les formes
///   numériques comme `https://2130706433/` que l'analyseur d'URL convertit en IPv4) ;
/// - `localhost` et `*.localhost`.
///
/// Les adresses privées obtenues après résolution DNS ne sont pas filtrées.
pub fn verifier_redirection(base: &url::Url, location: &str) -> Result<url::Url, String> {
    let u = base
        .join(location.trim())
        .map_err(|_| format!("Redirection invalide : « {} ».", location))?;
    if u.scheme() != "https" {
        return Err(format!(
            "Redirection refusée : seules les adresses https:// sont autorisées (« {} »).",
            u
        ));
    }
    if !u.username().is_empty() || u.password().is_some() {
        return Err("Redirection refusée : identifiants dans l'adresse.".into());
    }
    if u.port().is_some_and(|p| p != 443) {
        return Err(format!(
            "Redirection refusée : port non autorisé (« {} »).",
            u
        ));
    }
    let hote = match u.host() {
        Some(url::Host::Domain(d)) => d.to_ascii_lowercase(),
        Some(_) => {
            return Err(format!(
                "Redirection refusée : adresse IP littérale (« {} »).",
                u
            ))
        }
        None => return Err(format!("Redirection refusée : hôte absent (« {} »).", u)),
    };
    let hote = hote.trim_end_matches('.');
    if hote.is_empty() || hote == "localhost" || hote.ends_with(".localhost") {
        return Err(format!("Redirection refusée vers « {} ».", hote));
    }
    Ok(u)
}

/// `pick_save` : si `p` n'a pas l'une des extensions `exts` (comparaison sans casse,
/// points de tête ignorés), ajoute la première. `exts` vide : chemin inchangé.
/// Ex. `projet` → `projet.meuble3d`, `projet.v2` → `projet.v2.meuble3d`,
/// `Projet.MEUBLE3D` inchangé.
pub fn completer_extension(p: &Path, exts: &[String]) -> PathBuf {
    let exts: Vec<&str> = exts
        .iter()
        .map(|e| e.trim().trim_start_matches('.'))
        .filter(|e| !e.is_empty())
        .collect();
    let Some(premiere) = exts.first() else {
        return p.to_path_buf();
    };
    let actuelle = p.extension().map(|e| e.to_string_lossy().to_lowercase());
    if let Some(a) = actuelle {
        if exts.iter().any(|e| e.to_lowercase() == a) {
            return p.to_path_buf();
        }
    }
    let mut s = p.as_os_str().to_os_string();
    s.push(".");
    s.push(premiere);
    PathBuf::from(s)
}

/// `pick_save` : faut-il demander confirmation avant d'autoriser `complete` ?
/// Oui si l'extension a été ajoutée par Rust (`complete` ≠ `choisi` : le dialogue natif
/// n'a donc pas pu demander « Remplacer ? » pour ce nom-là) **et** que `complete`
/// existe déjà (fichier, dossier ou lien, même cassé).
pub fn remplacement_a_confirmer(choisi: &Path, complete: &Path) -> bool {
    complete != choisi && std::fs::symlink_metadata(complete).is_ok()
}

/// Plafond par défaut (et maximal) de `read_file` : 2 Gio.
pub const LECTURE_MAX_OCTETS: u64 = 2 * 1024 * 1024 * 1024;

/// Taille lisible en français : `512 octets`, `1,5 Kio`, `3,2 Gio`.
pub fn taille_lisible(octets: u64) -> String {
    const UNITES: [&str; 4] = ["Kio", "Mio", "Gio", "Tio"];
    if octets < 1024 {
        return format!("{} octets", octets);
    }
    let mut v = octets as f64 / 1024.0;
    let mut i = 0;
    while v >= 1024.0 && i < UNITES.len() - 1 {
        v /= 1024.0;
        i += 1;
    }
    let texte = if v >= 100.0 || v.fract() < 0.05 {
        format!("{:.0}", v)
    } else {
        format!("{:.1}", v).replace('.', ",")
    };
    format!("{} {}", texte, UNITES[i])
}

/// Lit `c` en entier, en refusant un fichier de plus de `max` octets. La taille est
/// vérifiée par `metadata().len()` **avant** la lecture (aucune allocation pour un
/// fichier trop gros), puis la lecture elle-même est bornée à `max` (fichier qui
/// grossit entre-temps). `nom_affiche` sert aux messages.
pub fn lire_limite(c: &Path, max: u64, nom_affiche: &str) -> Result<Vec<u8>, String> {
    use std::io::Read;
    let erreur =
        |e: io::Error| format!("Impossible de lire le fichier « {} » : {}", nom_affiche, e);
    let f = std::fs::File::open(c).map_err(erreur)?;
    let meta = f.metadata().map_err(erreur)?;
    if meta.is_dir() {
        return Err(format!(
            "Impossible de lire « {} » : c'est un dossier.",
            nom_affiche
        ));
    }
    let trop_gros = |taille: &str| {
        format!(
            "Fichier trop volumineux : « {} » ({}, maximum {}).",
            nom_affiche,
            taille,
            taille_lisible(max)
        )
    };
    if meta.len() > max {
        return Err(trop_gros(&taille_lisible(meta.len())));
    }
    let mut data = Vec::with_capacity(meta.len() as usize);
    f.take(max.saturating_add(1))
        .read_to_end(&mut data)
        .map_err(erreur)?;
    if data.len() as u64 > max {
        return Err(trop_gros(&format!("plus de {}", taille_lisible(max))));
    }
    Ok(data)
}

/// Suffixe aléatoire (64 bits) : `RandomState` est initialisé aléatoirement par
/// la bibliothèque standard ; on y mêle un compteur, l'heure et le pid.
fn alea() -> u64 {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};
    use std::sync::atomic::{AtomicU64, Ordering};
    static COMPTEUR: AtomicU64 = AtomicU64::new(0);
    let mut h = RandomState::new().build_hasher();
    h.write_u64(COMPTEUR.fetch_add(1, Ordering::Relaxed));
    h.write_u32(std::process::id());
    if let Ok(d) = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH) {
        h.write_u128(d.as_nanos());
    }
    h.finish()
}

/// Crée un fichier temporaire **nouveau** (`create_new` : jamais un fichier ou un
/// lien existant) dans `dossier`, nommé `.<nom>.<pid>.<aléatoire>.part`.
pub fn creer_temporaire(dossier: &Path, nom: &str) -> Result<(PathBuf, std::fs::File), String> {
    // Nom tronqué pour rester sous la limite de 255 caractères des systèmes de fichiers.
    let court: String = nom.chars().take(100).collect();
    let mut derniere = None;
    for _ in 0..16 {
        let tmp = dossier.join(format!(
            ".{}.{}.{:016x}.part",
            court,
            std::process::id(),
            alea()
        ));
        match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp)
        {
            Ok(f) => return Ok((tmp, f)),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => derniere = Some(e),
            Err(e) => {
                return Err(format!(
                    "Impossible de créer un fichier temporaire dans « {} » : {}",
                    dossier.display(),
                    e
                ))
            }
        }
    }
    Err(format!(
        "Impossible de créer un fichier temporaire dans « {} » : {}",
        dossier.display(),
        derniere.map(|e| e.to_string()).unwrap_or_default()
    ))
}

/// Écriture atomique : fichier temporaire unique dans le même dossier, écriture,
/// `sync_all`, puis `rename` sur `dest` (remplace un fichier existant, y compris sous
/// Windows : `MoveFileExW` avec `MOVEFILE_REPLACE_EXISTING`). En cas d'erreur, le
/// temporaire est supprimé et `dest` reste intact. `nom_affiche` sert aux messages.
///
/// Fichier existant :
/// - en lecture seule (attribut Windows, ou aucun droit d'écriture sous Unix) :
///   refus explicite, rien n'est écrit (sous Unix le `rename` passerait outre) ;
/// - sous Unix, ses droits (`rwx` utilisateur/groupe/autres, ex. 0600) sont recopiés
///   sur le temporaire avant le `rename`. Le propriétaire, le groupe, les ACL et,
///   sous Windows, les attributs « caché »/« archive » ne sont pas conservés.
pub fn ecrire_atomique(dest: &Path, data: &[u8], nom_affiche: &str) -> Result<(), String> {
    use std::io::Write;
    let dossier = dest.parent().ok_or("Destination invalide.")?;
    let nom = dest
        .file_name()
        .ok_or("Destination invalide.")?
        .to_string_lossy()
        .into_owned();
    let existant = std::fs::metadata(dest).ok().filter(|m| m.is_file());
    if existant
        .as_ref()
        .is_some_and(|m| m.permissions().readonly())
    {
        return Err(format!(
            "Le fichier « {} » est en lecture seule : il n'a pas été modifié. Retirez l'attribut « Lecture seule » (propriétés du fichier) ou enregistrez sous un autre nom.",
            nom_affiche
        ));
    }
    let (tmp, mut f) = creer_temporaire(dossier, &nom)?;
    let res = (|| {
        f.write_all(data)?;
        #[cfg(unix)]
        if let Some(m) = &existant {
            use std::os::unix::fs::PermissionsExt;
            let mode = m.permissions().mode() & 0o777;
            f.set_permissions(std::fs::Permissions::from_mode(mode))?;
        }
        f.sync_all()?;
        drop(f);
        std::fs::rename(&tmp, dest)
    })();
    match res {
        Ok(()) => {
            // Rend le renommage durable (Unix) ; sans conséquence si cela échoue.
            #[cfg(unix)]
            if let Ok(d) = std::fs::File::open(dossier) {
                let _ = d.sync_all();
            }
            Ok(())
        }
        Err(e) => {
            let _ = std::fs::remove_file(&tmp);
            Err(format!(
                "Impossible d'écrire le fichier « {} » : {}",
                nom_affiche, e
            ))
        }
    }
}

/// `remove_path` : chemin à supprimer **sans suivre** le dernier composant.
/// Le parent est canonicalisé et doit être dans `racine` (donc le résultat est
/// strictement à l'intérieur) ; le dernier composant doit être un nom normal.
/// Un lien symbolique est ainsi désigné lui-même, pas sa cible.
pub fn chemin_sans_suivre(path: &str, racine: &Path) -> Result<PathBuf, String> {
    let p = Path::new(path);
    if !p.is_absolute() {
        return Err(format!("Chemin non absolu refusé : « {} ».", path));
    }
    let nom = match p.components().next_back() {
        Some(Component::Normal(n)) => n.to_os_string(),
        _ => return Err(format!("Chemin invalide : « {} ».", path)),
    };
    let parent = p
        .parent()
        .ok_or_else(|| format!("Chemin invalide : « {} ».", path))?;
    let parent_c = canonicaliser_souple(parent)?;
    if !est_dans(&parent_c, racine) {
        return Err(format!(
            "Opération refusée : « {} » est hors du dossier de données de l'application.",
            path
        ));
    }
    Ok(parent_c.join(nom))
}

/// Supprime `c` (issu de [`chemin_sans_suivre`]) : un lien symbolique est supprimé
/// lui-même (jamais sa cible), un dossier récursivement, un fichier simplement.
/// Absent : pas d'erreur.
pub fn supprimer_sans_suivre(c: &Path, nom_affiche: &str) -> Result<(), String> {
    let meta = match std::fs::symlink_metadata(c) {
        Ok(m) => m,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(e) => {
            return Err(format!(
                "Impossible d'accéder à « {} » : {}",
                nom_affiche, e
            ))
        }
    };
    let res = if meta.file_type().is_symlink() {
        // Windows : un lien vers un dossier se supprime avec remove_dir.
        std::fs::remove_file(c).or_else(|e| std::fs::remove_dir(c).map_err(|_| e))
    } else if meta.is_dir() {
        // remove_dir_all ne suit pas les liens symboliques rencontrés à l'intérieur.
        std::fs::remove_dir_all(c)
    } else {
        std::fs::remove_file(c)
    };
    res.map_err(|e| format!("Impossible de supprimer « {} » : {}", nom_affiche, e))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::atomic::{AtomicU32, Ordering};

    /// Dossier temporaire unique, supprimé à la fin du test.
    /// `.0` : chemin brut (non canonique, comme ceux que fournit le JS) ;
    /// `.1` : chemin canonique (sous Windows : préfixe `\\?\`, noms longs).
    struct Tmp(PathBuf, PathBuf);
    impl Tmp {
        fn new() -> Self {
            static N: AtomicU32 = AtomicU32::new(0);
            let p = std::env::temp_dir().join(format!(
                "m3d-guard-{}-{}",
                std::process::id(),
                N.fetch_add(1, Ordering::SeqCst)
            ));
            fs::create_dir_all(&p).unwrap();
            let c = p.canonicalize().unwrap();
            Tmp(p, c)
        }
    }
    impl Drop for Tmp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn s(p: &Path) -> String {
        p.to_string_lossy().into_owned()
    }

    #[test]
    fn hotes() {
        assert!(hote_autorise("ambientcg.com"));
        assert!(hote_autorise("www.ambientcg.com"));
        assert!(hote_autorise("cdn.x.ambientcg.com"));
        assert!(hote_autorise("acg-media.struffelproductions.com"));
        assert!(hote_autorise("autre.struffelproductions.com"));
        assert!(hote_autorise("ambientcg.com."));
        assert!(!hote_autorise("struffelproductions.com"));
        assert!(!hote_autorise("evilambientcg.com"));
        assert!(!hote_autorise("ambientcg.com.evil.org"));
        assert!(!hote_autorise(".ambientcg.com"));
        assert!(!hote_autorise("localhost"));
    }

    #[test]
    fn urls() {
        assert!(verifier_url("https://ambientcg.com/api/v2/full_json?q=wood").is_ok());
        assert!(verifier_url("https://AmbientCG.com/get?file=Wood099_2K-JPG.zip").is_ok());
        assert!(verifier_url("https://acg-media.struffelproductions.com/file/x.png").is_ok());
        assert!(verifier_url("https://ambientcg.com:443/").is_ok());
        assert!(verifier_url("http://ambientcg.com/").is_err());
        assert!(verifier_url("file:///etc/passwd").is_err());
        assert!(verifier_url("https://ambientcg.com:8443/").is_err());
        assert!(verifier_url("https://user:pw@ambientcg.com/").is_err());
        assert!(verifier_url("https://127.0.0.1/").is_err());
        assert!(verifier_url("https://[::1]/").is_err());
        assert!(verifier_url("https://ambientcg.com.evil.org/").is_err());
        assert!(verifier_url("https://evil.org/?ambientcg.com").is_err());
        assert!(verifier_url("https://evil.org#@ambientcg.com").is_err());
        assert!(verifier_url("pas une url").is_err());
    }

    #[test]
    fn canonicalisation_chemins_inexistants() {
        let t = Tmp::new();
        let p = t.0.join("a").join("b").join("fichier é.txt");
        assert_eq!(
            canonicaliser_souple(&p).unwrap(),
            t.1.join("a").join("b").join("fichier é.txt")
        );
        // `..` dans la partie existante : résolu.
        fs::create_dir_all(t.0.join("x")).unwrap();
        assert_eq!(
            canonicaliser_souple(&t.0.join("x").join("..").join("y")).unwrap(),
            t.1.join("y")
        );
        // `..` après un composant inexistant : refusé sous Unix ; sous Windows, Win32
        // normalise `..` lexicalement et le résultat (canonique) sort de la racine.
        let r = canonicaliser_souple(&t.0.join("nexiste").join("..").join("..").join("etc"));
        assert!(r.as_ref().is_err() || !r.unwrap().starts_with(&t.1));
        #[cfg(unix)]
        assert!(
            canonicaliser_souple(&t.0.join("nexiste").join("..").join("..").join("etc")).is_err()
        );
        assert!(canonicaliser_souple(Path::new("relatif/a")).is_err());
        assert!(canonicaliser_souple(Path::new("")).is_err());
    }

    #[test]
    fn donnees_uniquement() {
        let t = Tmp::new();
        let donnees = t.0.join("data");
        let racine = t.1.join("data");
        fs::create_dir_all(&donnees).unwrap();
        fs::create_dir_all(t.0.join("dehors")).unwrap();
        assert!(verifier_donnees(&s(&donnees.join("materials/w/c.jpg")), &racine).is_ok());
        assert!(verifier_donnees(&s(&donnees), &racine).is_ok());
        assert!(verifier_donnees(&s(&donnees.join("..").join("dehors")), &racine).is_err());
        assert!(verifier_donnees(&s(&t.0.join("data2")), &racine).is_err());
        assert!(verifier_donnees(&s(&t.0.join("dehors/x")), &racine).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn liens_symboliques() {
        use std::os::unix::fs::symlink;
        let t = Tmp::new();
        let donnees = t.0.join("data");
        let racine = t.1.join("data");
        let dehors = t.0.join("dehors");
        fs::create_dir_all(&donnees).unwrap();
        fs::create_dir_all(&dehors).unwrap();
        fs::write(dehors.join("secret"), b"x").unwrap();
        symlink(&dehors, donnees.join("lien")).unwrap();
        symlink(dehors.join("absent"), donnees.join("casse")).unwrap();
        fs::create_dir_all(donnees.join("interne")).unwrap();
        symlink(donnees.join("interne"), donnees.join("lien_interne")).unwrap();
        // Lien qui sort : refusé, même pour un fichier pas encore créé derrière.
        assert!(verifier_donnees(&s(&donnees.join("lien/secret")), &racine).is_err());
        assert!(verifier_donnees(&s(&donnees.join("lien/nouveau.txt")), &racine).is_err());
        assert!(verifier_donnees(&s(&donnees.join("lien")), &racine).is_err());
        // Lien cassé : refusé (écrire à travers créerait un fichier dehors).
        assert!(verifier_donnees(&s(&donnees.join("casse")), &racine).is_err());
        // Lien qui reste dedans : accepté.
        assert!(verifier_donnees(&s(&donnees.join("lien_interne/f")), &racine).is_ok());
    }

    #[test]
    fn lecture_ecriture() {
        let t = Tmp::new();
        let donnees = t.0.join("data");
        let racine = t.1.join("data");
        let choisi = t.0.join("choisi");
        fs::create_dir_all(&donnees).unwrap();
        fs::create_dir_all(choisi.join("sous")).unwrap();
        fs::write(choisi.join("sous/a.jpg"), b"x").unwrap();
        fs::write(t.0.join("autre.txt"), b"x").unwrap();
        fs::write(t.0.join("fichier.zip"), b"x").unwrap();

        let mut lecture = HashSet::new();
        lecture.insert(t.1.join("choisi"));
        lecture.insert(t.1.join("fichier.zip"));
        assert!(verifier_lecture(&s(&choisi.join("sous/a.jpg")), &racine, &lecture).is_ok());
        assert!(verifier_lecture(&s(&choisi), &racine, &lecture).is_ok());
        assert!(verifier_lecture(&s(&t.0.join("fichier.zip")), &racine, &lecture).is_ok());
        assert!(verifier_lecture(&s(&donnees.join("library.json")), &racine, &lecture).is_ok());
        assert!(verifier_lecture(&s(&t.0.join("autre.txt")), &racine, &lecture).is_err());
        assert!(
            verifier_lecture(&s(&choisi.join("..").join("autre.txt")), &racine, &lecture).is_err()
        );

        let mut ecriture = HashSet::new();
        let cible = t.0.join("projet.meuble3d");
        ecriture.insert(canonicaliser_souple(&cible).unwrap());
        assert!(verifier_ecriture(&s(&cible), &racine, &ecriture).is_ok());
        assert!(verifier_ecriture(&s(&donnees.join("tmp/x")), &racine, &ecriture).is_ok());
        assert!(verifier_ecriture(&s(&t.0.join("autre.meuble3d")), &racine, &ecriture).is_err());
        // Un fichier lisible n'est pas pour autant inscriptible.
        assert!(verifier_ecriture(&s(&choisi.join("sous/a.jpg")), &racine, &ecriture).is_err());
    }

    #[test]
    fn redirections() {
        let base = url::Url::parse("https://ambientcg.com/get?file=x.zip").unwrap();
        let ok = |l: &str| verifier_redirection(&base, l);
        assert_eq!(
            ok("https://cdn.example.net/x.zip").unwrap().as_str(),
            "https://cdn.example.net/x.zip"
        );
        assert_eq!(
            ok("/files/x.zip").unwrap().as_str(),
            "https://ambientcg.com/files/x.zip"
        );
        assert!(ok("https://cdn.example.net:443/x").is_ok());
        assert!(ok("http://cdn.example.net/x.zip").is_err());
        assert!(ok("https://cdn.example.net:8443/x").is_err());
        assert!(ok("https://u:p@cdn.example.net/x").is_err());
        assert!(ok("https://127.0.0.1/x").is_err());
        assert!(ok("https://192.168.1.10/x").is_err());
        assert!(ok("https://2130706433/x").is_err());
        assert!(ok("https://0x7f.1/x").is_err());
        assert!(ok("https://[::1]/x").is_err());
        assert!(ok("https://localhost/x").is_err());
        assert!(ok("https://LocalHost./x").is_err());
        assert!(ok("https://admin.localhost/x").is_err());
        assert!(ok("file:///etc/passwd").is_err());
        assert!(ok("data:text/plain,x").is_err());
    }

    #[test]
    fn extension_pick_save() {
        let e = vec!["meuble3d".to_string()];
        let c = |p: &str, e: &[String]| completer_extension(Path::new(p), e);
        assert_eq!(c("/d/projet", &e), PathBuf::from("/d/projet.meuble3d"));
        assert_eq!(
            c("/d/projet.meuble3d", &e),
            PathBuf::from("/d/projet.meuble3d")
        );
        assert_eq!(
            c("/d/Projet.MEUBLE3D", &e),
            PathBuf::from("/d/Projet.MEUBLE3D")
        );
        assert_eq!(
            c("/d/projet.v2", &e),
            PathBuf::from("/d/projet.v2.meuble3d")
        );
        assert_eq!(c("/d/é t.é", &e), PathBuf::from("/d/é t.é.meuble3d"));
        assert_eq!(c("/d/projet", &[]), PathBuf::from("/d/projet"));
        let plusieurs = vec![".jpg".to_string(), "jpeg".to_string()];
        assert_eq!(c("/d/a.jpeg", &plusieurs), PathBuf::from("/d/a.jpeg"));
        assert_eq!(c("/d/a.png", &plusieurs), PathBuf::from("/d/a.png.jpg"));
    }

    #[test]
    fn ecriture_atomique() {
        let t = Tmp::new();
        let dest = t.1.join("projet.meuble3d");
        ecrire_atomique(&dest, b"v1", "projet").unwrap();
        assert_eq!(fs::read(&dest).unwrap(), b"v1");
        // Remplace un fichier existant.
        ecrire_atomique(&dest, b"version 2", "projet").unwrap();
        assert_eq!(fs::read(&dest).unwrap(), b"version 2");
        // Aucun temporaire ne reste.
        assert_eq!(fs::read_dir(&t.1).unwrap().count(), 1);
        // Échec (la destination est un dossier non vide) : temporaire supprimé.
        fs::create_dir_all(t.1.join("dossier/x")).unwrap();
        assert!(ecrire_atomique(&t.1.join("dossier"), b"x", "dossier").is_err());
        assert_eq!(fs::read_dir(&t.1).unwrap().count(), 2);
        // Dossier parent absent : erreur claire.
        let e = ecrire_atomique(&t.1.join("absent/f"), b"x", "f").unwrap_err();
        assert!(e.contains("temporaire"), "{e}");
    }

    #[cfg(unix)]
    #[test]
    fn ecriture_atomique_droits() {
        use std::os::unix::fs::PermissionsExt;
        let t = Tmp::new();
        let dest = t.1.join("prive.meuble3d");
        fs::write(&dest, b"v1").unwrap();
        fs::set_permissions(&dest, fs::Permissions::from_mode(0o640)).unwrap();
        ecrire_atomique(&dest, b"v2", "prive").unwrap();
        assert_eq!(fs::read(&dest).unwrap(), b"v2");
        let mode = fs::metadata(&dest).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o640);
    }

    #[test]
    fn ecriture_atomique_lecture_seule() {
        let t = Tmp::new();
        let dest = t.1.join("ro.meuble3d");
        fs::write(&dest, b"original").unwrap();
        let mut p = fs::metadata(&dest).unwrap().permissions();
        p.set_readonly(true);
        fs::set_permissions(&dest, p).unwrap();
        let e = ecrire_atomique(&dest, b"nouveau", "ro.meuble3d").unwrap_err();
        assert!(e.contains("lecture seule"), "{e}");
        assert_eq!(fs::read(&dest).unwrap(), b"original");
        // Aucun temporaire créé.
        assert_eq!(fs::read_dir(&t.1).unwrap().count(), 1);
        // Remise en écriture pour le nettoyage (Windows).
        let mut p = fs::metadata(&dest).unwrap().permissions();
        #[allow(clippy::permissions_set_readonly_false)]
        p.set_readonly(false);
        fs::set_permissions(&dest, p).unwrap();
    }

    #[test]
    fn confirmation_remplacement() {
        let t = Tmp::new();
        let e = vec!["meuble3d".to_string()];
        let choisi = t.0.join("Cuisine");
        let complete = completer_extension(&choisi, &e);
        // Le fichier complété n'existe pas : rien à confirmer.
        assert!(!remplacement_a_confirmer(&choisi, &complete));
        fs::write(&complete, b"ancien").unwrap();
        assert!(remplacement_a_confirmer(&choisi, &complete));
        // Extension tapée par l'utilisateur : le dialogue natif a déjà demandé.
        let tape = t.0.join("Cuisine.meuble3d");
        assert!(!remplacement_a_confirmer(
            &tape,
            &completer_extension(&tape, &e)
        ));
    }

    #[test]
    fn tailles_lisibles() {
        assert_eq!(taille_lisible(0), "0 octets");
        assert_eq!(taille_lisible(1023), "1023 octets");
        assert_eq!(taille_lisible(1024), "1 Kio");
        assert_eq!(taille_lisible(1536), "1,5 Kio");
        assert_eq!(taille_lisible(256 * 1024 * 1024), "256 Mio");
        assert_eq!(taille_lisible(LECTURE_MAX_OCTETS), "2 Gio");
        assert_eq!(taille_lisible(3_435_973_837), "3,2 Gio");
    }

    #[test]
    fn lecture_limitee() {
        let t = Tmp::new();
        let f = t.1.join("projet.meuble3d");
        fs::write(&f, vec![1u8; 5000]).unwrap();
        assert_eq!(lire_limite(&f, 5000, "p").unwrap().len(), 5000);
        assert_eq!(
            lire_limite(&f, LECTURE_MAX_OCTETS, "p").unwrap().len(),
            5000
        );
        let e = lire_limite(&f, 4096, "projet.meuble3d").unwrap_err();
        assert!(e.contains("trop volumineux"), "{e}");
        assert!(e.contains("4 Kio"), "{e}");
        assert!(e.contains("projet.meuble3d"), "{e}");
        // Fichier creux énorme : refusé sans être lu.
        let gros = t.1.join("gros.bin");
        let h = fs::File::create(&gros).unwrap();
        h.set_len(3 * 1024 * 1024 * 1024).unwrap();
        drop(h);
        let e = lire_limite(&gros, LECTURE_MAX_OCTETS, "gros.bin").unwrap_err();
        assert!(e.contains("3 Gio") && e.contains("maximum 2 Gio"), "{e}");
        assert!(lire_limite(&t.1, 10, "dossier")
            .unwrap_err()
            .contains("dossier"));
        assert!(lire_limite(&t.1.join("absent"), 10, "absent").is_err());
    }

    #[test]
    fn temporaires_uniques() {
        let t = Tmp::new();
        let mut noms = HashSet::new();
        for _ in 0..50 {
            let (p, _f) = creer_temporaire(&t.1, "Wood099_2K-JPG.zip").unwrap();
            let n = p.file_name().unwrap().to_string_lossy().into_owned();
            assert!(n.starts_with(".Wood099_2K-JPG.zip."), "{n}");
            assert!(n.ends_with(".part"), "{n}");
            assert!(noms.insert(n));
        }
        let long = "é".repeat(300);
        assert!(creer_temporaire(&t.1, &long).is_ok());
    }

    #[test]
    fn suppression_sans_suivre() {
        let t = Tmp::new();
        let donnees = t.0.join("data");
        let racine = t.1.join("data");
        fs::create_dir_all(donnees.join("d/sous")).unwrap();
        fs::write(donnees.join("d/sous/f"), b"x").unwrap();
        fs::write(donnees.join("f.txt"), b"x").unwrap();
        // Le dossier de données lui-même et ce qui en sort : refusés.
        assert!(chemin_sans_suivre(&s(&donnees), &racine).is_err());
        assert!(chemin_sans_suivre(&s(&donnees.join("..").join("data")), &racine).is_err());
        assert!(chemin_sans_suivre(&s(&donnees.join("d").join("..")), &racine).is_err());
        assert!(chemin_sans_suivre(&s(&t.0.join("autre")), &racine).is_err());
        assert!(chemin_sans_suivre("relatif", &racine).is_err());
        // Fichier, dossier récursif, absent.
        let c = chemin_sans_suivre(&s(&donnees.join("f.txt")), &racine).unwrap();
        supprimer_sans_suivre(&c, "f.txt").unwrap();
        assert!(!donnees.join("f.txt").exists());
        let c = chemin_sans_suivre(&s(&donnees.join("d")), &racine).unwrap();
        supprimer_sans_suivre(&c, "d").unwrap();
        assert!(!donnees.join("d").exists());
        supprimer_sans_suivre(&c, "d").unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn suppression_lien_symbolique() {
        use std::os::unix::fs::symlink;
        let t = Tmp::new();
        let donnees = t.0.join("data");
        let racine = t.1.join("data");
        fs::create_dir_all(donnees.join("interne")).unwrap();
        fs::write(donnees.join("interne/garde"), b"x").unwrap();
        fs::create_dir_all(t.0.join("dehors")).unwrap();
        fs::write(t.0.join("dehors/secret"), b"x").unwrap();
        symlink(donnees.join("interne"), donnees.join("lien_interne")).unwrap();
        symlink(t.0.join("dehors"), donnees.join("lien_dehors")).unwrap();
        symlink(t.0.join("absent"), donnees.join("casse")).unwrap();
        for nom in ["lien_interne", "lien_dehors", "casse"] {
            let c = chemin_sans_suivre(&s(&donnees.join(nom)), &racine).unwrap();
            supprimer_sans_suivre(&c, nom).unwrap();
            assert!(fs::symlink_metadata(donnees.join(nom)).is_err(), "{nom}");
        }
        // Les cibles sont intactes.
        assert!(donnees.join("interne/garde").exists());
        assert!(t.0.join("dehors/secret").exists());
        // Mais on ne traverse pas un lien qui sort pour supprimer derrière.
        symlink(t.0.join("dehors"), donnees.join("lien2")).unwrap();
        assert!(chemin_sans_suivre(&s(&donnees.join("lien2/secret")), &racine).is_err());
    }
}
