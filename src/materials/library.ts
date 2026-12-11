/**
 * Bibliothèque de matériaux (entrées/sorties) : `<AppData>/library.json` + `<AppData>/materials/<id>/…`.
 * Import : ZIP ambientCG (JSZip), dossier (jeu de cartes), image simple (teinte), téléchargement en ligne.
 *
 * Robustesse :
 * - les enregistrements de `library.json` sont mis en file (jamais deux écritures simultanées) ;
 * - un `library.json` illisible est copié sous `library.json.corrompu-<date>` avant toute réécriture
 *   (avertissement dans `warning`) ; si la copie échoue, la bibliothèque passe en lecture seule ;
 * - au démarrage, si `library.json` a été lu correctement : `tmp/` est vidé et les dossiers
 *   `materials/<id>` absents de la bibliothèque sont supprimés ;
 * - suppression d'un matériau : retiré de `library.json`, fichiers conservés jusqu'au prochain
 *   démarrage, ce qui permet de le restaurer (annuler) ;
 * - ZIP : tailles décompressées vérifiées avant décompression, seules les images sont lues ;
 * - téléchargements : un seul à la fois par asset, destination unique, annulables.
 */
import JSZip from 'jszip';
import { newId, type LibraryMaterial, type MaterialMaps } from '../core/model';
import {
  baseName, detectMaps, isImageFile, materialNameFromZip, materialNameOfImage, safeFileName, type AssetDownload,
} from '../core/ambientcg';
import { clampScale, corruptBackupName, planImport, readLibrary, serializeLibrary } from '../core/library';
import { declaredSize, readLimited } from '../core/projectZip';
import { platform, type PickedFile, type Platform } from '../platform';
import { makeThumbnail } from './thumbnail';
import { checkImageDimensions } from '../core/imageSize';

export type LibraryPatch = Partial<Pick<LibraryMaterial, 'name' | 'scaleMm' | 'grainRotation'>>;

interface InFile {
  name: string;
  /** Taille (décompressée) annoncée, si connue avant lecture. */
  size?: number;
  data: () => Promise<Uint8Array>;
}

/** Nom réservé de la vignette dans le dossier d'un matériau (jamais utilisé par une carte). */
export const THUMB_FILE = '__thumb.png';
const MAX_ZIP_ENTRIES = 2000;
/** Taille maximale d'une carte (décompressée). */
export const MAX_MAP_BYTES = 256 * 1024 * 1024;
/** Taille totale maximale des cartes d'un matériau (décompressées). */
export const MAX_MATERIAL_BYTES = 768 * 1024 * 1024;
/** Taille maximale d'un ZIP téléchargé (relu en entier en mémoire). */
export const MAX_ONLINE_ZIP_BYTES = 800 * 1024 * 1024;
/** Extensions lues lors d'un import (fichiers ou dossier). */
export const IMPORT_EXTENSIONS = ['zip', 'jpg', 'jpeg', 'png'];

/** Téléchargement en ligne en cours. */
export interface DownloadState {
  assetId: string;
  name: string;
  url: string;
  attribute: string;
  received: number;
  total: number | null;
  /** download : réception ; import : décompression et copie des cartes (non annulable). */
  phase: 'download' | 'import';
  cancelled: boolean;
}

const mib = (n: number) => `${Math.round(n / 1024 / 1024)} Mio`;

export class MaterialLibrary {
  materials: LibraryMaterial[] = [];
  /** Avertissement à montrer à l'utilisateur (library.json illisible…), ou null. */
  warning: string | null = null;
  /** Téléchargements en cours, par assetId. */
  readonly downloads = new Map<string, DownloadState>();
  private root = '';
  private thumbUrls = new Map<string, Promise<string | null>>();
  private listeners: Array<() => void> = [];
  private downloadListeners = new Set<() => void>();
  private ready: Promise<void> | null = null;
  /** File des enregistrements de library.json. */
  private saving: Promise<unknown> = Promise.resolve();
  /** Raison du refus d'écrire library.json (fichier illisible non sauvegardé), ou null. */
  private readOnlyReason: string | null = null;
  /** Matériaux supprimés pendant la session (fichiers encore présents) : restaurables. */
  private removed = new Map<string, { material: LibraryMaterial; index: number }>();

