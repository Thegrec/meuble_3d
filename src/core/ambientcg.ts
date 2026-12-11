/**
 * ambientCG : détection des cartes PBR, nom du matériau, lecture de la réponse de l'API (pur).
 * Format de l'API vérifié le 2026-12-09 (voir tests/fixtures/ambientcg-api-sample.json).
 */
import type { MaterialMaps } from './model';

export type MapKind = keyof MaterialMaps;

const IMAGE_EXT = /\.(jpe?g|png)$/i;

/** Suffixes reconnus (insensibles à la casse), du plus spécifique au plus général. */
const SUFFIXES: Array<{ re: RegExp; kind: MapKind | 'normalDX' }> = [
  { re: /[_\- ](normal[_\- ]?gl|nor[_\- ]?gl)$/i, kind: 'normal' },
  { re: /[_\- ](normal[_\- ]?dx|nor[_\- ]?dx)$/i, kind: 'normalDX' },
  { re: /[_\- ](normal|nrm)$/i, kind: 'normal' },
  { re: /[_\- ](color|colour|diffuse|diff|albedo|base[_\- ]?colou?r)$/i, kind: 'color' },
  { re: /[_\- ](roughness|rough)$/i, kind: 'roughness' },
  { re: /[_\- ](ambient[_\- ]?occlusion|occlusion|ao)$/i, kind: 'ao' },
  { re: /[_\- ](displacement|disp|height)$/i, kind: 'displacement' },
  { re: /[_\- ](metalness|metallic|metal)$/i, kind: 'metalness' },
];

/** Autres suffixes de cartes connus, qui ne sont pas des vignettes (ignorés). */
const OTHER_MAP_SUFFIX = /[_\- ](opacity|alpha|emission|emissive|specular|gloss|glossiness|bump|mask|idmask)$/i;

