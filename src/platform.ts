/**
 * Pont plateforme (CONTRAT v2, voir docs/ARCHITECTURE.md) : une seule interface, deux implémentations.
 * - Tauri (si `window.__TAURI_INTERNALS__`) : commandes Rust de src-tauri/src/lib.rs. Les dialogues
 *   sont ouverts côté Rust (`pick_open`, `pick_save`) : le JS ne lit/écrit que le dossier de données
 *   et les chemins choisis par l'utilisateur.
 * - Navigateur (dev, captures Chrome) : <input type=file>, téléchargement par lien,
 *   système de fichiers virtuel dans IndexedDB pour la bibliothèque de matériaux.
 */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

export interface DirEntry {
  name: string;
  is_dir: boolean;
}

export interface FileFilter {
  name: string;
  extensions: string[];
}

/** Fichier choisi par l'utilisateur, déjà lu. */
export interface PickedFile {
  name: string;
  /** Chemin absolu (Tauri uniquement). */
  path?: string;
  data: Uint8Array;
  /** Extension non prise en charge par les filtres : fichier non lu (`data` vide). */
  unread?: boolean;
}

export interface PickOptions {
  title?: string;
  filters?: FileFilter[];
  multiple?: boolean;
  allowWrite?: boolean;
  /** Taille maximale de chaque fichier lu (refus explicite au-delà, avant lecture complète). */
  maxBytes?: number;
}

/** Message d'un fichier refusé car trop volumineux. */
export function tooBigMessage(name: string, size: number, max: number): string {
  const mib = (n: number) => `${Math.round(n / 1024 / 1024)} Mio`;
  return `Fichier « ${name} » trop volumineux (${mib(size)}, maximum ${mib(max)}).`;
}

/** Message d'erreur d'un téléchargement annulé (identique côté Rust). */
export const DOWNLOAD_CANCELLED = 'Téléchargement annulé';

export function isCancelled(e: unknown): boolean {
  return String(e instanceof Error ? e.message : e).includes(DOWNLOAD_CANCELLED);
}

/** Le nom de fichier a-t-il une des extensions (sans point, insensible à la casse) ? */
export function hasExtension(name: string, extensions: readonly string[]): boolean {
  const m = /\.([^.\\/]+)$/.exec(name);
  return !!m && extensions.some((e) => e.toLowerCase() === m[1].toLowerCase());
}

function filterExtensions(filters: FileFilter[] | undefined): string[] | null {
  const ext = (filters ?? []).flatMap((f) => f.extensions);
  return ext.length && !ext.includes('*') ? ext : null;
}

export interface Platform {
  readonly kind: 'tauri' | 'browser';
  /** Lit un fichier ; `maxBytes` : refus (erreur) si le fichier est plus gros, sans le lire. */
  readFile(path: string, maxBytes?: number): Promise<Uint8Array>;
  writeFile(path: string, data: Uint8Array): Promise<void>;
  listDir(path: string): Promise<DirEntry[]>;
  makeDir(path: string): Promise<void>;
  removePath(path: string): Promise<void>;
  appDataDir(): Promise<string>;
  /** GET https (JSON de l'API, vignettes). Navigateur : soumis au CORS. */
  httpGet(url: string): Promise<Uint8Array>;
  /** Télécharge `url` dans `destPath` (dossier de données) en flux ; renvoie le nombre d'octets. */
  downloadToFile(url: string, destPath: string, onProgress?: (received: number, total: number | null) => void): Promise<number>;
  /** Annule le téléchargement en cours de `url` (downloadToFile rejette avec « Téléchargement annulé »). */
  cancelDownload(url: string): Promise<void>;
  /**
   * Ouvre un sélecteur de fichiers et renvoie leur contenu ([] si annulé). Avec des filtres, les
   * fichiers d'une autre extension ne sont pas lus (`unread`, `data` vide). `allowWrite` : le fichier choisi
   * devient aussi inscriptible (Tauri : Ouvrir puis Enregistrer sur le même projet).
   */
  pickFiles(opts?: PickOptions): Promise<PickedFile[]>;
  /**
   * Ouvre un sélecteur de dossier et renvoie les fichiers qu'il contient (non récursif, [] si annulé).
   * `extensions` : seuls ces fichiers sont lus ; un fichier illisible est ignoré.
   */
  pickDirectory(opts?: { title?: string; extensions?: string[]; maxBytes?: number }): Promise<PickedFile[]>;
  /** Signale des modifications non enregistrées (protection de la fermeture de la fenêtre). */
  setDirty(dirty: boolean): void;
  /** Fermeture de la fenêtre demandée alors que le projet est modifié. */
  onCloseRequested(fn: () => void): void;
  /** Ferme la fenêtre sans redemander. */
  confirmClose(): Promise<void>;
  /** Enregistre des données : dialogue « Enregistrer sous » (Tauri) ou téléchargement (navigateur). Renvoie le chemin/nom, ou null si annulé. */
  saveFile(defaultName: string, data: Uint8Array, filters?: FileFilter[]): Promise<string | null>;
  /** Concatène des segments de chemin avec le séparateur de la plateforme. */
  join(...parts: string[]): string;
}

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

