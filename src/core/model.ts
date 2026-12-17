/**
 * Modèle de données de Meuble3D (pur : ni DOM ni three).
 * Unité : millimètre. Y vers le haut. Rotations en degrés (ordre d'Euler XYZ).
 */

import type { EdgeProfile } from './profile';
import type { BoardHole } from './holes';
import type { BoardGroove } from './grooves';
export type Vec3 = [number, number, number];
export type Axis = 0 | 1 | 2;

export interface Board {
  id: string;
  name: string;
  /** Dimensions en mm : largeur X, hauteur Y, profondeur Z. */
  size: Vec3;
  /** Position du centre en mm. */
  position: Vec3;
  /** Rotation en degrés (Euler XYZ). */
  rotation: Vec3;
  materialId: string | null;
  edgeMaterialId: string | null;
  /** Sens du fil : 0 = le long de la plus grande dimension non-épaisseur, 90 = l'autre. */
  grain: 0 | 90;
  /** Échelle de texture en mm (null = valeur du matériau). */
  texScaleMm: number | null;
  /** Décalage de texture en mm : [U = travers du fil, V = le long du fil]. */
  texOffset: [number, number];
  /**
   * Forme de la pièce (absent = 'box', pavé). 'cylinder' : cylindre ou cône d'axe Y local, de hauteur
   * size[1] ; le diamètre du HAUT est size[0] (X) × size[2] (Z), celui du bas vaut haut × `taper`.
   */
  shape?: BoardShape;
  /** Cylindre : diamètre du bas / diamètre du haut, dans [TAPER_MIN ; 1] (1 = droit). Absent = 1. */
  taper?: number;
  /** Planches liées : même identifiant de groupe (absent = planche seule). Voir src/core/link.ts. */
  groupId?: string;
  /** Profils d'arêtes (quart de rond, chanfrein 45°), pavés seulement. Voir src/core/profile.ts. */
  profiles?: EdgeProfile[];
  /** Trous (ronds ou carrés, traversants ou borgnes), pavés seulement. Voir src/core/holes.ts. */
  holes?: BoardHole[];
  /** Rainures (entailles d'un bout à l'autre d'une face), pavés seulement. Voir src/core/grooves.ts. */
  grooves?: BoardGroove[];
  /** Porte ou abattant : pivote autour d'une de ses arêtes (ouverture). Voir src/core/doors.ts. */
  door?: DoorMotion;
  /** Quincaillerie représentée en 3D (coulisse, vérin) : hors liste de découpe, comptée à part. */
  hardware?: HardwareKind;
  /** Vérin : relié à une porte (point d'attache en coordonnées locales de la porte). */
  piston?: PistonLink;
  /** Pièce fixée sur une porte (poignée) : identifiant de la porte, avec laquelle elle pivote. */
  fixedTo?: string;
}

export type DoorKind = 'hinged' | 'flap';

/** Ouverture d'une porte : arête-charnière (index boardEdges), sens et angle actuel (degrés). */
export interface DoorMotion {
  kind: DoorKind;
  edge: number;
  sign: 1 | -1;
  angle: number;
}

export type HardwareKind = 'slide' | 'piston' | 'handle';

export interface PistonLink {
  /** Identifiant de la porte (abattant) qui porte la tige du vérin. */
  door: string;
  /** Point d'attache sur la porte, en mm, repère local centré de la porte. */
  anchor: Vec3;
}

export type BoardShape = 'box' | 'cylinder';
export const TAPER_MIN = 0.1;

export function isCylinder(b: Pick<Board, 'shape'>): boolean {
  return b.shape === 'cylinder';
}

/** Rapport bas/haut valide d'un cylindre (valeur absente ou invalide → 1). */
export function normalizeTaper(t: unknown): number {
  if (typeof t !== 'number' || !Number.isFinite(t)) return 1;
  return Math.min(1, Math.max(TAPER_MIN, t));
}

/** Cartes d'un matériau : noms de fichiers dans le dossier du matériau. */
export interface MaterialMaps {
  color?: string;
  normal?: string;
  roughness?: string;
  ao?: string;
  displacement?: string;
  metalness?: string;
}

