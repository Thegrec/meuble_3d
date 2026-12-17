/**
 * Fichier projet `.meuble3d` (pur : ni DOM ni three ni JSZip, testé).
 *
 * Format : archive ZIP contenant
 *   - `project.json` : `{ format: "meuble3d", version: 1, name, createdWith, boards, materials, view? }`
 *     où `materials` ne contient que les matériaux référencés par les planches (faces ou chants) ;
 *   - `materials/<id>/<fichier>` : cartes (color, normal…) et vignette de chaque matériau.
 * Voir docs/ARCHITECTURE.md (« Fichier projet »). La lecture/écriture du ZIP est dans projectZip.ts.
 */
import {
  createBoard, createBoardNamer, DEFAULT_MATERIAL_SCALE_MM, newId as defaultNewId, normalizeTaper, truncateText,
  type Board, type LibraryMaterial, type MaterialMaps, type Project, type Vec3,
} from './model';
import { normalizeMaterial } from './library';
import { cleanupGroups } from './link';
import { normalizeProfiles } from './profile';
import { normalizeHoles } from './holes';
import { normalizeDoor, normalizePiston } from './doors';
import { normalizeGrooves } from './grooves';

export const PROJECT_FORMAT = 'meuble3d';
export const PROJECT_VERSION = 1;
export const PROJECT_EXTENSION = 'meuble3d';
export const PROJECT_JSON = 'project.json';
export const APP_NAME_VERSION = 'Meuble3D 1.0.0';

/** Limites appliquées à l'ouverture d'une archive (protection contre les archives piégées). */
export const ZIP_LIMITS = {
  /** Nombre maximal d'entrées dans l'archive. */
  maxEntries: 10_000,
  /** Taille totale décompressée maximale (1 Gio). */
  maxTotalBytes: 1024 ** 3,
  /** Taille maximale d'un fichier (256 Mio, comme à l'import d'un matériau). */
  maxFileBytes: 256 * 1024 ** 2,
  /** Taille maximale de project.json (32 Mio). */
  maxJsonBytes: 32 * 1024 ** 2,
  /** Nombre maximal de planches. */
  maxBoards: 20_000,
  /** Nombre maximal de matériaux (référencés par les planches). */
  maxMaterials: 500,
};

export type ViewKind = 'orbit' | 'face' | 'dessus' | 'cote';

/** Vue enregistrée (facultative) : vue active et caméra orbitale. */
export interface ProjectView {
  view: ViewKind;
  camera?: { position: Vec3; target: Vec3 };
}

export interface ProjectJson {
  format: typeof PROJECT_FORMAT;
  version: typeof PROJECT_VERSION;
  name: string;
  createdWith: string;
  boards: Board[];
  materials: LibraryMaterial[];
  view?: ProjectView;
}

/** Erreur bloquante à l'ouverture (message en français destiné à l'utilisateur). */
export class ProjectFileError extends Error {}

const VIEWS: ViewKind[] = ['orbit', 'face', 'dessus', 'cote'];
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

// ------------------------------------------------------------------ noms de fichiers

/** Identifiant utilisable comme nom de dossier (Linux et Windows : « CON », « nul »… refusés). */
export function isSafeId(id: unknown): id is string {
  return typeof id === 'string' && SAFE_ID.test(id) && !WINDOWS_RESERVED.test(id);
}

/**
 * Nom de fichier simple, sûr sur Linux et Windows : pas de séparateur, pas de « . »/« .. »,
 * pas de caractère de contrôle ni réservé, pas de nom réservé Windows, pas de point/espace final.
 */