export function isTauri(): boolean {
  return typeof window !== 'undefined' && !!window.__TAURI_INTERNALS__;
}

function toBytes(v: unknown): Uint8Array {
  if (v instanceof Uint8Array) return v;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  if (Array.isArray(v)) return Uint8Array.from(v as number[]);
  throw new Error('Réponse binaire inattendue.');
}

function baseName(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

// ---------------------------------------------------------------- Tauri

class TauriPlatform implements Platform {
  readonly kind = 'tauri' as const;
  private sep = '/';

  async readFile(path: string, maxBytes?: number): Promise<Uint8Array> {
    // Plafond vérifié côté Rust (taille du fichier) avant lecture ; 2 Gio au plus dans tous les cas.
    return toBytes(await invoke('read_file', maxBytes ? { path, maxBytes: Math.floor(maxBytes) } : { path }));
  }
  async writeFile(path: string, data: Uint8Array): Promise<void> {
    await invoke('write_file', data, { headers: { 'x-path': encodeURIComponent(path) } });
  }
  listDir(path: string): Promise<DirEntry[]> {
    return invoke<DirEntry[]>('list_dir', { path });
  }
  async makeDir(path: string): Promise<void> {
    await invoke('make_dir', { path });
  }
  async removePath(path: string): Promise<void> {
    await invoke('remove_path', { path });
  }
  async appDataDir(): Promise<string> {
    const dir = await invoke<string>('app_data_dir');
    if (dir.includes('\\')) this.sep = '\\';
    return dir;
  }
  async httpGet(url: string): Promise<Uint8Array> {
    return toBytes(await invoke('http_get', { url }));
  }
  async downloadToFile(url: string, destPath: string, onProgress?: (received: number, total: number | null) => void): Promise<number> {
    const stop = onProgress
      ? await listen<{ url: string; received: number; total: number | null }>('download-progress', (e) => {
        if (e.payload.url === url) onProgress(e.payload.received, e.payload.total ?? null);
      })
      : null;
    try {
      return await invoke<number>('download_to_file', { url, destPath });
    } finally {
      stop?.();
    }
  }
  async cancelDownload(url: string): Promise<void> {
    await invoke<boolean>('cancel_download', { url });
  }
  async pickFiles(opts: PickOptions = {}): Promise<PickedFile[]> {
    const paths = await invoke<string[]>('pick_open', {
      kind: 'files', multiple: !!opts.multiple, allowWrite: !!opts.allowWrite, filters: opts.filters ?? [],
    });
    if (paths.some((p) => p.includes('\\'))) this.sep = '\\';
    const ext = filterExtensions(opts.filters);
    return Promise.all(paths.map(async (p): Promise<PickedFile> => (ext && !hasExtension(baseName(p), ext)
      ? { name: baseName(p), path: p, data: new Uint8Array(), unread: true }
      : { name: baseName(p), path: p, data: await this.readFile(p, opts.maxBytes) })));
  }
  async pickDirectory(opts: { extensions?: string[]; maxBytes?: number } = {}): Promise<PickedFile[]> {
    const [dir] = await invoke<string[]>('pick_open', { kind: 'folder', multiple: false, filters: [] });
    if (!dir) return [];
    if (dir.includes('\\')) this.sep = '\\';
    const entries = await this.listDir(dir);
    const files = entries.filter((e) => !e.is_dir && (!opts.extensions || hasExtension(e.name, opts.extensions)));
    const read = await Promise.allSettled(files.map(async (e) => {
      const p = this.join(dir, e.name);
      return { name: e.name, path: p, data: await this.readFile(p, opts.maxBytes) };
    }));
    for (const r of read) if (r.status === 'rejected') console.warn('Fichier du dossier ignoré :', r.reason);
    return read.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
  }
  setDirty(dirty: boolean): void {
    invoke('set_dirty', { dirty }).catch((e) => console.warn('set_dirty :', e));
  }
  onCloseRequested(fn: () => void): void {
    listen('close-requested', () => fn()).catch((e) => console.warn('close-requested :', e));
  }
  async confirmClose(): Promise<void> {
    await invoke('confirm_close');
  }
  async saveFile(defaultName: string, data: Uint8Array, filters?: FileFilter[]): Promise<string | null> {
    const path = await invoke<string | null>('pick_save', { defaultName, filters: filters ?? [] });
    if (!path) return null;
    await this.writeFile(path, data);
    return path;
  }
  join(...parts: string[]): string {
    return parts
      .filter((p) => p !== '')
      .map((p, i) => (i === 0 ? p.replace(/[\\/]+$/, '') : p.replace(/^[\\/]+|[\\/]+$/g, '')))
      .join(this.sep);
  }
}

// ---------------------------------------------------------------- Navigateur

const DB_NAME = 'meuble3d-fs';
const STORE = 'files';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { dbPromise = null; reject(req.error); };
  });
  return dbPromise;
}