export type MaterialSource = 'ambientcg' | 'image' | 'online';

/**
 * Matériau de bibliothèque (aucune donnée binaire : les images sont des fichiers dans
 * `<AppData>/materials/<id>/`). Sérialisé tel quel dans `library.json`.
 */
export interface LibraryMaterial {
  id: string;
  name: string;
  maps: MaterialMaps;
  /** La carte normale est au format DirectX (Y inversé). */
  normalDX: boolean;
  /** Taille réelle couverte par une répétition de texture, en mm (défaut 1000). */
  scaleMm: number;
  /** Sens du fil dans l'image : 0 = vertical (le long de V), 90 = horizontal (le long de U). */
  grainRotation: 0 | 90;
  source: MaterialSource;
  /** Identifiant ambientCG (ex. « Wood049 »). */
  assetId?: string;
  /** Vignette 128 px (nom de fichier dans le dossier du matériau). */
  thumb?: string;
  /** Teinte moyenne (#rrggbb), affichée pendant le chargement des textures. */
  tint?: string;
}

export const DEFAULT_MATERIAL_SCALE_MM = 1000;

export interface Project {
  version: 1;
  name: string;
  boards: Board[];
  /**
   * Copie des matériaux utilisés (remplie à l'enregistrement, étape 3). En cours d'édition,
   * la bibliothèque fait foi ; cette liste sert de repli pour un projet ouvert ailleurs.
   */
  materials: LibraryMaterial[];
}

export const AXIS_NAMES = ['X', 'Y', 'Z'] as const;

let idCounter = 0;
/** Identifiant unique lisible (pas besoin de crypto). */
export function newId(prefix = 'b'): string {
  idCounter = (idCounter + 1) % 1e6;
  return `${prefix}_${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}${idCounter.toString(36)}`;
}

export function createBoard(partial: Partial<Board> = {}): Board {
  const b: Board = {
    id: partial.id ?? newId(),
    name: partial.name ?? 'Planche',
    size: partial.size ? [...partial.size] as Vec3 : [600, 18, 300],
    position: partial.position ? [...partial.position] as Vec3 : [0, 9, 0],
    rotation: partial.rotation ? [...partial.rotation] as Vec3 : [0, 0, 0],
    materialId: partial.materialId ?? null,
    edgeMaterialId: partial.edgeMaterialId ?? null,
    grain: partial.grain ?? 0,
    texScaleMm: partial.texScaleMm ?? null,
    texOffset: partial.texOffset ? [...partial.texOffset] as [number, number] : [0, 0],
  };
  // Les pavés n'ont pas de champ « shape » (fichiers et empreintes inchangés pour eux).
  if (partial.shape === 'cylinder') {
    b.shape = 'cylinder';
    b.taper = normalizeTaper(partial.taper);
  }
  return b;
}

export function createProject(name = 'Sans titre'): Project {
  return { version: 1, name, boards: [], materials: [] };
}

export function cloneBoard(b: Board): Board {
  return {
    ...b,
    size: [...b.size] as Vec3,
    position: [...b.position] as Vec3,
    rotation: [...b.rotation] as Vec3,
    texOffset: [...b.texOffset] as [number, number],
    ...(b.profiles ? { profiles: b.profiles.map((p) => ({ ...p })) } : {}),
    ...(b.grooves ? { grooves: b.grooves.map((g) => ({ ...g })) } : {}),
    ...(b.holes ? { holes: b.holes.map((h) => ({ ...h, center: [...h.center] as [number, number], size: [...h.size] as [number, number] })) } : {}),
    ...(b.door ? { door: { ...b.door } } : {}),
    ...(b.piston ? { piston: { door: b.piston.door, anchor: [...b.piston.anchor] as Vec3 } } : {}),
  };
}

export function cloneProject(p: Project): Project {
  return JSON.parse(JSON.stringify(p)) as Project;
}