export function isSafeFileName(name: unknown): name is string {
  if (typeof name !== 'string' || name.length < 1 || name.length > 160) return false;
  if (name === '.' || name === '..') return false;
  if (/[<>:"/\\|?*\u0000-\u001f\u007f]/.test(name)) return false;
  if (/[. ]$/.test(name) || /^ /.test(name)) return false;
  return !WINDOWS_RESERVED.test(name);
}

export type ZipEntryKind =
  | { kind: 'project' }
  | { kind: 'material'; id: string; file: string }
  | { kind: 'unsafe' }
  | { kind: 'other' };

/**
 * Classe un chemin d'entrée ZIP. Refuse (`unsafe`) les chemins absolus, les lettres de lecteur,
 * les barres obliques inverses, les segments vides, « . » et « .. ». Les fichiers de matériaux
 * doivent être exactement `materials/<id sûr>/<nom de fichier sûr>`.
 */
export function classifyZipEntry(path: string): ZipEntryKind {
  if (typeof path !== 'string' || path === '' || path.length > 512) return { kind: 'unsafe' };
  if (path.includes('\\') || path.includes('\0') || path.startsWith('/') || /^[A-Za-z]:/.test(path)) return { kind: 'unsafe' };
  const parts = path.split('/');
  if (parts.some((p) => p === '' || p === '.' || p === '..')) return { kind: 'unsafe' };
  if (parts.length === 1 && parts[0] === PROJECT_JSON) return { kind: 'project' };
  if (parts[0] === 'materials') {
    if (parts.length !== 3 || !isSafeId(parts[1]) || !isSafeFileName(parts[2])) return { kind: 'unsafe' };
    return { kind: 'material', id: parts[1], file: parts[2] };
  }
  return { kind: 'other' };
}

export function materialEntryPath(id: string, file: string): string {
  return `materials/${id}/${file}`;
}

/** Fichiers d'un matériau à embarquer (cartes + vignette), sans doublon. */
export function materialFiles(m: LibraryMaterial): string[] {
  const out = new Set<string>();
  for (const f of Object.values(m.maps)) if (f) out.add(f);
  if (m.thumb) out.add(m.thumb);
  return [...out].filter(isSafeFileName);
}

/** Nom de fichier proposé à l'enregistrement : « Mon meuble.meuble3d ». */
export function projectFileName(name: string, ext = PROJECT_EXTENSION): string {
  const base0 = name.normalize('NFC').replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '_').replace(/^[. ]+|[. ]+$/g, '').trim();
  const cut = truncateText(base0, 120).replace(/[. ]+$/g, '');
  const safe = cut && !WINDOWS_RESERVED.test(cut) ? cut : 'Sans titre';
  return `${safe}.${ext}`;
}

/** Nom du projet déduit d'un nom de fichier : « /a/Mon meuble.meuble3d » → « Mon meuble ». */
export function nameFromFileName(fileName: string): string {
  const b = fileName.split(/[\\/]/).pop() ?? '';
  return b.replace(/\.meuble3d$/i, '').trim() || 'Sans titre';
}

// ------------------------------------------------------------------ sérialisation

/** Identifiants de matériaux référencés par les planches (faces et chants), dans l'ordre d'apparition. */
export function referencedMaterialIds(boards: readonly Board[]): string[] {
  const out = new Set<string>();
  for (const b of boards) {
    if (b.materialId) out.add(b.materialId);
    if (b.edgeMaterialId) out.add(b.edgeMaterialId);
  }
  return [...out];
}

/**
 * Construit le contenu de `project.json`. `library` = matériaux disponibles (bibliothèque) ; seuls
 * ceux référencés sont copiés. Les références introuvables sont signalées dans `missing`.
 */
export function buildProjectJson(
  project: Pick<Project, 'name' | 'boards'>,
  library: readonly LibraryMaterial[],
  view?: ProjectView,
  createdWith = APP_NAME_VERSION,
): { json: ProjectJson; missing: string[] } {
  const ids = referencedMaterialIds(project.boards);
  const byId = new Map(library.map((m) => [m.id, m]));
  const materials: LibraryMaterial[] = [];
  const missing: string[] = [];
  for (const id of ids) {
    const m = byId.get(id);
    if (m) materials.push(JSON.parse(JSON.stringify(m)) as LibraryMaterial);
    else missing.push(id);
  }
  const json: ProjectJson = {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    name: project.name,
    createdWith,
    boards: JSON.parse(JSON.stringify(project.boards)) as Board[],
    materials,
  };
  if (view) json.view = JSON.parse(JSON.stringify(view)) as ProjectView;
  return { json, missing };
}

export function serializeProjectJson(json: ProjectJson): string {
  return JSON.stringify(json, null, 2);
}

// ------------------------------------------------------------------ lecture / validation

/** Dimension minimale d'une planche lue (en dessous : valeur par défaut). */
const MIN_SIZE_MM = 0.1;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);