export function baseName(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

function stem(name: string): string {
  return name.replace(/\.[^.]+$/, '');
}

export function isImageFile(name: string): boolean {
  return IMAGE_EXT.test(name);
}

/** Fichier à ignorer : dossiers, métadonnées macOS, fichiers cachés. */
function isJunk(path: string): boolean {
  if (path.endsWith('/') || path.endsWith('\\')) return true;
  if (/(^|[\\/])__MACOSX([\\/]|$)/.test(path)) return true;
  return baseName(path).startsWith('.');
}

/** Type de carte d'un nom de fichier image, ou null (vignette, autre carte, non-image). */
export function mapKindOf(filename: string): MapKind | 'normalDX' | null {
  const name = baseName(filename);
  if (!isImageFile(name)) return null;
  // « Wood_Color (1).jpg » : suffixe de doublon ajouté par le navigateur, ignoré.
  const s = stem(name).replace(/\s*\(\d+\)$/, '');
  for (const { re, kind } of SUFFIXES) if (re.test(s)) return kind;
  return null;
}

/**
 * Nom du matériau auquel appartient une image : « Wood049_2K-JPG_Color (1).jpg » → « Wood049 »,
 * « Wood049.png » (vignette) → « Wood049 », « W_Opacity.jpg » → « W ». Sert à regrouper les
 * cartes d'un même matériau quand plusieurs jeux sont choisis ensemble.
 */
export function materialNameOfImage(filename: string): string {
  let s = stem(baseName(filename).trim()).replace(/\s*\(\d+\)$/, '');
  for (const { re } of SUFFIXES) {
    if (re.test(s)) { s = s.replace(re, ''); break; }
  }
  s = s.replace(OTHER_MAP_SUFFIX, '');
  return materialNameFromZip(s);
}

export interface DetectedMaps {
  /** Cartes trouvées (valeurs = noms de fichiers tels que fournis). */
  maps: MaterialMaps;
  /** Seule une carte normale DirectX a été trouvée (normalScale.y = -1). */
  normalDX: boolean;
  /** Image de prévisualisation (sans suffixe de carte), sinon la carte Color. */
  preview?: string;
}

/**
 * Détecte les cartes PBR dans une liste de noms de fichiers (chemins de ZIP acceptés).
 * Insensible à la casse ; extensions jpg/jpeg/png ; NormalGL préférée à NormalDX ;
 * .usda, .mtlx, etc. ignorés. Vignette = image sans suffixe de carte (ex. « Wood049.png »).
 */
export function detectMaps(filenames: readonly string[]): DetectedMaps {
  const files = filenames.filter((f) => !isJunk(f) && isImageFile(baseName(f)));
  // Ordre stable ; à type égal, préférer JPG (plus léger) puis le nom le plus court.
  const sorted = [...files].sort((a, b) => {
    const ja = /\.jpe?g$/i.test(a) ? 0 : 1;
    const jb = /\.jpe?g$/i.test(b) ? 0 : 1;
    return ja - jb || baseName(a).length - baseName(b).length || a.localeCompare(b);
  });
  const maps: MaterialMaps = {};
  let dx: string | undefined;
  const previews: string[] = [];
  for (const f of sorted) {
    const kind = mapKindOf(f);
    if (kind === 'normalDX') {
      dx ??= f;
    } else if (kind) {
      maps[kind] ??= f;
    } else if (!OTHER_MAP_SUFFIX.test(stem(baseName(f)))) {
      previews.push(f);
    }
  }
  let normalDX = false;
  if (!maps.normal && dx) {
    maps.normal = dx;
    normalDX = true;
  }
  // Vignette : l'image « nue » la plus courte, sinon la couleur.
  const preview = previews.sort((a, b) => baseName(a).length - baseName(b).length)[0] ?? maps.color;
  return { maps, normalDX, preview };
}

/** « Wood049_2K-JPG.zip » → « Wood049 » (retire la résolution et le format). */
export function materialNameFromZip(filename: string): string {
  // Seules les extensions connues sont retirées (« .zip.zip » compris) : « Chêne 1.5 » reste intact.
  let s = baseName(filename).trim().replace(/(?:\.(?:zip|jpe?g|png))+$/i, '');
  s = s.replace(/\s*\(\d+\)$/, ''); // « Wood049_2K-JPG (1).zip » (téléchargement en double)
  s = s.replace(/(?:\.(?:zip|jpe?g|png))+$/i, '');
  s = s.replace(/[_\- ]\d+K(?:[_\- ](?:JPG|JPEG|PNG|EXR|TIF|TIFF))?$/i, '');
  s = s.replace(/[_\- ](?:JPG|JPEG|PNG|EXR)$/i, '');
  return s.trim() || 'Matériau';
}

/** Nom de fichier sûr pour l'écriture dans le dossier du matériau (pas de chemin, pas de « .. »). */
export function safeFileName(name: string): string {
  let b = baseName(name).normalize('NFC').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/^\.+/, '_').trim();
  // Coupe à 120 caractères en conservant l'extension (type MIME de la texture).
  if (b.length > 120) {
    const ext = /\.[A-Za-z0-9]{1,8}$/.exec(b)?.[0] ?? '';
    b = b.slice(0, 120 - ext.length).replace(/[. ]+$/, '') + ext;
  }
  // Windows : points et espaces finaux supprimés silencieusement par le système.
  b = b.replace(/[. ]+$/, '');
  if (!b) return 'fichier';
  // Windows : noms réservés (CON, NUL, COM1…, avec ou sans extension).
  if (/^(con|prn|aux|nul|com\d|lpt\d|com[¹²³]|lpt[¹²³])(\..*)?$/i.test(b)) b = `_${b}`;
  return b;
}

// ------------------------------------------------------------------ API en ligne

export const AMBIENTCG_API = 'https://ambientcg.com/api/v2/full_json';

export interface SearchParams {
  q: string;
  /** Catégorie (défaut « Wood ») ; null = toutes les catégories. */
  category?: string | null;
  limit?: number;
  offset?: number;
}

export function buildSearchUrl(p: SearchParams): string {
  const params = new URLSearchParams();
  params.set('type', 'Material');
  const q = p.q.trim();
  if (q) params.set('q', q);
  const cat = p.category === undefined ? 'Wood' : p.category;
  if (cat) params.set('category', cat);
  params.set('include', 'downloadData,imageData');
  params.set('sort', 'popular');
  const limit = typeof p.limit === 'number' && !Number.isNaN(p.limit) ? p.limit : 24;
  const offset = typeof p.offset === 'number' && Number.isFinite(p.offset) ? p.offset : 0;
  params.set('limit', String(Math.max(1, Math.min(100, Math.round(limit)))));
  params.set('offset', String(Math.max(0, Math.round(offset))));
  return `${AMBIENTCG_API}?${params.toString()}`;
}