/** Axe de l'épaisseur = plus petite dimension (en cas d'égalité, le premier axe trouvé). */
export function thicknessAxis(size: Vec3): Axis {
  let a: Axis = 0;
  if (size[1] < size[a]) a = 1;
  if (size[2] < size[a]) a = 2;
  return a;
}

export function thickness(size: Vec3): number {
  return size[thicknessAxis(size)];
}

/** Axe du fil selon la convention du cahier technique. */
export function grainAxis(size: Vec3, grain: 0 | 90): Axis {
  const t = thicknessAxis(size);
  const others = ([0, 1, 2] as Axis[]).filter((a) => a !== t) as [Axis, Axis];
  const [a, b] = others;
  const longest = size[b] > size[a] ? b : a;
  const shortest = longest === a ? b : a;
  return grain === 90 ? shortest : longest;
}

/** Valeur de `grain` qui met le fil le long de `axis` (null si `axis` est l'épaisseur). */
export function grainForAxis(size: Vec3, axis: Axis): 0 | 90 | null {
  if (grainAxis(size, 0) === axis) return 0;
  if (grainAxis(size, 90) === axis) return 90;
  return null;
}

/**
 * Sens du fil après un redimensionnement : `grain` est relatif à la plus grande dimension, donc
 * le fil garderait sa valeur mais changerait d'axe si une autre dimension devient la plus grande.
 * On garde l'axe du fil tant que l'épaisseur reste sur le même axe ; si l'épaisseur change d'axe
 * (planche retaillée autrement, par exemple une planche neuve mise aux cotes d'un panneau
 * vertical), `grain` garde sa valeur : le fil reprend la règle de la plus grande dimension.
 */
export function keepGrainAxis(oldSize: Vec3, newSize: Vec3, grain: 0 | 90): 0 | 90 {
  if (thicknessAxis(oldSize) !== thicknessAxis(newSize)) return grain;
  return grainForAxis(newSize, grainAxis(oldSize, grain)) ?? grain;
}

/**
 * Nom par défaut d'une nouvelle planche : « Planche N » avec N le plus petit entier ≥ 1
 * non utilisé par un nom existant de la forme « Planche N ».
 */
export function nextBoardName(existing: Iterable<string>, base = 'Planche'): string {
  const used = new Set<number>();
  const re = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} (\\d+)$`);
  for (const name of existing) {
    const m = re.exec(name.trim());
    if (m) used.add(Number(m[1]));
  }
  let n = 1;
  while (used.has(n)) n++;
  return `${base} ${n}`;
}

/**
 * Générateur incrémental de noms « Planche N » (même règle que nextBoardName, en O(1) amorti) :
 * `add` enregistre un nom existant, `next` renvoie le plus petit « Planche N » libre et le réserve.
 */
export function createBoardNamer(existing: Iterable<string> = [], base = 'Planche'): { add(name: string): void; next(): string } {
  const used = new Set<number>();
  const re = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} (\\d+)$`);
  let n = 1;
  const add = (name: string) => {
    const m = re.exec(name.trim());
    if (m) used.add(Number(m[1]));
  };
  for (const name of existing) add(name);
  return {
    add,
    next() {
      // Le plus petit entier libre ne peut qu'augmenter : le curseur ne recule jamais.
      while (used.has(n)) n++;
      used.add(n);
      return `${base} ${n}`;
    },
  };
}

/**
 * Coupe un texte à `max` unités UTF-16 sans laisser de demi-paire de substitution (emoji coupé),
 * et remplace les substituts isolés déjà présents par U+FFFD (refusés par serde_json côté Rust).
 */
export function truncateText(s: string, max: number): string {
  let out = s.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD');
  if (out.length > max) {
    out = out.slice(0, Math.max(0, max));
    if (/[\uD800-\uDBFF]$/.test(out)) out = out.slice(0, -1);
  }
  return out;
}

/** Arrondi d'affichage (évite 17.999999). */
export function round(v: number, decimals = 2): number {
  const f = 10 ** decimals;
  const r = Math.round(v * f) / f;
  return Object.is(r, -0) ? 0 : r;
}