  constructor(readonly pf: Platform = platform()) {}

  /** Charge `library.json` (appelé une fois au démarrage). */
  load(): Promise<void> {
    this.ready ??= (async () => {
      this.root = await this.pf.appDataDir();
      let rootEntries: { name: string; is_dir: boolean }[] | null = null;
      try {
        rootEntries = await this.pf.listDir(this.root);
      } catch {
        rootEntries = null;
      }
      let bytes: Uint8Array | null = null;
      let readError: unknown = null;
      try {
        bytes = await this.pf.readFile(this.libraryPath());
      } catch (e) {
        readError = e;
      }
      let loadedOk = false;
      if (bytes) {
        const r = readLibrary(new TextDecoder().decode(bytes));
        if (r.ok) {
          this.materials = r.materials;
          loadedOk = true;
        } else {
          this.materials = [];
          await this.quarantine(bytes);
        }
      } else if (rootEntries?.some((e) => e.name === 'library.json')) {
        // Le fichier existe mais n'a pas pu être lu (droits, verrou) : ne jamais l'écraser.
        this.materials = [];
        this.readOnlyReason = 'La bibliothèque de matériaux (library.json) n\'a pas pu être lue : les modifications ne sont pas enregistrées pour ne pas l\'écraser.';
        this.warning = `${this.readOnlyReason} (${readError instanceof Error ? readError.message : String(readError)})`;
      } else {
        this.materials = []; // première utilisation
      }
      if (loadedOk) {
        const keepOrphans = !!rootEntries?.some((e) => e.name.startsWith('library.json.corrompu-'));
        await this.purge(keepOrphans);
      }
      this.emit();
    })();
    return this.ready;
  }

  onChange(fn: () => void): void {
    this.listeners.push(fn);
  }

  /** Abonnement aux changements des téléchargements en cours ; renvoie la fonction de désabonnement. */
  onDownloads(fn: () => void): () => void {
    this.downloadListeners.add(fn);
    return () => this.downloadListeners.delete(fn);
  }

  get(id: string | null | undefined): LibraryMaterial | undefined {
    return id ? this.materials.find((m) => m.id === id) : undefined;
  }

  findByAsset(assetId: string): LibraryMaterial | undefined {
    return this.materials.find((m) => m.assetId === assetId);
  }

  dir(id: string): string {
    return this.pf.join(this.root, 'materials', id);
  }

  readFile(id: string, file: string): Promise<Uint8Array> {
    return this.pf.readFile(this.pf.join(this.dir(id), file));
  }

  /** URL blob de la vignette (mise en cache), ou null. */
  thumbUrl(id: string): Promise<string | null> {
    const m = this.get(id);
    if (!m?.thumb) return Promise.resolve(null);
    let p = this.thumbUrls.get(id);
    if (!p) {
      p = this.readFile(id, m.thumb)
        .then((bytes) => URL.createObjectURL(new Blob([bytes.slice().buffer as ArrayBuffer], { type: 'image/png' })))
        .catch(() => null);
      this.thumbUrls.set(id, p);
    }
    return p;
  }

  async update(id: string, patch: LibraryPatch): Promise<void> {
    const m = this.get(id);
    if (!m) return;
    if (patch.name !== undefined && patch.name.trim()) m.name = patch.name.trim();
    if (patch.scaleMm !== undefined) m.scaleMm = clampScale(patch.scaleMm);
    if (patch.grainRotation !== undefined) m.grainRotation = patch.grainRotation === 90 ? 90 : 0;
    this.emit(); // interface et scène d'abord, puis enregistrement
    await this.save();
  }