function vec3(v: unknown, d: Vec3, positive = false): Vec3 {
  if (!Array.isArray(v) || v.length !== 3) return [...d] as Vec3;
  return v.map((x, i) => {
    const n = finite(x, d[i]);
    if (positive) return n >= MIN_SIZE_MM ? Math.min(n, 1e6) : d[i];
    return Math.max(-1e7, Math.min(1e7, n));
  }) as Vec3;
}

/** Nom lu dans un fichier : caractères de contrôle retirés, 200 caractères au plus (emoji non coupé). */
function cleanName(v: string): string {
  return truncateText(v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim(), 200).trim();
}

function refId(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

export type BoardNamer = ReturnType<typeof createBoardNamer>;

/**
 * Normalise une planche lue dans un fichier (valeurs par défaut pour les champs absents/invalides).
 * `names` : noms déjà utilisés (tableau, complété) ou générateur incrémental (lecture en O(n)).
 */
export function normalizeBoard(raw: unknown, usedIds: Set<string>, names: string[] | BoardNamer, newId: () => string = () => defaultNewId()): Board | null {
  if (!isObj(raw)) return null;
  const def = createBoard({ id: 'tmp' });
  let id = typeof raw.id === 'string' && raw.id.trim() && raw.id.length <= 128 ? raw.id.trim() : '';
  if (!id || usedIds.has(id)) id = newId();
  usedIds.add(id);
  let name = typeof raw.name === 'string' ? cleanName(raw.name) : '';
  const namer = Array.isArray(names) ? createBoardNamer(names) : names;
  if (!name) name = namer.next();
  else namer.add(name);
  if (Array.isArray(names)) names.push(name);
  const off = Array.isArray(raw.texOffset) && raw.texOffset.length === 2 ? raw.texOffset : [0, 0];
  const scale = raw.texScaleMm;
  const board: Board = {
    id,
    name,
    size: vec3(raw.size, def.size, true),
    position: vec3(raw.position, def.position),
    rotation: vec3(raw.rotation, def.rotation),
    materialId: refId(raw.materialId),
    edgeMaterialId: refId(raw.edgeMaterialId),
    grain: raw.grain === 90 ? 90 : 0,
    texScaleMm: typeof scale === 'number' && Number.isFinite(scale) && scale > 0 ? Math.min(Math.max(scale, 1), 100000) : null,
    texOffset: [Math.max(-1e6, Math.min(1e6, finite(off[0], 0))), Math.max(-1e6, Math.min(1e6, finite(off[1], 0)))],
  };
  // Forme : seul « cylinder » est reconnu ; toute autre valeur (ou absence) = pavé, sans champ.
  if (raw.shape === 'cylinder') {
    board.shape = 'cylinder';
    board.taper = normalizeTaper(raw.taper);
  }
  // Groupe de planches liées (les groupes d'une seule planche sont retirés par parseProjectJson).
  if (typeof raw.groupId === 'string' && raw.groupId.trim() && raw.groupId.length <= 128) board.groupId = raw.groupId.trim();
  // Profils d'arêtes (pavés seulement) : entrées invalides ignorées, tailles bornées à la planche.
  if (board.shape !== 'cylinder') {
    const profiles = normalizeProfiles(raw.profiles, board.size);
    if (profiles.length) board.profiles = profiles;
    const holes = normalizeHoles(raw.holes, board.size);
    if (holes.length) board.holes = holes;
    const grooves = normalizeGrooves(raw.grooves);
    if (grooves.length) board.grooves = grooves;
    const door = normalizeDoor(raw.door);
    if (door) board.door = door;
  }
  // Quincaillerie représentée (coulisse, vérin) et lien d'un vérin à son abattant.
  if (raw.hardware === 'slide' || raw.hardware === 'piston' || raw.hardware === 'handle') board.hardware = raw.hardware;
  if (typeof raw.fixedTo === 'string' && raw.fixedTo) board.fixedTo = raw.fixedTo;
  const piston = normalizePiston(raw.piston);
  if (piston) board.piston = piston;
  return board;
}

function normalizeView(v: unknown): ProjectView | undefined {
  if (!isObj(v) || !VIEWS.includes(v.view as ViewKind)) return undefined;
  const out: ProjectView = { view: v.view as ViewKind };
  if (isObj(v.camera) && Array.isArray(v.camera.position) && Array.isArray(v.camera.target)) {
    const camera = { position: vec3(v.camera.position, [1600, 1300, 2200]), target: vec3(v.camera.target, [0, 400, 0]) };
    // Caméra confondue avec sa cible ou perdue au loin : vue inutilisable, ignorée.
    const dist = Math.hypot(...camera.position.map((p, i) => p - camera.target[i]));
    if (dist >= 1 && dist <= 1e6) out.camera = camera;
  }
  return out;
}

export interface ParsedProject {
  name: string;
  boards: Board[];
  /** Matériaux embarqués valides (identifiants sûrs, cartes filtrées). */
  materials: LibraryMaterial[];
  view?: ProjectView;
  createdWith?: string;
  /** Avertissements non bloquants (en français). */
  warnings: string[];
}

/**
 * Lit et valide le texte de `project.json`. Lève ProjectFileError si le fichier n'est pas un projet
 * Meuble3D lisible ou si sa version est plus récente. Corrige le reste avec des valeurs par défaut :
 * planches incomplètes complétées, références de matériaux absents remplacées par le bois par défaut
 * (avec avertissement).
 */
export function parseProjectJson(text: string, opts: { newId?: () => string; fallbackName?: string } = {}): ParsedProject {
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    throw new ProjectFileError('Le fichier project.json est illisible (JSON invalide).');
  }
  if (!isObj(raw)) throw new ProjectFileError('Le fichier project.json est illisible (objet attendu).');
  // « format » est obligatoire (cahier : docs/ARCHITECTURE.md, « Fichier projet »).
  if (raw.format === undefined) {
    throw new ProjectFileError("Ce fichier n'est pas un projet Meuble3D (champ « format » absent).");
  }
  if (raw.format !== PROJECT_FORMAT) {
    throw new ProjectFileError(`Ce fichier n'est pas un projet Meuble3D (format « ${truncateText(String(raw.format), 40)} »).`);
  }
  const warnings: string[] = [];
  let version = raw.version;
  if (version === undefined) {
    version = PROJECT_VERSION;
    warnings.push(`Version du format absente : version ${PROJECT_VERSION} supposée.`);
  }
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    throw new ProjectFileError(`Version de fichier inconnue (« ${truncateText(String(version), 20)} »).`);
  }
  if (version > PROJECT_VERSION) {
    throw new ProjectFileError(
      `Ce projet a été enregistré avec une version plus récente de Meuble3D (format v${version}, cette version lit jusqu'à v${PROJECT_VERSION}). Mettez Meuble3D à jour pour l'ouvrir.`,
    );
  }
  // (Migrations futures : if (version === 1) { … } puis version 2, etc.)

  // Matériaux embarqués.
  const materials: LibraryMaterial[] = [];
  const matIds = new Set<string>();
  const rawMats = Array.isArray(raw.materials) ? raw.materials : [];
  if (raw.materials !== undefined && !Array.isArray(raw.materials)) warnings.push('Liste de matériaux invalide : ignorée.');
  let badMats = 0;
  let badFiles = 0;
  for (const rm of rawMats) {
    const m = normalizeMaterial(rm);
    if (!m || !isSafeId(m.id) || matIds.has(m.id)) { badMats++; continue; }
    // Noms de fichiers stricts (Windows compris).
    const maps: MaterialMaps = {};
    for (const [k, f] of Object.entries(m.maps) as [keyof MaterialMaps, string][]) {
      if (isSafeFileName(f)) maps[k] = f;
      else badFiles++;
    }
    m.maps = maps;
    if (m.thumb && !isSafeFileName(m.thumb)) delete m.thumb;
    m.name = truncateText(m.name, 200);
    matIds.add(m.id);
    materials.push(m);
  }
  if (badMats) warnings.push(`${badMats} matériau(x) invalide(s) ou en double ignoré(s).`);
  if (badFiles) warnings.push(`${badFiles} carte(s) de matériau au nom de fichier invalide ignorée(s).`);

  // Planches.
  if (raw.boards !== undefined && !Array.isArray(raw.boards)) warnings.push('Liste de planches invalide : ignorée.');
  const rawBoards = Array.isArray(raw.boards) ? raw.boards : [];
  if (rawBoards.length > ZIP_LIMITS.maxBoards) throw new ProjectFileError(`Trop de planches (${rawBoards.length}, maximum ${ZIP_LIMITS.maxBoards}).`);
  const usedIds = new Set<string>();
  const namer = createBoardNamer();
  const boards: Board[] = [];
  let badBoards = 0;
  for (const rb of rawBoards) {
    const b = normalizeBoard(rb, usedIds, namer, opts.newId);
    if (b) boards.push(b);
    else badBoards++;
  }
  if (badBoards) warnings.push(`${badBoards} planche(s) illisible(s) ignorée(s).`);
  cleanupGroups(boards);

  // Références de matériaux absents → bois par défaut.
  const missing = new Map<string, number>();
  for (const b of boards) {
    for (const key of ['materialId', 'edgeMaterialId'] as const) {
      const id = b[key];
      if (id && !matIds.has(id)) {
        missing.set(id, (missing.get(id) ?? 0) + 1);
        b[key] = null;
      }
    }
  }
  for (const [id, n] of missing) {
    warnings.push(`Matériau « ${truncateText(id, 64)} » introuvable dans le fichier : ${n} face(s)/chant(s) remplacé(s) par le bois par défaut.`);
  }

  // Seuls les matériaux utilisés par les planches sont gardés (un fichier tiers pourrait en
  // déclarer des milliers et remplir la bibliothèque), avec un plafond.
  const used = new Set(referencedMaterialIds(boards));
  const kept = materials.filter((m) => used.has(m.id));
  if (kept.length < materials.length) warnings.push(`${materials.length - kept.length} matériau(x) non utilisé(s) par les planches ignoré(s).`);
  if (kept.length > ZIP_LIMITS.maxMaterials) {
    throw new ProjectFileError(`Trop de matériaux (${kept.length}, maximum ${ZIP_LIMITS.maxMaterials}).`);
  }

  const name = (typeof raw.name === 'string' ? cleanName(raw.name) : '') || (opts.fallbackName ?? 'Sans titre');
  const out: ParsedProject = { name, boards, materials: kept, warnings };
  const view = normalizeView(raw.view);
  if (view) out.view = view;
  if (typeof raw.createdWith === 'string') out.createdWith = truncateText(raw.createdWith, 100);
  return out;
}