function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return openDb().then((db) => new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    req.onsuccess = () => resolve(req.result as T);
    req.onerror = () => reject(req.error);
  }));
}

function pickWithInput(opts: { accept?: string; multiple?: boolean; directory?: boolean }): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    if (opts.accept) input.accept = opts.accept;
    input.multiple = !!opts.multiple;
    if (opts.directory) input.setAttribute('webkitdirectory', '');
    input.style.display = 'none';
    document.body.appendChild(input);
    input.addEventListener('change', () => {
      resolve(Array.from(input.files ?? []));
      input.remove();
    });
    input.addEventListener('cancel', () => {
      resolve([]);
      input.remove();
    });
    input.click();
  });
}

class BrowserPlatform implements Platform {
  readonly kind = 'browser' as const;
  private aborts = new Map<string, AbortController>();
  private dirty = false;
  private closeHandlers: Array<() => void> = [];

  // « beforeunload » posé par l'éditeur (projet modifié, hors navigateur automatisé) ; la croix de la
  // fenêtre Tauri est émulée par requestClose().

  private norm(path: string): string {
    return path.replace(/\\/g, '/').replace(/\/+$/, '');
  }
  async readFile(path: string, maxBytes?: number): Promise<Uint8Array> {
    const v = await idb<unknown>('readonly', (s) => s.get(this.norm(path)));
    if (v === undefined) throw new Error(`Fichier introuvable : ${path}`);
    const b = toBytes(v);
    if (maxBytes && b.length > maxBytes) throw new Error(tooBigMessage(baseName(path), b.length, maxBytes));
    return b;
  }
  async writeFile(path: string, data: Uint8Array): Promise<void> {
    await idb('readwrite', (s) => s.put(data.slice(), this.norm(path)));
  }
  async listDir(path: string): Promise<DirEntry[]> {
    const prefix = this.norm(path) + '/';
    const keys = await idb<IDBValidKey[]>('readonly', (s) => s.getAllKeys());
    const out = new Map<string, boolean>();
    for (const k of keys) {
      const key = String(k);
      if (!key.startsWith(prefix)) continue;
      const rest = key.slice(prefix.length);
      const slash = rest.indexOf('/');
      if (slash === -1) out.set(rest, out.get(rest) ?? false);
      else out.set(rest.slice(0, slash), true);
    }
    return [...out].map(([name, is_dir]) => ({ name, is_dir }));
  }
  async makeDir(): Promise<void> {
    // Dossiers implicites dans le stockage clé/valeur.
  }
  async removePath(path: string): Promise<void> {
    const p = this.norm(path);
    const keys = await idb<IDBValidKey[]>('readonly', (s) => s.getAllKeys());
    for (const k of keys) {
      const key = String(k);
      if (key === p || key.startsWith(p + '/')) await idb('readwrite', (s) => s.delete(key));
    }
  }
  async appDataDir(): Promise<string> {
    return '/appdata';
  }
  async httpGet(url: string): Promise<Uint8Array> {
    // Sans le proxy Rust, soumis au CORS : échoue en général dans le navigateur.
    const res = await this.fetchOrExplain(url);
    return new Uint8Array(await res.arrayBuffer());
  }
  async downloadToFile(url: string, destPath: string, onProgress?: (received: number, total: number | null) => void): Promise<number> {
    const ctrl = new AbortController();
    this.aborts.set(url, ctrl);
    try {
      return await this.download(url, destPath, ctrl.signal, onProgress);
    } catch (e) {
      if (ctrl.signal.aborted) throw new Error(DOWNLOAD_CANCELLED);
      throw e;
    } finally {
      if (this.aborts.get(url) === ctrl) this.aborts.delete(url);
    }
  }
  async cancelDownload(url: string): Promise<void> {
    this.aborts.get(url)?.abort();
  }
  setDirty(dirty: boolean): void {
    this.dirty = dirty;
  }
  onCloseRequested(fn: () => void): void {
    this.closeHandlers.push(fn);
  }
  /** Émulation (tests) de la croix de la fenêtre : demande confirmation si le projet est modifié. */
  requestClose(): void {
    if (!this.dirty) { void this.confirmClose(); return; }
    for (const fn of this.closeHandlers) fn();
  }
  async confirmClose(): Promise<void> {
    this.dirty = false;
    window.dispatchEvent(new CustomEvent('meuble3d-window-closed'));
  }
  private async download(url: string, destPath: string, signal: AbortSignal, onProgress?: (received: number, total: number | null) => void): Promise<number> {
    const res = await this.fetchOrExplain(url, signal);
    const len = Number(res.headers.get('content-length'));
    const total = Number.isFinite(len) && len > 0 ? len : null;
    const chunks: Uint8Array[] = [];
    let received = 0;
    onProgress?.(0, total);
    if (res.body) {
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        received += value.length;
        onProgress?.(received, total);
      }
    } else {
      const all = new Uint8Array(await res.arrayBuffer());
      chunks.push(all);
      received = all.length;
    }
    const out = new Uint8Array(received);
    let o = 0;
    for (const c of chunks) { out.set(c, o); o += c.length; }
    await this.writeFile(destPath, out);
    onProgress?.(received, total ?? received);
    return received;
  }
  private async fetchOrExplain(url: string, signal?: AbortSignal): Promise<Response> {
    let res: Response;
    try {
      res = await fetch(url, { signal });
    } catch {
      if (signal?.aborted) throw new Error(DOWNLOAD_CANCELLED);
      throw new Error(
        'Accès réseau impossible depuis le navigateur (blocage CORS ou pas de connexion) : la recherche en ligne '
        + "ambientCG ne fonctionne que dans l'application de bureau. Téléchargez le ZIP sur ambientcg.com puis "
        + 'utilisez « Importer un matériau ».',
      );
    }
    if (!res.ok) throw new Error(`Téléchargement impossible (HTTP ${res.status}) : ${url}`);
    return res;
  }
  async pickFiles(opts: PickOptions = {}): Promise<PickedFile[]> {
    const accept = opts.filters?.flatMap((f) => f.extensions.map((e) => `.${e}`)).join(',');
    const ext = filterExtensions(opts.filters);
    const files = await pickWithInput({ accept, multiple: opts.multiple });
    return Promise.all(files.map(async (f): Promise<PickedFile> => {
      if (ext && !hasExtension(f.name, ext)) return { name: f.name, data: new Uint8Array(), unread: true };
      if (opts.maxBytes && f.size > opts.maxBytes) throw new Error(tooBigMessage(f.name, f.size, opts.maxBytes));
      return { name: f.name, data: new Uint8Array(await f.arrayBuffer()) };
    }));
  }
  async pickDirectory(opts: { extensions?: string[]; maxBytes?: number } = {}): Promise<PickedFile[]> {
    const files = (await pickWithInput({ directory: true, multiple: true }))
      .filter((f) => !opts.extensions || hasExtension(f.name, opts.extensions))
      .filter((f) => {
        if (opts.maxBytes && f.size > opts.maxBytes) { console.warn(tooBigMessage(f.name, f.size, opts.maxBytes)); return false; }
        return true;
      });
    const read = await Promise.allSettled(files.map(async (f) => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) })));
    return read.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
  }
  async saveFile(defaultName: string, data: Uint8Array): Promise<string | null> {
    // Pas de copie : le Blob référence directement les octets (le ZIP d'un projet peut peser des centaines de Mo).
    const blob = new Blob([data as Uint8Array<ArrayBuffer>]);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = defaultName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return defaultName;
  }
  join(...parts: string[]): string {
    return parts
      .filter((p) => p !== '')
      .map((p, i) => (i === 0 ? p.replace(/[\\/]+$/, '') : p.replace(/^[\\/]+|[\\/]+$/g, '')))
      .join('/');
  }
}

let instance: Platform | null = null;

/** Plateforme courante (singleton). */
export function platform(): Platform {
  if (!instance) instance = isTauri() ? new TauriPlatform() : new BrowserPlatform();
  return instance;
}