  /**
   * Retire un matériau de la bibliothèque. Ses fichiers restent sur le disque jusqu'au prochain
   * démarrage (purge des dossiers orphelins) : `restore` peut l'y remettre.
   */
  async remove(id: string): Promise<void> {
    const i = this.materials.findIndex((m) => m.id === id);
    if (i < 0) return;
    const [m] = this.materials.splice(i, 1);
    this.removed.set(id, { material: m, index: i });
    this.emit();
    try {
      await this.save();
    } catch (e) {
      this.removed.delete(id);
      if (!this.get(id)) this.materials.splice(Math.min(i, this.materials.length), 0, m);
      this.emit();
      throw e;
    }
  }

  /** Le matériau a-t-il été supprimé pendant cette session (donc restaurable) ? */
  isRemoved(id: string): boolean {
    return this.removed.has(id) && !this.get(id);
  }

  /** Remet dans la bibliothèque des matériaux supprimés pendant la session ; renvoie ceux restaurés. */
  async restore(ids: Iterable<string>): Promise<LibraryMaterial[]> {
    const back: LibraryMaterial[] = [];
    for (const id of ids) {
      const r = this.removed.get(id);
      if (!r || this.get(id)) continue;
      this.materials.splice(Math.min(r.index, this.materials.length), 0, r.material);
      this.removed.delete(id);
      back.push(r.material);
    }
    if (back.length === 0) return back;
    this.emit();
    await this.save();
    return back;
  }

  /**
   * Ajoute des matériaux venant d'un fichier projet (id déjà décidé par planMaterialMerge, fichiers
   * déjà validés). Écrit les fichiers dans `materials/<id>/`, crée la vignette si elle manque,
   * puis enregistre la bibliothèque une seule fois. En cas d'erreur, rien n'est ajouté.
   */
  async addFromProject(items: { material: LibraryMaterial; files: Map<string, Uint8Array> }[]): Promise<void> {
    await this.load();
    if (items.length === 0) return;
    const added: LibraryMaterial[] = [];
    try {
      for (const { material, files } of items) {
        if (this.get(material.id)) throw new Error(`Identifiant de matériau déjà utilisé : ${material.id}`);
        const m: LibraryMaterial = JSON.parse(JSON.stringify(material)) as LibraryMaterial;
        const dir = this.dir(m.id);
        // Même identifiant qu'un matériau supprimé pendant la session : on repart d'un dossier vide.
        if (this.removed.delete(m.id)) await this.pf.removePath(dir).catch(() => {});
        await this.pf.makeDir(dir);
        added.push(m);
        for (const [file, data] of files) await this.pf.writeFile(this.pf.join(dir, file), data);
        if (!m.thumb && m.maps.color && files.has(m.maps.color) && !files.has(THUMB_FILE)) {
          try {
            const thumb = await makeThumbnail(files.get(m.maps.color)!, m.maps.color);
            await this.pf.writeFile(this.pf.join(dir, THUMB_FILE), thumb.png);
            m.thumb = THUMB_FILE;
            m.tint ??= thumb.tint;
          } catch (e) {
            console.warn('Vignette impossible :', e);
          }
        }
      }
      this.materials.push(...added);
      await this.save();
    } catch (e) {
      this.materials = this.materials.filter((m) => !added.includes(m));
      for (const m of added) this.pf.removePath(this.dir(m.id)).catch(() => {});
      throw e;
    }
    this.emit();
  }

  // ---------------------------------------------------------------- import

