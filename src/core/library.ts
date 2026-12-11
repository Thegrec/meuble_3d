/**
 * Bibliothèque de matériaux : lecture robuste de `library.json` et classement des fichiers
 * à importer (pur, testé). Les entrées/sorties sont dans src/materials/library.ts.
 */
import { DEFAULT_MATERIAL_SCALE_MM, type LibraryMaterial, type MaterialMaps, type MaterialSource } from './model';
import { isImageFile, mapKindOf, materialNameOfImage } from './ambientcg';

export const LIBRARY_VERSION = 1;

export interface LibraryFile {
  version: number;
  materials: LibraryMaterial[];
}

const MAP_KEYS: (keyof MaterialMaps)[] = ['color', 'normal', 'roughness', 'ao', 'displacement', 'metalness'];
const SOURCES: MaterialSource[] = ['ambientcg', 'image', 'online'];
/** Identifiant utilisable comme nom de dossier (pas de « / », pas de « .. »). */
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** Nom de fichier simple (pas de séparateur). */
const SAFE_FILE = /^[^\\/]{1,160}$/;

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

export function clampScale(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_MATERIAL_SCALE_MM;
  return Math.min(Math.max(n, 1), 100000);
}

/** Normalise une entrée de bibliothèque ; null si inutilisable. */
export function normalizeMaterial(raw: unknown): LibraryMaterial | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const id = str(r.id);
  if (!id || !SAFE_ID.test(id)) return null;
  const maps: MaterialMaps = {};
  const rawMaps = (typeof r.maps === 'object' && r.maps !== null ? r.maps : {}) as Record<string, unknown>;
  for (const k of MAP_KEYS) {
    const f = str(rawMaps[k]);
    if (f && SAFE_FILE.test(f) && f !== '.' && f !== '..') maps[k] = f;
  }
  const thumb = str(r.thumb);
  const tint = str(r.tint);
  const m: LibraryMaterial = {
    id,
    name: str(r.name) ?? id,
    maps,
    normalDX: r.normalDX === true,
    scaleMm: clampScale(r.scaleMm),
    grainRotation: r.grainRotation === 90 ? 90 : 0,
    source: SOURCES.includes(r.source as MaterialSource) ? (r.source as MaterialSource) : 'image',
  };
  const assetId = str(r.assetId);
  if (assetId) m.assetId = assetId;
  if (thumb && SAFE_FILE.test(thumb) && thumb !== '..') m.thumb = thumb;
  if (tint && /^#[0-9a-f]{6}$/i.test(tint)) m.tint = tint.toLowerCase();
  return m;
}

/**
 * Lit le contenu de `library.json` en signalant un fichier illisible : `ok` est faux si le texte
 * n'est pas un JSON de bibliothèque (tronqué, vide, autre chose). Un fichier lisible dont certaines
 * entrées sont invalides reste `ok` (entrées ignorées).
 */
export function readLibrary(text: string | null | undefined): { ok: boolean; materials: LibraryMaterial[] } {
  if (!text || !text.trim()) return { ok: false, materials: [] };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, materials: [] };
  }
  const list = Array.isArray(json) ? json : (json as { materials?: unknown })?.materials;
  if (!Array.isArray(list)) return { ok: false, materials: [] };
  const seen = new Set<string>();
  const out: LibraryMaterial[] = [];
  for (const raw of list) {
    const m = normalizeMaterial(raw);
    if (m && !seen.has(m.id)) {
      seen.add(m.id);
      out.push(m);
    }
  }
  return { ok: true, materials: out };
}

/** Lit le contenu de `library.json` (texte) ; tolère un fichier absent, vide ou corrompu. */
export function parseLibrary(text: string | null | undefined): LibraryMaterial[] {
  return readLibrary(text).materials;
}

/** Nom de la copie de secours d'un `library.json` illisible (« library.json.corrompu-2026-12-10_17-05-03 »). */
export function corruptBackupName(date: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `library.json.corrompu-${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}_${p(date.getHours())}-${p(date.getMinutes())}-${p(date.getSeconds())}`;
}

export function serializeLibrary(materials: LibraryMaterial[]): string {
  const file: LibraryFile = { version: LIBRARY_VERSION, materials };
  return JSON.stringify(file, null, 2);
}

export type ImportPlan =
  | { kind: 'zip'; file: string }
  | { kind: 'maps'; files: string[] }
  | { kind: 'image'; file: string };

/**
 * Classe des fichiers choisis : chaque ZIP est un matériau. Les images sont regroupées par nom de
 * matériau (« Wood049_2K-JPG_Color.jpg », « Wood049.png » → « Wood049 ») : un groupe contenant une
 * carte Color et au moins une autre image forme un jeu de cartes ; toutes les autres images sont des
 * matériaux « teinte » (couleur seule). Les autres fichiers sont ignorés.
 */
export function planImport(names: readonly string[]): ImportPlan[] {
  const plans: ImportPlan[] = [];
  const groups = new Map<string, string[]>();
  for (const n of names) {
    if (/\.zip$/i.test(n)) plans.push({ kind: 'zip', file: n });
    else if (isImageFile(n)) {
      const key = materialNameOfImage(n).toLowerCase();
      const g = groups.get(key);
      if (g) g.push(n);
      else groups.set(key, [n]);
    }
  }
  for (const files of groups.values()) {
    const hasColor = files.some((f) => mapKindOf(f) === 'color');
    if (hasColor && files.length > 1) plans.push({ kind: 'maps', files });
    else for (const f of files) plans.push({ kind: 'image', file: f });
  }
  return plans;
}