// ------------------------------------------------------------------ fusion avec la bibliothèque

/** Contenu comparable d'un matériau (hors vignette, teinte et origine). */
export function materialSignature(m: LibraryMaterial): string {
  const maps: Record<string, string> = {};
  for (const k of Object.keys(m.maps).sort()) maps[k] = m.maps[k as keyof MaterialMaps]!;
  return JSON.stringify([m.name, m.assetId ?? null, maps, m.normalDX, m.scaleMm ?? DEFAULT_MATERIAL_SCALE_MM, m.grainRotation]);
}

export interface MaterialMergePlan {
  /** Matériaux du fichier déjà présents dans la bibliothèque : id du fichier → id de la bibliothèque. */
  reuse: Map<string, string>;
  /** Matériaux à importer (id final, éventuellement nouveau) avec l'id d'origine dans le fichier. */
  imports: { sourceId: string; material: LibraryMaterial }[];
  /** Remplacements d'identifiants à appliquer aux planches (seulement ceux qui changent). */
  remap: Map<string, string>;
}

/**
 * Décide, pour chaque matériau du fichier :
 * 1. même id et même contenu qu'un matériau de la bibliothèque → réutiliser ;
 * 2. même assetId (ambientCG) et même contenu (materialSignature) → réutiliser celui-ci ;
 * 3. id déjà pris par un matériau différent → importer sous un nouvel id (et remapper les planches) ;
 * 4. sinon → importer avec son id.
 */