  /**
   * Importe des fichiers choisis (ZIP, jeux de cartes, images simples). Renvoie les matériaux créés.
   * Si un matériau échoue après d'autres réussis, l'erreur indique ceux déjà importés.
   */
  async importPicked(files: PickedFile[]): Promise<LibraryMaterial[]> {
    await this.load();
    const byName = new Map(files.map((f) => [f.name, f]));
    const plans = planImport(files.map((f) => f.name));
    if (plans.length === 0) throw new Error('Aucun fichier pris en charge (ZIP, JPG ou PNG).');
    const out: LibraryMaterial[] = [];
    for (const plan of plans) {
      try {
        if (plan.kind === 'zip') {
          out.push(await this.importZip(plan.file, byName.get(plan.file)!.data));
        } else if (plan.kind === 'maps') {
          const inFiles = plan.files.map((n) => ({ name: n, size: byName.get(n)!.data.length, data: async () => byName.get(n)!.data }));
          const det = detectMaps(plan.files);
          const name = materialNameOfImage(det.maps.color ?? plan.files[0]);
          out.push(await this.createFromFiles(name, inFiles, 'ambientcg'));
        } else {
          const f = byName.get(plan.file)!;
          out.push(await this.importImage(f.name, f.data));
        }
      } catch (e) {
        if (out.length === 0) throw e;
        const msg = e instanceof Error ? e.message : String(e);
        throw new Error(`${msg} (déjà importé(s) : ${out.map((m) => `« ${m.name} »`).join(', ')})`);
      }
    }
    return out;
  }