export interface AssetDownload {
  /** Ex. « 2K-JPG ». */
  attribute: string;
  url: string;
  /** Taille en octets, ou null si inconnue. */
  size: number | null;
  fileName: string;
}

export interface AssetResult {
  assetId: string;
  name: string;
  thumbUrl: string | null;
  downloads: AssetDownload[];
}

export interface ApiPage {
  total: number;
  results: AssetResult[];
}

type Json = unknown;
const isObj = (v: Json): v is Record<string, Json> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: Json): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const isHttps = (u: string | null): u is string => !!u && /^https:\/\//i.test(u);

const THUMB_KEYS = ['256-PNG', '256-JPG-242424', '128-PNG', '512-PNG', '64-PNG'];

function parseDownloads(asset: Record<string, Json>): AssetDownload[] {
  const out: AssetDownload[] = [];
  const folders = asset.downloadFolders;
  if (!isObj(folders)) return out;
  for (const folder of Object.values(folders)) {
    if (!isObj(folder) || !isObj(folder.downloadFiletypeCategories)) continue;
    for (const cat of Object.values(folder.downloadFiletypeCategories)) {
      if (!isObj(cat) || !Array.isArray(cat.downloads)) continue;
      for (const d of cat.downloads) {
        if (!isObj(d)) continue;
        const url = str(d.fullDownloadPath) ?? str(d.downloadLink);
        if (!isHttps(url)) continue;
        const fileName = str(d.fileName) ?? baseName(url.split('?file=').pop() ?? url);
        const filetype = str(d.filetype)?.toLowerCase();
        if (filetype ? filetype !== 'zip' : !/\.zip$/i.test(fileName)) continue;
        const attribute = str(d.attribute) ?? fileName.replace(/\.zip$/i, '').split('_').pop() ?? '?';
        const size = typeof d.size === 'number' && Number.isFinite(d.size) && d.size > 0 ? d.size : null;
        if (!out.some((o) => o.url === url)) out.push({ attribute, url, size, fileName });
      }
    }
  }
  return out;
}

function parseThumb(asset: Record<string, Json>): string | null {
  const pi = asset.previewImage;
  if (!isObj(pi)) return null;
  for (const k of THUMB_KEYS) {
    const u = str(pi[k]);
    if (isHttps(u)) return u;
  }
  for (const v of Object.values(pi)) {
    const u = str(v);
    if (isHttps(u)) return u;
  }
  return null;
}

/** Résultats d'une réponse `full_json` ; robuste aux champs manquants ou mal typés. */
export function parseApiResults(json: Json): AssetResult[] {
  return parseApiPage(json).results;
}

export function parseApiPage(json: Json): ApiPage {
  if (!isObj(json)) return { total: 0, results: [] };
  const assets = Array.isArray(json.foundAssets) ? json.foundAssets : [];
  const results: AssetResult[] = [];
  for (const a of assets) {
    if (!isObj(a)) continue;
    const assetId = str(a.assetId);
    if (!assetId) continue;
    results.push({
      assetId,
      name: str(a.displayName) ?? assetId,
      thumbUrl: parseThumb(a),
      downloads: parseDownloads(a),
    });
  }
  const total = typeof json.numberOfResults === 'number' && Number.isFinite(json.numberOfResults)
    ? Math.max(json.numberOfResults, results.length)
    : results.length;
  return { total, results };
}

/** Téléchargement par défaut : 2K-JPG, sinon 1K-JPG, sinon le premier JPG, sinon le premier. */
export function chooseDefaultDownload(downloads: readonly AssetDownload[]): AssetDownload | null {
  const by = (attr: string) => downloads.find((d) => d.attribute.toUpperCase() === attr);
  return by('2K-JPG') ?? by('1K-JPG') ?? downloads.find((d) => /JPE?G/i.test(d.attribute)) ?? downloads[0] ?? null;
}

/** Taille lisible en français (« 7,2 Mo »). */
export function formatBytes(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return '? Mo';
  if (n < 1024) return `${n} o`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} Ko`;
  if (n < 1024 ** 3) return `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} Mo`;
  return `${(n / 1024 ** 3).toFixed(2).replace('.', ',')} Go`;
}