export function planMaterialMerge(
  incoming: readonly LibraryMaterial[],
  library: readonly LibraryMaterial[],
  newId: () => string = () => defaultNewId('m'),
): MaterialMergePlan {
  const plan: MaterialMergePlan = { reuse: new Map(), imports: [], remap: new Map() };
  const byId = new Map(library.map((m) => [m.id, m]));
  const taken = new Set(library.map((m) => m.id));
  for (const m of incoming) {
    const same = byId.get(m.id);
    if (same && materialSignature(same) === materialSignature(m)) {
      plan.reuse.set(m.id, same.id);
      continue;
    }
    // Jumeau ambientCG : réutilisé seulement si le contenu est identique (nom, échelle, fil, cartes,
    // normales). Sinon la copie du projet fait foi (règle 3) : le projet s'ouvre tel qu'enregistré.
    // Les cartes sont comparées par nom de fichier (qui porte la résolution : « _2K-JPG_Color.jpg »).
    const sig = materialSignature(m);
    const twin = m.assetId ? library.find((l) => l.assetId === m.assetId && materialSignature(l) === sig) : undefined;
    if (twin) {
      plan.reuse.set(m.id, twin.id);
      if (twin.id !== m.id) plan.remap.set(m.id, twin.id);
      continue;
    }
    let id = m.id;
    if (taken.has(id)) {
      do id = newId(); while (taken.has(id) || !isSafeId(id));
      plan.remap.set(m.id, id);
    }
    taken.add(id);
    plan.imports.push({ sourceId: m.id, material: { ...m, id, maps: { ...m.maps } } });
  }
  return plan;
}

/** Applique un remplacement d'identifiants de matériaux aux planches (copie). */
export function remapBoards(boards: readonly Board[], remap: ReadonlyMap<string, string>): Board[] {
  return boards.map((b) => ({
    ...b,
    size: [...b.size] as Vec3,
    position: [...b.position] as Vec3,
    rotation: [...b.rotation] as Vec3,
    texOffset: [...b.texOffset] as [number, number],
    materialId: b.materialId ? remap.get(b.materialId) ?? b.materialId : null,
    edgeMaterialId: b.edgeMaterialId ? remap.get(b.edgeMaterialId) ?? b.edgeMaterialId : null,
  }));
}

/** État comparable pour l'indicateur « modifications non enregistrées ». */
export function projectFingerprint(p: Pick<Project, 'name' | 'boards'>, library?: readonly LibraryMaterial[]): string {
  if (!library) return JSON.stringify([p.name, p.boards]);
  // Matériaux utilisés : leur copie est enregistrée dans le projet (renommage, échelle… = modification).
  const used = new Set(referencedMaterialIds(p.boards));
  const mats = library.filter((m) => used.has(m.id)).map((m) => [m.id, m.name, m.scaleMm, m.grainRotation]);
  return JSON.stringify([p.name, p.boards, mats]);
}