  /** Importe un ZIP ambientCG. */
  async importZip(fileName: string, bytes: Uint8Array, extra: { source?: 'ambientcg' | 'online'; assetId?: string; name?: string } = {}): Promise<LibraryMaterial> {
    await this.load();
    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(bytes);
    } catch {
      throw new Error(`« ${baseName(fileName)} » n'est pas une archive ZIP valide.`);
    }
    const entries: InFile[] = [];
    zip.forEach((path, entry) => {
      // Seules les images sont lues (pas de .exr, .blend, .usdc…) ; tailles vérifiées avant décompression.
      if (entry.dir || !isImageFile(baseName(path)) || entries.length >= MAX_ZIP_ENTRIES) return;
      entries.push({ name: path, size: declaredSize(entry), data: () => readLimited(entry, MAX_MAP_BYTES, baseName(path)) });
    });
    const name = extra.name ?? materialNameFromZip(fileName);
    const assetId = extra.assetId ?? (/^[A-Za-z]+\d{3,}$/.test(name) ? name : undefined);
    return this.createFromFiles(name, entries, extra.source ?? 'ambientcg', assetId);
  }

  /** Image simple : matériau « teinte » (couleur seule). */
  async importImage(fileName: string, bytes: Uint8Array): Promise<LibraryMaterial> {
    await this.load();
    const name = baseName(fileName).replace(/\.[^.]+$/, '') || 'Teinte';
    return this.createFromFiles(name, [{ name: fileName, size: bytes.length, data: async () => bytes }], 'image', undefined, true);
  }

  /**
   * Télécharge un ZIP ambientCG (dossier de données, en flux) puis l'importe. Un seul téléchargement
   * par asset à la fois ; annulable par `cancelDownload(assetId)` (rejet « Téléchargement annulé »).
   */
  async importOnline(asset: { assetId: string; name: string }, dl: AssetDownload, onProgress?: (received: number, total: number | null) => void): Promise<LibraryMaterial> {
    await this.load();
    if (this.downloads.has(asset.assetId)) throw new Error(`« ${asset.name} » est déjà en cours de téléchargement.`);
    if (dl.size !== null && dl.size > MAX_ONLINE_ZIP_BYTES) {
      throw new Error(`Archive trop volumineuse (${mib(dl.size)}, maximum ${mib(MAX_ONLINE_ZIP_BYTES)}) : choisissez une résolution plus petite.`);
    }
    const state: DownloadState = {
      assetId: asset.assetId, name: asset.name, url: dl.url, attribute: dl.attribute,
      received: 0, total: dl.size, phase: 'download', cancelled: false,
    };
    this.downloads.set(asset.assetId, state);
    this.emitDownloads();
    const tmpDir = this.pf.join(this.root, 'tmp');
    // Destination unique : deux téléchargements ne partagent jamais le même fichier.
    const dest = this.pf.join(tmpDir, `${newId('dl')}-${safeFileName(dl.fileName || `${asset.assetId}.zip`)}`);
    try {
      await this.pf.makeDir(tmpDir);
      const n = await this.pf.downloadToFile(dl.url, dest, (r, t) => {
        state.received = r;
        state.total = t ?? dl.size;
        onProgress?.(r, state.total);
        this.emitDownloads();
      });
      if (n > MAX_ONLINE_ZIP_BYTES) throw new Error(`Archive trop volumineuse (${mib(n)}, maximum ${mib(MAX_ONLINE_ZIP_BYTES)}).`);
      state.phase = 'import';
      this.emitDownloads();
      const bytes = await this.pf.readFile(dest);
      return await this.importZip(dl.fileName, bytes, { source: 'online', assetId: asset.assetId, name: asset.name });
    } finally {
      this.downloads.delete(asset.assetId);
      this.emitDownloads();
      this.pf.removePath(dest).catch(() => {});
    }
  }

  /** Annule le téléchargement en cours d'un asset (sans effet pendant la phase d'import). */
  async cancelDownload(assetId: string): Promise<void> {
    const s = this.downloads.get(assetId);
    if (!s || s.phase !== 'download') return;
    s.cancelled = true;
    this.emitDownloads();
    await this.pf.cancelDownload(s.url);
  }

  private async createFromFiles(name: string, files: InFile[], source: LibraryMaterial['source'], assetId?: string, singleImage = false): Promise<LibraryMaterial> {
    const names = files.map((f) => f.name);
    const det = singleImage ? { maps: { color: names[0] } as MaterialMaps, normalDX: false, preview: names[0] } : detectMaps(names);
    if (!det.maps.color) {
      throw new Error(`Aucune carte de couleur (_Color) trouvée dans « ${name} ». Fichiers : ${names.slice(0, 6).map(baseName).join(', ')}${names.length > 6 ? '…' : ''}`);
    }
    const byName = new Map(files.map((f) => [f.name, f]));
    // Displacement : inutile sur un pavé de 24 sommets ; non copié (gain de place).
    const wanted = (Object.entries(det.maps) as [keyof MaterialMaps, string][]).filter(([kind]) => kind !== 'displacement');
    // Tailles vérifiées AVANT toute décompression ou lecture.
    const needed = new Set([...wanted.map(([, f]) => f), det.preview ?? det.maps.color]);
    let total = 0;
    for (const f of needed) {
      const size = byName.get(f)?.size ?? 0;
      if (size > MAX_MAP_BYTES) throw new Error(`Fichier trop volumineux : ${baseName(f)} (${mib(size)}, maximum ${mib(MAX_MAP_BYTES)}).`);
      total += size;
    }
    if (total > MAX_MATERIAL_BYTES) throw new Error(`Matériau « ${name} » trop volumineux une fois décompressé (${mib(total)}, maximum ${mib(MAX_MATERIAL_BYTES)}).`);

    const id = newId('m');
    const dir = this.dir(id);
    await this.pf.makeDir(dir);
    const maps: MaterialMaps = {};
    // La vignette a un nom réservé : aucune carte ne peut l'écraser.
    const used = new Set<string>([THUMB_FILE.toLowerCase()]);
    const cache = new Map<string, Uint8Array>();
    const read = async (n: string) => {
      let d = cache.get(n);
      if (!d) {
        d = await byName.get(n)!.data();
        if (d.length > MAX_MAP_BYTES) throw new Error(`Fichier trop volumineux : ${baseName(n)}`);
        // Dimensions vérifiées sur l'en-tête, avant tout décodage (vignette, texture).
        const bad = checkImageDimensions(d, baseName(n));
        if (bad) throw new Error(bad);
        cache.set(n, d);
      }
      return d;
    };
    let m: LibraryMaterial | null = null;
    try {
      for (const [kind, file] of wanted) {
        let target = safeFileName(file);
        if (used.has(target.toLowerCase())) target = safeFileName(`${kind}_${target}`);
        used.add(target.toLowerCase());
        await this.pf.writeFile(this.pf.join(dir, target), await read(file));
        maps[kind] = target;
      }
      m = { id, name, maps, normalDX: det.normalDX, scaleMm: 1000, grainRotation: 0, source };
      if (assetId) m.assetId = assetId;
      const previewName = det.preview ?? det.maps.color;
      try {
        const thumb = await makeThumbnail(await read(previewName), previewName);
        await this.pf.writeFile(this.pf.join(dir, THUMB_FILE), thumb.png);
        m.thumb = THUMB_FILE;
        m.tint = thumb.tint;
      } catch (e) {
        console.warn('Vignette impossible :', e);
      }
      this.materials.push(m);
      await this.save();
      this.emit();
      return m;
    } catch (e) {
      // Retrait par identifiant (jamais pop() : un import concurrent a pu s'ajouter entre-temps).
      const k = m ? this.materials.indexOf(m) : -1;
      if (k >= 0) this.materials.splice(k, 1);
      this.pf.removePath(dir).catch(() => {});
      throw e;
    }
  }

  private libraryPath(): string {
    return this.pf.join(this.root, 'library.json');
  }

  /** Enregistrement mis en file : chaque écriture part de l'état courant, l'une après l'autre. */
  private save(): Promise<void> {
    const run = this.saving.then(async () => {
      if (this.readOnlyReason) throw new Error(this.readOnlyReason);
      await this.pf.writeFile(this.libraryPath(), new TextEncoder().encode(serializeLibrary(this.materials)));
    });
    this.saving = run.catch(() => {});
    return run;
  }

  /** library.json illisible : copie de secours avant toute réécriture, avertissement. */
  private async quarantine(bytes: Uint8Array): Promise<void> {
    const name = corruptBackupName(new Date());
    try {
      await this.pf.writeFile(this.pf.join(this.root, name), bytes);
      this.warning = `La bibliothèque de matériaux (library.json) était illisible. Elle a été mise de côté sous « ${name} » `
        + 'et une bibliothèque vide a été créée. Les textures des anciens matériaux restent dans le dossier « materials ».';
    } catch (e) {
      this.readOnlyReason = 'La bibliothèque de matériaux (library.json) est illisible et sa copie de secours a échoué : '
        + 'les modifications de la bibliothèque ne sont pas enregistrées pour ne pas l\'écraser.';
      this.warning = `${this.readOnlyReason} (${e instanceof Error ? e.message : String(e)})`;
    }
  }

  /** Nettoyage au démarrage (library.json lu correctement) : tmp/ et dossiers orphelins. */
  private async purge(keepOrphans: boolean): Promise<void> {
    try {
      await this.pf.removePath(this.pf.join(this.root, 'tmp'));
    } catch (e) {
      console.warn('Nettoyage de tmp impossible :', e);
    }
    if (keepOrphans) return; // une copie de secours existe : les textures peuvent servir à la récupérer
    let entries: { name: string; is_dir: boolean }[];
    try {
      entries = await this.pf.listDir(this.pf.join(this.root, 'materials'));
    } catch {
      return;
    }
    const known = new Set(this.materials.map((m) => m.id));
    for (const e of entries) {
      if (!e.is_dir || known.has(e.name) || !/^[A-Za-z0-9_-]{1,64}$/.test(e.name)) continue;
      try {
        await this.pf.removePath(this.dir(e.name));
      } catch (err) {
        console.warn('Suppression d\'un dossier de matériau orphelin impossible :', err);
      }
    }
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  private emitDownloads(): void {
    for (const fn of this.downloadListeners) fn();
  }
}
